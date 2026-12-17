import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import {
  SECTION,
  WEEKDAY_SHORT,
  describeSitting,
  fmtDay,
  nextSittingDates,
  parseMonthDays,
  type SessionUser,
  type Sitting,
  type SittingPattern,
} from '@avc/shared';
import { api, errorText } from '../api';
import { canEdit } from '../App';
import { useCoreLists, type FormOpt } from '../lists';

/**
 * Z1 Organisation setup (user 17 Dec 2026): the whole chain in order, each step ticks itself when done.
 * Organisation -> Branches -> Departments -> Doctors -> Staff -> Timings. Forms stay open (fewest clicks): click a
 * row to change it, or fill the empty form to add one.
 */

export type OrgData = {
  organisation: { id: string; code: string; name: string; details: Record<string, unknown> };
  mainBranchId: string | null;
  branches: { id: string; name: string; code: string | null; details: Record<string, string | null>; ownTimings: boolean; active: boolean; admins: { username: string; name: string }[]; main: boolean }[];
  departments: { id: string; code: string; name: string; specialty: string; branchIds: string[]; active: boolean }[];
  doctors: {
    id: string;
    name: string;
    username: string | null;
    active: boolean;
    title: string | null;
    qualification: string | null;
    registrationNo: string | null;
    council: string | null;
    specialty: string;
    departmentId: string | null;
    kind: string;
    branchIds: string[];
    phone: string | null;
    email: string | null;
    feeRupees: number | null;
    followUpFeeRupees: number | null;
    slotMinutes: number | null;
    maxPerDay: number | null;
    signatureLine: string | null;
  }[];
  staff: { id: string; name: string; username: string | null; active: boolean; branchId: string; designation: string; departmentId: string | null; phone: string | null; email: string | null; joinedOn: string | null }[];
  sittings: (Sitting & { id: string })[];
  steps: Record<'organisation' | 'branches' | 'departments' | 'doctors' | 'staff' | 'timings', boolean>;
  limited: boolean;
};

export const SPECIALTIES: { code: string; name: string }[] = [
  { code: 'OPH', name: 'Ophthalmology' },
  { code: 'OPT', name: 'Optometry' },
  { code: 'AYU', name: 'Ayurveda' },
  { code: 'PAE', name: 'Paediatrics' },
  { code: 'CORE', name: 'General' },
];
const specName = (c: string) => SPECIALTIES.find((s) => s.code === c)?.name ?? c;

const STEPS = [
  { key: 'organisation', n: 1, name: 'Organisation' },
  { key: 'branches', n: 2, name: 'Branches' },
  { key: 'departments', n: 3, name: 'Departments' },
  { key: 'doctors', n: 4, name: 'Doctors' },
  { key: 'staff', n: 5, name: 'Staff' },
  { key: 'timings', n: 6, name: 'Timings' },
] as const;
type StepKey = (typeof STEPS)[number]['key'];

export function useOrg() {
  return useQuery({ queryKey: ['org'], queryFn: () => api<OrgData>('/api/org') });
}

export function OrgSetupPage({ me }: { me: SessionUser }) {
  const org = useOrg();
  const [sp, setSp] = useSearchParams();
  const editable = canEdit(me, SECTION.settings);
  const firstOpen = STEPS.find((s) => org.data && !org.data.steps[s.key])?.key ?? 'organisation';
  const step = (sp.get('step') as StepKey) || firstOpen;
  const [msg, setMsg] = useState('');
  const qc = useQueryClient();
  const saved = (text: string) => {
    setMsg(text);
    void qc.invalidateQueries({ queryKey: ['org'] });
    void qc.invalidateQueries({ queryKey: ['lists', 'core'] });
    void qc.invalidateQueries({ queryKey: ['branches'] });
  };
  if (!org.data) return <div className="card">{org.error ? errorText(org.error) : 'Loading…'}</div>;
  const d = org.data;
  const done = STEPS.filter((s) => d.steps[s.key]).length;
  const go = (k: StepKey) => {
    setMsg('');
    setSp({ step: k });
  };
  const nextOf = (k: StepKey) => STEPS[STEPS.findIndex((s) => s.key === k) + 1]?.key;
  const props = { d, editable, me, onSaved: saved, onError: setMsg, onNext: () => nextOf(step) && go(nextOf(step)!) };

  return (
    <div className="split org-setup">
      <div className="card steps-card">
        <h2>Setup steps</h2>
        <p className="muted small">
          {done} of 6 done{d.limited ? ' · your branch only' : ''}
        </p>
        <ol className="setup-steps">
          {STEPS.map((s) => (
            <li key={s.key} className={`${s.key === step ? 'on' : ''} ${d.steps[s.key] ? 'done' : ''}`}>
              <button className="link" onClick={() => go(s.key)}>
                <span className="step-tick">{d.steps[s.key] ? '✓' : s.n}</span> {s.name}
              </button>
              <span className="muted small">{stepCount(d, s.key)}</span>
            </li>
          ))}
        </ol>
        <p className="muted small">Staff is optional. Doctors and timings feed Appointments (R3) and the follow-up box.</p>
      </div>
      <div>
        {msg && <p className={/saved|added|made/i.test(msg) ? 'banner' : 'error'}>{msg}</p>}
        {step === 'organisation' && <OrganisationStep {...props} />}
        {step === 'branches' && <BranchesStep {...props} />}
        {step === 'departments' && <DepartmentsStep {...props} />}
        {step === 'doctors' && <DoctorsStep {...props} />}
        {step === 'staff' && <StaffStep {...props} />}
        {step === 'timings' && <TimingsStep {...props} />}
      </div>
    </div>
  );
}

function stepCount(d: OrgData, k: StepKey): string {
  switch (k) {
    case 'branches':
      return `${d.branches.length}`;
    case 'departments':
      return `${d.departments.length}`;
    case 'doctors':
      return `${d.doctors.length}`;
    case 'staff':
      return `${d.staff.length}`;
    case 'timings':
      return `${d.sittings.length} rows`;
    default:
      return '';
  }
}

type StepProps = { d: OrgData; editable: boolean; me: SessionUser; onSaved: (msg: string) => void; onError: (msg: string) => void; onNext: () => void };

const s = (v: unknown) => (v == null ? '' : String(v));
const orNull = (v: string) => (v.trim() ? v.trim() : null);
const numOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

function Field({ label, value, onChange, span, type, disabled, list, placeholder }: { label: string; value: string; onChange: (v: string) => void; span?: string; type?: string; disabled?: boolean; list?: string; placeholder?: string }) {
  return (
    <label className={span}>
      {label}
      <input type={type ?? 'text'} value={value} disabled={disabled} list={list} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function Chips({ options, value, onChange, disabled }: { options: { code: string; label: string }[]; value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  return (
    <div className="chips">
      {options.map((o) => (
        <label key={o.code} className={`chip ${value.includes(o.code) ? 'on' : ''}`}>
          <input type="checkbox" disabled={disabled} checked={value.includes(o.code)} onChange={(e) => onChange(e.target.checked ? [...value, o.code] : value.filter((x) => x !== o.code))} />
          {o.label}
        </label>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- 1. organisation */

function OrganisationStep({ d, editable, me, onSaved, onError, onNext }: StepProps) {
  const lists = useCoreLists();
  const det = d.organisation.details;
  const [f, setF] = useState<Record<string, string>>(() => ({
    name: d.organisation.name,
    ...Object.fromEntries(['legalName', 'address', 'city', 'state', 'pin', 'phone', 'email', 'website', 'registrationNo', 'gstin', 'pan', 'reportEmail'].map((k) => [k, s(det[k])])),
    branchMode: s(det['branchMode']) || 'central',
  }));
  const [specs, setSpecs] = useState<string[]>((det['specialties'] as string[]) ?? []);
  const owner = editable && me.allBranches;
  const set = (k: string) => (v: string) => setF({ ...f, [k]: v });
  const save = async () => {
    try {
      const body = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, k === 'branchMode' ? v : orNull(v)]));
      await api('/api/org', { method: 'PUT', body: { ...body, name: f.name, specialties: specs } });
      onSaved('Organisation saved.');
      onNext();
    } catch (e) {
      onError(errorText(e));
    }
  };
  return (
    <div className="card" data-enter-next>
      <h2>1. Organisation</h2>
      <p className="muted small">
        Short code <span className="code">{d.organisation.code}</span> starts every patient ID; it was set at first setup and does not change.
      </p>
      <div className="form-grid">
        <Field label="Name on prints" value={f.name!} onChange={set('name')} span="span2" disabled={!owner} />
        <Field label="Legal name (if different)" value={f.legalName!} onChange={set('legalName')} span="span2" disabled={!owner} />
        <Field label="Address" value={f.address!} onChange={set('address')} span="span4" disabled={!owner} />
        <Field label="City" value={f.city!} onChange={set('city')} disabled={!owner} />
        <Field label="State" value={f.state!} onChange={set('state')} disabled={!owner} />
        <Field label="PIN code" value={f.pin!} onChange={set('pin')} disabled={!owner} />
        <Field label="Phone" value={f.phone!} onChange={set('phone')} disabled={!owner} />
        <Field label="Email" value={f.email!} onChange={set('email')} disabled={!owner} />
        <Field label="Website" value={f.website!} onChange={set('website')} disabled={!owner} />
        <Field label="Registration no. (Clinical Establishments Act)" value={f.registrationNo!} onChange={set('registrationNo')} span="span2" disabled={!owner} />
        <Field label="GSTIN" value={f.gstin!} onChange={set('gstin')} disabled={!owner} />
        <Field label="PAN" value={f.pan!} onChange={set('pan')} disabled={!owner} />
      </div>
      <span className="field-label">Specialties offered</span>
      <Chips options={SPECIALTIES.map((x) => ({ code: x.code, label: x.name }))} value={specs} onChange={setSpecs} disabled={!owner} />
      <span className="field-label">With more than one branch, patient records are kept</span>
      <div className="radio-list">
        {(lists.data?.branchModes ?? []).map((m: FormOpt) => (
          <label key={m.code} className="inline">
            <input type="radio" name="branchMode" disabled={!owner} checked={f.branchMode === m.value} onChange={() => setF({ ...f, branchMode: m.value })} /> {m.label}
          </label>
        ))}
      </div>
      {f.branchMode === 'separate' && (
        <div className="form-grid">
          <Field label="Owner's email for the daily branch reports" value={f.reportEmail!} onChange={set('reportEmail')} span="span2" disabled={!owner} />
          <p className="muted small span2">Branch servers and their daily reports come with the branch-server update; the choice is kept now.</p>
        </div>
      )}
      {owner ? (
        <button className="primary" onClick={save}>
          Save and go to Branches
        </button>
      ) : (
        <p className="muted small">Only the owner (a user who sees all branches) changes these.</p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- 2. branches */

function BranchesStep({ d, editable, me, onSaved, onError, onNext }: StepProps) {
  const empty = { id: '', name: '', code: '', address: '', city: '', phone: '', email: '', ownTimings: false, active: true, makeAdmin: false, adminUser: '', adminName: '', adminPass: '' };
  const [f, setF] = useState(empty);
  const pick = (b: OrgData['branches'][number]) =>
    setF({ ...empty, id: b.id, name: b.name, code: s(b.code), address: s(b.details['address']), city: s(b.details['city']), phone: s(b.details['phone']), email: s(b.details['email']), ownTimings: b.ownTimings, active: b.active });
  const save = async () => {
    try {
      const body = {
        name: f.name,
        code: f.code,
        address: orNull(f.address),
        city: orNull(f.city),
        phone: orNull(f.phone),
        email: orNull(f.email),
        ownTimings: f.ownTimings,
        active: f.active,
        admin: f.makeAdmin ? { username: f.adminUser, displayName: f.adminName || `${f.name} admin`, password: f.adminPass } : null,
      };
      await api(f.id ? `/api/org/branches/${f.id}` : '/api/org/branches', { method: f.id ? 'PUT' : 'POST', body });
      onSaved(f.id ? 'Branch saved.' : 'Branch added.');
      setF(empty);
    } catch (e) {
      onError(errorText(e));
    }
  };
  const can = editable && (me.allBranches || f.id === me.branchId);
  return (
    <div className="card">
      <div className="row between">
        <h2>2. Branches</h2>
        <button className="link" onClick={onNext}>
          Next: Departments →
        </button>
      </div>
      <table className="data">
        <thead>
          <tr>
            <th>Code</th>
            <th>Branch</th>
            <th>Phone</th>
            <th>Timings</th>
            <th>Admin login</th>
          </tr>
        </thead>
        <tbody>
          {d.branches.map((b) => (
            <tr key={b.id} className={`clickable ${f.id === b.id ? 'selected' : ''} ${b.active ? '' : 'muted'}`} onClick={() => pick(b)}>
              <td className="code">{b.code}</td>
              <td>
                <strong>{b.name}</strong> {b.main && <span className="tag">main</span>} {!b.active && <span className="tag">closed</span>}
                <div className="muted small">{[b.details['address'], b.details['city']].filter(Boolean).join(', ')}</div>
              </td>
              <td>{b.details['phone']}</td>
              <td>{b.main ? 'Main hours' : b.ownTimings ? 'Own timings' : 'Same as main'}</td>
              <td>{b.admins.map((a) => a.username).join(', ') || <span className="muted">owner only</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="sub-form"
        data-enter-next
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h3>{f.id ? `Change ${f.name}` : 'Add a branch'}</h3>
        <div className="form-grid">
          <Field label="Branch name" value={f.name} onChange={(v) => setF({ ...f, name: v })} span="span2" />
          <Field label="Code (2 to 6 letters)" value={f.code} onChange={(v) => setF({ ...f, code: v.toUpperCase() })} />
          <Field label="Phone" value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />
          <Field label="Address" value={f.address} onChange={(v) => setF({ ...f, address: v })} span="span2" />
          <Field label="City" value={f.city} onChange={(v) => setF({ ...f, city: v })} />
          <Field label="Email" value={f.email} onChange={(v) => setF({ ...f, email: v })} />
        </div>
        <label className="inline">
          <input type="checkbox" checked={f.ownTimings} onChange={(e) => setF({ ...f, ownTimings: e.target.checked })} /> Own timings (otherwise the same as the main branch)
        </label>
        {f.id && (
          <label className="inline">
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Open (untick when the branch closes)
          </label>
        )}
        {me.allBranches && (
          <>
            <label className="inline">
              <input type="checkbox" checked={f.makeAdmin} onChange={(e) => setF({ ...f, makeAdmin: e.target.checked })} /> Make this branch's own admin login (sees and changes only this branch)
            </label>
            {f.makeAdmin && (
              <div className="form-grid">
                <Field label="Admin's name" value={f.adminName} onChange={(v) => setF({ ...f, adminName: v })} span="span2" />
                <Field label="Username" value={f.adminUser} onChange={(v) => setF({ ...f, adminUser: v.toLowerCase() })} />
                <Field label="Password (8 or more)" type="password" value={f.adminPass} onChange={(v) => setF({ ...f, adminPass: v })} />
              </div>
            )}
          </>
        )}
        {can || (editable && !f.id && me.allBranches) ? (
          <div className="row">
            <button className="primary">{f.id ? 'Save branch' : 'Add branch'}</button>
            {f.id && (
              <button type="button" className="link" onClick={() => setF(empty)}>
                New branch instead
              </button>
            )}
          </div>
        ) : (
          <p className="muted small">Only the owner adds branches; a branch admin changes only their own branch.</p>
        )}
      </form>
    </div>
  );
}

/* ---------------------------------------------------------------- 3. departments */

function BranchTicks({ d, value, onChange }: { d: OrgData; value: string[]; onChange: (v: string[]) => void }) {
  if (d.branches.length < 2) return null;
  return (
    <>
      <span className="field-label">Branches (none ticked = every branch)</span>
      <Chips options={d.branches.map((b) => ({ code: b.id, label: b.name }))} value={value} onChange={onChange} />
    </>
  );
}

function DepartmentsStep({ d, editable, onSaved, onError, onNext }: StepProps) {
  const lists = useCoreLists();
  const empty = { id: '', name: '', code: '', specialty: 'OPH', branchIds: [] as string[], active: true };
  const [f, setF] = useState(empty);
  const taken = new Set(d.departments.map((x) => x.name.toLowerCase()));
  const starters = (lists.data?.departmentStarters ?? []).filter((x) => !taken.has(x.label.toLowerCase()));
  const save = async () => {
    try {
      const { id, ...body } = f;
      await api(id ? `/api/org/departments/${id}` : '/api/org/departments', { method: id ? 'PUT' : 'POST', body });
      onSaved(id ? 'Department saved.' : 'Department added.');
      setF(empty);
    } catch (e) {
      onError(errorText(e));
    }
  };
  const codeFrom = (name: string) => name.replace(/[^A-Za-z]/g, '').slice(0, 4).toUpperCase();
  return (
    <div className="card">
      <div className="row between">
        <h2>3. Departments and specialties</h2>
        <button className="link" onClick={onNext}>
          Next: Doctors →
        </button>
      </div>
      <table className="data">
        <tbody>
          {d.departments.map((x) => (
            <tr key={x.id} className={`clickable ${f.id === x.id ? 'selected' : ''} ${x.active ? '' : 'muted'}`} onClick={() => setF({ id: x.id, name: x.name, code: x.code, specialty: x.specialty, branchIds: x.branchIds, active: x.active })}>
              <td className="code">{x.code}</td>
              <td>
                <strong>{x.name}</strong>
              </td>
              <td>{specName(x.specialty)}</td>
              <td className="muted small">{x.branchIds.length ? x.branchIds.map((b) => d.branches.find((y) => y.id === b)?.name).join(', ') : 'Every branch'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {d.departments.length === 0 && <p className="muted">No departments yet. Pick from the ready list below or type your own.</p>}
      {editable && starters.length > 0 && !f.id && (
        <div className="chips starters">
          <span className="muted small">Ready list:</span>
          {starters.map((x) => (
            <button key={x.code} type="button" className="chip" onClick={() => setF({ ...empty, name: x.label, code: codeFrom(x.label), specialty: x.value })}>
              + {x.label}
            </button>
          ))}
        </div>
      )}
      <form
        className="sub-form"
        data-enter-next
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h3>{f.id ? `Change ${f.name}` : 'Add a department'}</h3>
        <div className="form-grid">
          <Field label="Department name" value={f.name} onChange={(v) => setF({ ...f, name: v, code: f.id || f.code ? f.code : codeFrom(v) })} span="span2" />
          <Field label="Code" value={f.code} onChange={(v) => setF({ ...f, code: v.toUpperCase() })} />
          <label>
            Specialty (its lists and defaults)
            <select value={f.specialty} onChange={(e) => setF({ ...f, specialty: e.target.value })}>
              {SPECIALTIES.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <BranchTicks d={d} value={f.branchIds} onChange={(v) => setF({ ...f, branchIds: v })} />
        {f.id && (
          <label className="inline">
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> In use
          </label>
        )}
        {editable && (
          <div className="row">
            <button className="primary">{f.id ? 'Save department' : 'Add department'}</button>
            {f.id && (
              <button type="button" className="link" onClick={() => setF(empty)}>
                New department instead
              </button>
            )}
          </div>
        )}
      </form>
    </div>
  );
}

/* ---------------------------------------------------------------- 4. doctors */

function LoginBox({ has, value, onChange, existing }: { has: boolean; existing: string | null; value: { on: boolean; username: string; password: string }; onChange: (v: { on: boolean; username: string; password: string }) => void }) {
  return (
    <>
      <label className="inline">
        <input type="checkbox" checked={value.on} onChange={(e) => onChange({ ...value, on: e.target.checked })} /> Can sign in{!value.on && <span className="muted small"> (listed for booking, queue and prints without a login)</span>}
      </label>
      {value.on && (
        <div className="form-grid">
          <Field label="Username" value={value.username} onChange={(v) => onChange({ ...value, username: v.toLowerCase() })} />
          <Field label={has && existing ? 'New password (blank = keep)' : 'Password (8 or more)'} type="password" value={value.password} onChange={(v) => onChange({ ...value, password: v })} />
        </div>
      )}
    </>
  );
}

function DoctorsStep({ d, editable, onSaved, onError, onNext }: StepProps) {
  const lists = useCoreLists();
  const kinds = lists.data?.doctorKinds ?? [];
  const empty = {
    id: '',
    title: 'Dr',
    name: '',
    qualification: '',
    registrationNo: '',
    council: '',
    specialty: 'OPH',
    departmentId: '',
    kind: 'DRK-01',
    branchIds: [] as string[],
    phone: '',
    email: '',
    fee: '',
    followUpFee: '',
    slot: '',
    maxPerDay: '',
    signatureLine: '',
    active: true,
    login: { on: false, username: '', password: '' },
    existingLogin: null as string | null,
  };
  const [f, setF] = useState(empty);
  const set = (k: keyof typeof empty) => (v: string) => setF({ ...f, [k]: v });
  const pick = (x: OrgData['doctors'][number]) =>
    setF({
      id: x.id,
      title: s(x.title),
      name: x.title && x.name.startsWith(`${x.title} `) ? x.name.slice(x.title.length + 1) : x.name,
      qualification: s(x.qualification),
      registrationNo: s(x.registrationNo),
      council: s(x.council),
      specialty: x.specialty,
      departmentId: s(x.departmentId),
      kind: x.kind,
      branchIds: x.branchIds,
      phone: s(x.phone),
      email: s(x.email),
      fee: s(x.feeRupees),
      followUpFee: s(x.followUpFeeRupees),
      slot: s(x.slotMinutes),
      maxPerDay: s(x.maxPerDay),
      signatureLine: s(x.signatureLine),
      active: x.active,
      login: { on: Boolean(x.username), username: s(x.username), password: '' },
      existingLogin: x.username,
    });
  const save = async () => {
    try {
      const body = {
        title: orNull(f.title),
        name: f.name,
        qualification: orNull(f.qualification),
        registrationNo: orNull(f.registrationNo),
        council: orNull(f.council),
        specialty: f.specialty,
        departmentId: f.departmentId || null,
        kind: f.kind,
        branchIds: f.branchIds,
        phone: orNull(f.phone),
        email: orNull(f.email),
        feeRupees: numOrNull(f.fee),
        followUpFeeRupees: numOrNull(f.followUpFee),
        slotMinutes: numOrNull(f.slot),
        maxPerDay: numOrNull(f.maxPerDay),
        signatureLine: orNull(f.signatureLine),
        active: f.active,
        login: f.login.on ? { username: f.login.username, password: f.login.password || null } : null,
      };
      await api(f.id ? `/api/org/doctors/${f.id}` : '/api/org/doctors', { method: f.id ? 'PUT' : 'POST', body });
      onSaved(f.id ? 'Doctor saved.' : 'Doctor added. Set their sitting days in step 6, Timings.');
      setF(empty);
    } catch (e) {
      onError(errorText(e));
    }
  };
  const sittingsOf = (id: string) => d.sittings.filter((x) => x.doctorId === id);
  const depts = d.departments.filter((x) => x.active);
  return (
    <div className="card">
      <div className="row between">
        <h2>4. Doctors</h2>
        <button className="link" onClick={onNext}>
          Next: Staff →
        </button>
      </div>
      <table className="data">
        <thead>
          <tr>
            <th>Doctor</th>
            <th>Kind</th>
            <th>Specialty / department</th>
            <th>Sits</th>
            <th>Login</th>
          </tr>
        </thead>
        <tbody>
          {d.doctors.map((x) => (
            <tr key={x.id} className={`clickable ${f.id === x.id ? 'selected' : ''} ${x.active ? '' : 'muted'}`} onClick={() => pick(x)}>
              <td>
                <strong>{x.name}</strong>
                <div className="muted small">
                  {[x.qualification, x.registrationNo && `Reg. ${x.registrationNo}`].filter(Boolean).join(' · ')}
                </div>
              </td>
              <td>
                <span className={`tag ${x.kind === 'DRK-03' ? 'visiting' : ''}`}>{kinds.find((k) => k.code === x.kind)?.label.replace(/ \(.*\)$/, '') ?? x.kind}</span>
              </td>
              <td>
                {specName(x.specialty)}
                <div className="muted small">{d.departments.find((y) => y.id === x.departmentId)?.name}</div>
              </td>
              <td className="small">{sittingsOf(x.id).map((y) => describeSitting(y)).join('; ') || <span className="error-text">not set</span>}</td>
              <td className="small">{x.username ?? <span className="muted">none</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="sub-form"
        data-enter-next
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h3>{f.id ? `Change ${f.title} ${f.name}` : 'Add a doctor'}</h3>
        <datalist id="doc-titles">
          {(lists.data?.titles ?? []).map((x) => (
            <option key={x.code} value={x.value} />
          ))}
        </datalist>
        <datalist id="doc-councils">
          {(lists.data?.councils ?? []).map((x) => (
            <option key={x.code} value={x.label} />
          ))}
        </datalist>
        <div className="form-grid">
          <Field label="Title" value={f.title} onChange={set('title')} list="doc-titles" />
          <Field label="Full name" value={f.name} onChange={set('name')} span="span2" />
          <label>
            Kind
            <select value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}>
              {kinds.map((k) => (
                <option key={k.code} value={k.code}>
                  {k.label}
                </option>
              ))}
            </select>
          </label>
          <Field label="Qualification (on prints)" value={f.qualification} onChange={set('qualification')} span="span2" placeholder="MBBS, MS (Ophth)" />
          <Field label="Registration no." value={f.registrationNo} onChange={set('registrationNo')} />
          <Field label="Council" value={f.council} onChange={set('council')} list="doc-councils" />
          <label>
            Specialty (sets their defaults)
            <select value={f.specialty} onChange={(e) => setF({ ...f, specialty: e.target.value })}>
              {SPECIALTIES.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Department
            <select value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value, specialty: depts.find((x) => x.id === e.target.value)?.specialty ?? f.specialty })}>
              <option value="" />
              {depts.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <Field label="Mobile" value={f.phone} onChange={set('phone')} />
          <Field label="Email" value={f.email} onChange={set('email')} />
          <Field label="Consultation fee ₹" value={f.fee} onChange={set('fee')} />
          <Field label="Follow-up fee ₹" value={f.followUpFee} onChange={set('followUpFee')} />
          <Field label="Slot minutes (blank = clinic default)" value={f.slot} onChange={set('slot')} />
          <Field label="Most patients a day" value={f.maxPerDay} onChange={set('maxPerDay')} />
          <Field label="Line under the signature" value={f.signatureLine} onChange={set('signatureLine')} span="span4" placeholder="Consultant ophthalmologist, Retina services" />
        </div>
        <BranchTicks d={d} value={f.branchIds} onChange={(v) => setF({ ...f, branchIds: v })} />
        <LoginBox has={Boolean(f.id)} existing={f.existingLogin} value={f.login} onChange={(v) => setF({ ...f, login: v })} />
        {f.id && (
          <label className="inline">
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Working here (untick when the doctor leaves)
          </label>
        )}
        {editable && (
          <div className="row">
            <button className="primary">{f.id ? 'Save doctor' : 'Add doctor'}</button>
            {f.id && (
              <button type="button" className="link" onClick={() => setF(empty)}>
                New doctor instead
              </button>
            )}
          </div>
        )}
      </form>
    </div>
  );
}

/* ---------------------------------------------------------------- 5. staff */

function StaffStep({ d, editable, me, onSaved, onError, onNext }: StepProps) {
  const lists = useCoreLists();
  const des = lists.data?.designations ?? [];
  const empty = { id: '', name: '', designation: 'STD-01', departmentId: '', branchId: me.branchId, phone: '', email: '', joinedOn: '', active: true, login: { on: false, username: '', password: '' }, existingLogin: null as string | null };
  const [f, setF] = useState(empty);
  const save = async () => {
    try {
      const body = {
        name: f.name,
        designation: f.designation,
        departmentId: f.departmentId || null,
        branchId: f.branchId,
        phone: orNull(f.phone),
        email: orNull(f.email),
        joinedOn: f.joinedOn || null,
        active: f.active,
        login: f.login.on ? { username: f.login.username, password: f.login.password || null } : null,
      };
      await api(f.id ? `/api/org/staff/${f.id}` : '/api/org/staff', { method: f.id ? 'PUT' : 'POST', body });
      onSaved(f.id ? 'Staff member saved.' : 'Staff member added.');
      setF(empty);
    } catch (e) {
      onError(errorText(e));
    }
  };
  return (
    <div className="card">
      <div className="row between">
        <h2>5. Staff</h2>
        <button className="link" onClick={onNext}>
          Next: Timings →
        </button>
      </div>
      <table className="data">
        <tbody>
          {d.staff.map((x) => (
            <tr
              key={x.id}
              className={`clickable ${f.id === x.id ? 'selected' : ''} ${x.active ? '' : 'muted'}`}
              onClick={() =>
                setF({ id: x.id, name: x.name, designation: x.designation, departmentId: s(x.departmentId), branchId: x.branchId, phone: s(x.phone), email: s(x.email), joinedOn: s(x.joinedOn), active: x.active, login: { on: Boolean(x.username), username: s(x.username), password: '' }, existingLogin: x.username })
              }
            >
              <td>
                <strong>{x.name}</strong>
              </td>
              <td>{des.find((y) => y.code === x.designation)?.label ?? x.designation}</td>
              <td>{d.branches.length > 1 ? d.branches.find((b) => b.id === x.branchId)?.name : d.departments.find((y) => y.id === x.departmentId)?.name}</td>
              <td className="small">{x.phone}</td>
              <td className="small">{x.username ?? <span className="muted">no login</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {d.staff.length === 0 && <p className="muted">Optional: staff without a login are listed for HR and duty rosters later.</p>}
      <form
        className="sub-form"
        data-enter-next
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <h3>{f.id ? `Change ${f.name}` : 'Add a staff member'}</h3>
        <div className="form-grid">
          <Field label="Full name" value={f.name} onChange={(v) => setF({ ...f, name: v })} span="span2" />
          <label>
            Designation
            <select value={f.designation} onChange={(e) => setF({ ...f, designation: e.target.value })}>
              {des.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            Department
            <select value={f.departmentId} onChange={(e) => setF({ ...f, departmentId: e.target.value })}>
              <option value="" />
              {d.departments.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          {d.branches.length > 1 && (
            <label>
              Branch
              <select value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>
                {d.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <Field label="Mobile" value={f.phone} onChange={(v) => setF({ ...f, phone: v })} />
          <Field label="Email" value={f.email} onChange={(v) => setF({ ...f, email: v })} />
          <Field label="Joined on" type="date" value={f.joinedOn} onChange={(v) => setF({ ...f, joinedOn: v })} />
        </div>
        <LoginBox has={Boolean(f.id)} existing={f.existingLogin} value={f.login} onChange={(v) => setF({ ...f, login: v })} />
        {f.login.on && !f.id && <p className="muted small">The tick boxes start from the designation's usual access; change them in Users and access (Z4).</p>}
        {f.id && (
          <label className="inline">
            <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Working here
          </label>
        )}
        {editable && (
          <div className="row">
            <button className="primary">{f.id ? 'Save' : 'Add staff member'}</button>
            {f.id && (
              <button type="button" className="link" onClick={() => setF(empty)}>
                New staff member instead
              </button>
            )}
          </div>
        )}
      </form>
    </div>
  );
}

/* ---------------------------------------------------------------- 6. timings */

const todayYmd = () => new Date().toLocaleDateString('en-CA');
const newRow = (doctor: boolean, branchId: string | null): Sitting => ({
  branchId,
  doctorId: null,
  pattern: 'weekly',
  weekdays: [1, 2, 3, 4, 5, 6],
  weeks: [],
  monthDays: [],
  dates: [],
  from: doctor ? '10:00' : '09:00',
  to: doctor ? '13:00' : '19:00',
  session: doctor ? 'Morning' : null,
  slotMinutes: null,
  maxPatients: null,
  validFrom: null,
  validTo: null,
  note: null,
});

function TimingsStep({ d, editable, me, onSaved, onError }: StepProps) {
  // owners: each branch with hours of its own (the main one always), then each doctor
  const owners = useMemo(
    () => [
      ...d.branches.filter((b) => b.main || b.ownTimings).map((b) => ({ key: `b:${b.id}`, label: `${b.name} opening hours`, branchId: b.id, doctorId: null as string | null })),
      ...d.doctors.filter((x) => x.active).map((x) => ({ key: `d:${x.id}`, label: x.name, branchId: null as string | null, doctorId: x.id })),
    ],
    [d],
  );
  const [ownerKey, setOwnerKey] = useState(owners[0]?.key ?? '');
  const owner = owners.find((o) => o.key === ownerKey) ?? owners[0];
  const current = owner ? d.sittings.filter((x) => (owner.doctorId ? x.doctorId === owner.doctorId : !x.doctorId && x.branchId === owner.branchId)) : [];
  const [rows, setRows] = useState<Sitting[]>(current);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setRows(current);
    setDirty(false);
  }, [ownerKey, d.sittings]);
  if (!owner) return <div className="card">Add a branch first.</div>;
  const isDoctor = Boolean(owner.doctorId);
  const doc = d.doctors.find((x) => x.id === owner.doctorId);
  const change = (i: number, v: Partial<Sitting>) => {
    setRows(rows.map((r, j) => (j === i ? { ...r, ...v } : r)));
    setDirty(true);
  };
  const save = async () => {
    try {
      await api('/api/org/sittings', { method: 'PUT', body: { owner: isDoctor ? { doctorId: owner.doctorId } : { branchId: owner.branchId }, sittings: rows } });
      onSaved(`Timings saved for ${owner.label}.`);
      setDirty(false);
    } catch (e) {
      onError(errorText(e));
    }
  };
  const nextDates = nextSittingDates(rows, todayYmd(), 8);
  const sharing = d.branches.filter((b) => !b.main && !b.ownTimings);
  return (
    <div className="card">
      <h2>6. Timings</h2>
      <div className="owner-pick">
        {owners.map((o) => {
          const n = d.sittings.filter((x) => (o.doctorId ? x.doctorId === o.doctorId : !x.doctorId && x.branchId === o.branchId)).length;
          return (
            <button key={o.key} type="button" className={`chip ${o.key === owner.key ? 'on' : ''} ${n ? '' : 'warn'}`} onClick={() => setOwnerKey(o.key)}
              title={dirty ? 'Unsaved changes here will be dropped' : undefined}>
              {o.doctorId ? '' : '🏥 '}
              {o.label} <span className="muted small">{n || 'not set'}</span>
            </button>
          );
        })}
      </div>
      {!isDoctor && sharing.length > 0 && owner.branchId === d.mainBranchId && <p className="muted small">Also used by: {sharing.map((b) => b.name).join(', ')} (same as main).</p>}
      {isDoctor && doc && (
        <p className="muted small">
          {doc.qualification} · {specName(doc.specialty)} · slot {doc.slotMinutes ?? 'clinic default'} min. A visiting doctor usually has "These weeks of the month" (2nd and 4th Saturday) or "Fixed dates".
        </p>
      )}
      {rows.map((r, i) => (
        <SittingRow key={i} row={r} doctor={isDoctor} d={d} limitedTo={d.limited ? me.branchId : null} onChange={(v) => change(i, v)} onRemove={() => (setRows(rows.filter((_, j) => j !== i)), setDirty(true))} />
      ))}
      {rows.length === 0 && <p className="muted">No timings yet.</p>}
      {editable && (
        <div className="row">
          <button type="button" onClick={() => (setRows([...rows, newRow(isDoctor, isDoctor ? (d.limited ? me.branchId : (doc?.branchIds[0] ?? null)) : owner.branchId)]), setDirty(true))}>
            + Add a {isDoctor ? 'sitting' : 'session'}
          </button>
          <button className="primary" disabled={!dirty} onClick={save}>
            Save timings
          </button>
        </div>
      )}
      {nextDates.length > 0 && (
        <p className="small">
          <strong>Next {isDoctor ? 'sitting' : 'open'} days:</strong> {nextDates.map(fmtDay).join(' · ')}
        </p>
      )}
    </div>
  );
}

function SittingRow({ row, doctor, d, limitedTo, onChange, onRemove }: { row: Sitting; doctor: boolean; d: OrgData; limitedTo: string | null; onChange: (v: Partial<Sitting>) => void; onRemove: () => void }) {
  const lists = useCoreLists();
  const patterns = lists.data?.sittingPatterns ?? [];
  const sessions = lists.data?.sessions ?? [];
  const [mdText, setMdText] = useState(row.monthDays.join(', '));
  const [addDate, setAddDate] = useState('');
  const toggle = (arr: number[], n: number, on: boolean) => (on ? [...arr, n].sort((a, b) => a - b) : arr.filter((x) => x !== n));
  const okRow = (row.pattern !== 'weekly' || row.weekdays.length) && (row.pattern !== 'nth' || (row.weekdays.length && row.weeks.length)) && (row.pattern !== 'monthdays' || row.monthDays.length) && (row.pattern !== 'dates' || row.dates.length);
  return (
    <div className="sitting-row">
      <div className="row wrap">
        <label>
          Days
          <select value={row.pattern} onChange={(e) => onChange({ pattern: e.target.value as SittingPattern, ...(e.target.value === 'nth' && !row.weeks.length ? { weeks: [2, 4], weekdays: [6] } : {}) })}>
            {patterns.map((p) => (
              <option key={p.code} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {doctor && d.branches.length > 1 && (
          <label>
            Branch
            <select value={row.branchId ?? ''} disabled={Boolean(limitedTo)} onChange={(e) => onChange({ branchId: e.target.value || null })}>
              <option value="">Any branch</option>
              {d.branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          From
          <input type="time" value={row.from} onChange={(e) => onChange({ from: e.target.value })} />
        </label>
        <label>
          To
          <input type="time" value={row.to} onChange={(e) => onChange({ to: e.target.value })} />
        </label>
        <label>
          Session
          <select value={row.session ?? ''} onChange={(e) => onChange({ session: e.target.value || null })}>
            <option value="" />
            {sessions.map((x) => (
              <option key={x.code} value={x.value}>
                {x.label}
              </option>
            ))}
          </select>
        </label>
        {doctor && (
          <>
            <label className="narrow-num">
              Slot min
              <input inputMode="numeric" value={row.slotMinutes ?? ''} placeholder="auto" onChange={(e) => onChange({ slotMinutes: numOrNull(e.target.value) })} />
            </label>
            <label className="narrow-num">
              Most patients
              <input inputMode="numeric" value={row.maxPatients ?? ''} placeholder="any" onChange={(e) => onChange({ maxPatients: numOrNull(e.target.value) })} />
            </label>
          </>
        )}
        <button type="button" className="link danger" onClick={onRemove} title="Remove this row">
          ✕
        </button>
      </div>
      {row.pattern === 'nth' && (
        <div className="chips">
          <span className="muted small">Weeks:</span>
          {[1, 2, 3, 4, 5].map((w) => (
            <label key={w} className={`chip ${row.weeks.includes(w) ? 'on' : ''}`}>
              <input type="checkbox" checked={row.weeks.includes(w)} onChange={(e) => onChange({ weeks: toggle(row.weeks, w, e.target.checked) })} />
              {['', '1st', '2nd', '3rd', '4th', 'Last'][w]}
            </label>
          ))}
        </div>
      )}
      {(row.pattern === 'weekly' || row.pattern === 'nth') && (
        <div className="chips">
          <span className="muted small">Day:</span>
          {[1, 2, 3, 4, 5, 6, 0].map((w) => (
            <label key={w} className={`chip ${row.weekdays.includes(w) ? 'on' : ''}`}>
              <input type="checkbox" checked={row.weekdays.includes(w)} onChange={(e) => onChange({ weekdays: toggle(row.weekdays, w, e.target.checked) })} />
              {WEEKDAY_SHORT[w]}
            </label>
          ))}
        </div>
      )}
      {row.pattern === 'monthdays' && (
        <label className="inline">
          Dates of the month{' '}
          <input
            className="md-input"
            value={mdText}
            placeholder="5, 20"
            onChange={(e) => {
              setMdText(e.target.value);
              onChange({ monthDays: parseMonthDays(e.target.value) });
            }}
          />
        </label>
      )}
      {row.pattern === 'dates' && (
        <div className="chips">
          {row.dates.map((x) => (
            <span key={x} className="chip on">
              {fmtDay(x)}
              <button type="button" className="link" onClick={() => onChange({ dates: row.dates.filter((y) => y !== x) })}>
                ✕
              </button>
            </span>
          ))}
          <input type="date" value={addDate} onChange={(e) => setAddDate(e.target.value)} />
          <button type="button" disabled={!addDate} onClick={() => (onChange({ dates: [...new Set([...row.dates, addDate])].sort() }), setAddDate(''))}>
            Add date
          </button>
        </div>
      )}
      <div className="row wrap small">
        <span className={okRow ? 'sitting-says' : 'error-text'}>{okRow ? describeSitting(row) : 'Tick the days for this row'}</span>
        <label className="inline muted">
          from{' '}
          <input type="date" value={row.validFrom ?? ''} onChange={(e) => onChange({ validFrom: e.target.value || null })} />
        </label>
        <label className="inline muted">
          until{' '}
          <input type="date" value={row.validTo ?? ''} onChange={(e) => onChange({ validTo: e.target.value || null })} />
        </label>
      </div>
    </div>
  );
}

/** Home checklist (RUL-130): what is left of the setup chain, for admins. */
export function SetupStepsCard() {
  const org = useOrg();
  if (!org.data) return null;
  const left = STEPS.filter((s) => s.key !== 'staff' && !org.data.steps[s.key]);
  if (!left.length) return null;
  return (
    <div className="card setup-home">
      <h3>Finish setting up (Z1)</h3>
      <div className="chips">
        {STEPS.map((s) => (
          <Link key={s.key} className={`chip ${org.data.steps[s.key] ? 'on' : 'warn'}`} to={`/organisation?step=${s.key}`}>
            {org.data.steps[s.key] ? '✓' : s.n} {s.name}
          </Link>
        ))}
      </div>
    </div>
  );
}
