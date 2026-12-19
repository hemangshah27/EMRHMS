import { setSelected, useKeyAction, useSelectPatient } from '../keys';
import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { SECTION, ageFrom, normalizeMobile, paiseToRupees, phoneRule, type CountryCode, type SessionUser } from '@avc/shared';
import { ApiError, api, errorText, fmtDate } from '../api';
import { canEdit, canView } from '../App';
import { t } from '../i18n';
import { labelOf, seedLabels, useCoreLists, useRules, type PayerField } from '../lists';
import { ExpectedWait } from '../clinical/Timeline';
import { Board, type Box } from '../clinical/Board';
import { FamilyCard, FamilyReminder, type FamilyPick } from '../clinical/Family';
import { MobileCheck, openFollowUpMessageRegister } from '../clinical/MobileCheck';
import { OccupationLine, OccupationPicker } from '../clinical/Occupation';
import { FlagsLine, ReasonPicker, reasonText } from '../clinical/Flags';
import { AlertBanner, MobileHistory, NotesCard, RevisitButton } from '../clinical/FrontDesk';
import { DuesLine } from '../clinical/Money';

export type Patient = {
  id: string;
  patientNo: string;
  oldId: string | null;
  name: string;
  nameLocal: string | null;
  sex: string;
  dob: string | null;
  dobEstimated: boolean;
  mobile: string | null;
  altMobile: string | null;
  mobileCc?: string | null;
  altMobileCc?: string | null;
  email?: string | null;
  payerDetails?: Record<string, string> | null;
  address: string | null;
  city: string | null;
  bloodGroup: string | null;
  referralType: string | null;
  referredBy: string | null;
  payerType: string | null;
  occupation?: string | null;
  occupationBy?: string | null;
  occupationAt?: string | null;
  mobileVerifiedNumber?: string | null;
  mobileVerifiedAt?: string | null;
  allergies: string | null;
  riskNote: string | null;
  printLanguage: 'en' | 'hi' | 'gu';
  consentAt: string | null;
  createdAt: string;
};

export function ageSex(p: { dob: string | null; sex: string }) {
  return `${p.dob ? ageFrom(p.dob) : '?'} y / ${p.sex}`;
}

/**
 * Patients: the new-patient form is always open beside the list (no button to press); the list
 * searches as you type. Staff without registration access see the list only.
 */
export function PatientsPage({ me }: { me: SessionUser }) {
  const list = <PatientList canQueue={canEdit(me, SECTION.queue)} />;
  if (!canEdit(me, SECTION.registration)) return list;
  return (
    <NewPatientPage
      extra={[
        { id: 'patients', title: 'Patients', node: list },
        { id: 'upcoming', title: 'Upcoming appointments', node: <UpcomingAppointments /> },
      ]}
    />
  );
}

function PatientList({ canQueue = false }: { canQueue?: boolean }) {
  const [q, setQ] = useState('');
  useKeyAction('find-patient', () => document.querySelector<HTMLInputElement>('input.patient-search')?.focus());
  const nav = useNavigate();
  const list = useQuery({
    queryKey: ['patients', q],
    queryFn: () => api<{ patients: Patient[] }>(`/api/patients?q=${encodeURIComponent(q)}`),
  });
  return (
    <div className="card">
      <h2>{t('patients')}</h2>
      <input className="wide patient-search" placeholder={t('searchPatient')} value={q} onChange={(e) => setQ(e.target.value)} />
      <table className="data">
        <thead>
          <tr>
            <th>ID</th>
            <th>{t('name')}</th>
            <th>{t('age')}</th>
            <th>{t('mobile')}</th>
            <th>{t('city')}</th>
            <th>{t('oldId')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {list.data?.patients.map((p) => (
            <tr key={p.id} className="click" tabIndex={0} onFocus={() => setSelected({ patientId: p.id, name: p.name })} onKeyDown={(e) => e.key === 'Enter' && nav(`/patients/${p.id}`)} onClick={() => nav(`/patients/${p.id}`)}>
              <td className="code">{p.patientNo}</td>
              <td>
                {p.name} {p.nameLocal && <span className="muted">({p.nameLocal})</span>}
              </td>
              <td>{ageSex(p)}</td>
              <td>{p.mobile}</td>
              <td>{p.city}</td>
              <td className="code">{p.oldId}</td>
              <td>{canQueue && <RevisitButton patientId={p.id} small />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {list.data?.patients.length === 0 && <p className="muted">{t('noResults')}</p>}
    </div>
  );
}

type Form = {
  name: string;
  nameLocal: string;
  sex: string;
  ageYears: string;
  dob: string;
  mobile: string;
  altMobile: string;
  mobileCc: string;
  altMobileCc: string;
  email: string;
  payerDetails: Record<string, string>;
  address: string;
  city: string;
  bloodGroup: string;
  referralType: string;
  referredBy: string;
  payerType: string;
  occupation: string[];
  allergies: string;
  riskNote: string;
  oldId: string;
  printLanguage: string;
};

function toForm(p?: Patient): Form {
  return {
    name: p?.name ?? '',
    nameLocal: p?.nameLocal ?? '',
    sex: p?.sex ?? '',
    ageYears: p?.dob && p.dobEstimated ? String(ageFrom(p.dob)) : '',
    dob: p?.dob && !p.dobEstimated ? p.dob : '',
    mobile: p?.mobile ?? '',
    altMobile: p?.altMobile ?? '',
    mobileCc: p?.mobileCc ?? '',
    altMobileCc: p?.altMobileCc ?? '',
    email: p?.email ?? '',
    payerDetails: p?.payerDetails ?? {},
    address: p?.address ?? '',
    city: p?.city ?? '',
    bloodGroup: p?.bloodGroup ?? '',
    referralType: p?.referralType ?? '',
    referredBy: p?.referredBy ?? '',
    payerType: p?.payerType ?? 'PAY-01',
    occupation: p?.occupation ? p.occupation.split(',') : [],
    allergies: p?.allergies ?? '',
    riskNote: p?.riskNote ?? '',
    oldId: p?.oldId ?? '',
    printLanguage: p?.printLanguage ?? 'en',
  };
}

function toInput(f: Form) {
  const n = (s: string) => (s.trim() ? s.trim() : null);
  return {
    name: f.name,
    nameLocal: n(f.nameLocal),
    sex: f.sex,
    dob: n(f.dob),
    ageYears: f.dob ? null : f.ageYears ? Number(f.ageYears) : null,
    mobile: n(f.mobile),
    altMobile: n(f.altMobile),
    mobileCc: n(f.mobileCc),
    altMobileCc: n(f.altMobileCc),
    email: f.email.trim(),
    payerDetails: f.payerType && f.payerType !== 'PAY-01' ? f.payerDetails : null,
    address: n(f.address),
    city: n(f.city),
    bloodGroup: n(f.bloodGroup),
    referralType: n(f.referralType),
    referredBy: n(f.referredBy),
    payerType: n(f.payerType),
    occupation: f.occupation,
    allergies: n(f.allergies),
    riskNote: n(f.riskNote),
    oldId: n(f.oldId),
    printLanguage: f.printLanguage,
  };
}

/** Digits rule for a box: the picked country (RUL-087, CORE "Country codes") or the clinic's default (RUL-002, RUL-003). */
function useMobileRule(cc: string) {
  const rules = useRules();
  const lists = useCoreLists();
  const picker = rules.on('RUL-087', true);
  return phoneRule(picker ? cc : '', lists.data?.countryCodes ?? [], rules.num('RUL-003', 91), rules.num('RUL-002', 10));
}

/**
 * Mobile number checked as it is typed: digits without the country code. With the country picker on (RUL-087)
 * a small box before the number picks the country (default: the clinic's own, Settings > Rules RUL-003).
 */
function MobileBox({ label, value, onChange, cc, onCc, required }: { label: string; value: string; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; cc: string; onCc: (cc: string) => void; required?: boolean }) {
  const rules = useRules();
  const lists = useCoreLists();
  const picker = rules.on('RUL-087', true) && !!lists.data?.countryCodes.length;
  const r = useMobileRule(cc);
  const n = value.trim() ? normalizeMobile(value, r.min, r.dial, r.max) : null;
  const typed = value.replace(/\D/g, '').length;
  const want = r.min === r.max ? `${r.min}` : `${r.min}-${r.max}`;
  return (
    <label className="mobile-box">
      <span>
        {label} {required && '*'} <span className="muted small">({want} digits{r.whatsapp ? '' : ', no WhatsApp'})</span>
      </span>
      <span className="mobile-row">
        {picker && (
          <select className="cc" value={cc} onChange={(e) => onCc(e.target.value)} title={r.country} aria-label={`${label} country`}>
            <option value="">+{rules.num('RUL-003', 91)}</option>
            {lists.data!.countryCodes.map((c) => (
              <option key={c.code} value={c.code}>
                {c.dial ? `+${c.dial}` : '+…'} {c.country}
              </option>
            ))}
          </select>
        )}
        <input inputMode="tel" className={n && !n.ok ? 'bad' : ''} value={value} onChange={onChange} placeholder={r.dial ? `${want} digits, +${r.dial} not needed` : 'Number with its country code'} />
      </span>
      {n && !n.ok && <span className="error small">{typed}/{want} digits</span>}
    </label>
  );
}

/** True when the mobile boxes follow the rules (empty is fine unless RUL-001 needs one). */
function mobilesOk(f: Form, rules: ReturnType<typeof useRules>, countries: CountryCode[]) {
  if (rules.on('RUL-001') && !f.mobile.trim()) return false;
  const picker = rules.on('RUL-087', true);
  return (
    [
      [f.mobile, f.mobileCc],
      [f.altMobile, f.altMobileCc],
    ] as const
  ).every(([m, cc]) => {
    if (!m.trim()) return true;
    const r = phoneRule(picker ? cc : '', countries, rules.num('RUL-003', 91), rules.num('RUL-002', 10));
    return normalizeMobile(m, r.min, r.dial, r.max).ok;
  });
}

/** Payer details (RUL-089): the CORE "Payer details" boxes for the picked payer, e.g. insurer, TPA, policy number. */
function PayerBoxes({ f, patch }: { f: Form; patch?: (p: Partial<Form>) => void }) {
  const lists = useCoreLists();
  const rules = useRules();
  if (!rules.on('RUL-089', true) || !f.payerType || f.payerType === 'PAY-01' || !patch) return null;
  const fields = (lists.data?.payerFields ?? []).filter((x) => x.payers.includes(f.payerType));
  if (!fields.length) return null;
  const need = rules.on('RUL-090');
  const setOne = (key: string, v: string) => patch({ payerDetails: { ...f.payerDetails, [key]: v } });
  return (
    <div className="span4 payer-boxes">
      {fields.map((x) => {
        const v = f.payerDetails[x.key] ?? '';
        const opts = x.list ? (lists.data?.payerLists[x.list] ?? []) : [];
        const id = `payer-${x.key}`;
        return (
          <label key={x.code}>
            <span>
              {x.label} {need && x.required && '*'}
            </span>
            {x.kind === 'date' ? (
              <input type="date" value={v} onChange={(e) => setOne(x.key, e.target.value)} />
            ) : x.kind === 'number' ? (
              <input inputMode="decimal" value={v} onChange={(e) => setOne(x.key, e.target.value.replace(/[^\d.]/g, ''))} />
            ) : (
              <>
                <input list={opts.length ? id : undefined} value={v} onChange={(e) => setOne(x.key, e.target.value)} placeholder={opts.length ? 'Pick or type' : ''} />
                {opts.length > 0 && (
                  <datalist id={id}>
                    {opts.map((o) => (
                      <option key={o.code} value={o.value} />
                    ))}
                  </datalist>
                )}
              </>
            )}
          </label>
        );
      })}
    </div>
  );
}

/** "+971 " before a number saved with another country (RUL-087); nothing for the clinic's default country. */
function ccOf(cc: string | null | undefined, countries: CountryCode[] | undefined) {
  const c = cc ? countries?.find((x) => x.code === cc) : undefined;
  return c?.dial ? `+${c.dial} ` : '';
}

/** Saved payer details in one line on the patient page: "Star Health · Policy number 123 · valid till ...". */
function PayerLine({ details }: { details: Record<string, string> }) {
  const lists = useCoreLists();
  const fields = lists.data?.payerFields ?? [];
  const label = (k: string) => fields.find((x) => x.key === k)?.label ?? k;
  const at = (k: string) => {
    const i = fields.findIndex((x) => x.key === k);
    return i < 0 ? 999 : i;
  };
  return (
    <span className="payer-line">
      {Object.entries(details).sort(([a], [b]) => at(a) - at(b)).map(([k, v]) => (
        <span key={k}>
          {' · '}
          <span className="muted small">{label(k)}:</span> {v}
        </span>
      ))}
    </span>
  );
}

/** True when Required payer boxes are filled (only when RUL-090 is on). */
function payerOk(f: Form, rules: ReturnType<typeof useRules>, fields: PayerField[]) {
  if (!rules.on('RUL-089', true) || !rules.on('RUL-090') || f.payerType === 'PAY-01') return true;
  return fields.filter((x) => x.required && x.payers.includes(f.payerType)).every((x) => (f.payerDetails[x.key] ?? '').trim());
}

function PatientFields({ f, set, compact, setOcc, patch, afterMobile }: { f: Form; set: (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void; compact?: boolean; setOcc?: (codes: string[]) => void; patch?: (p: Partial<Form>) => void; afterMobile?: React.ReactNode }) {
  const lists = useCoreLists();
  const rules = useRules();
  return (
    <div className={`form-grid ${compact ? 'compact' : ''}`}>
      <label className="span2">
        {t('name')} *
        <input required autoFocus={!window.matchMedia?.('(pointer: coarse)').matches} value={f.name} onChange={set('name')} />
      </label>
      {rules.on('RUL-073', true) && (
        <label className="span2">
          {t('nameLocal')}
          <input value={f.nameLocal} onChange={set('nameLocal')} lang="hi" placeholder="हिंदी / ગુજરાતી" />
        </label>
      )}
      <label>
        {t('sex')} *
        <select required value={f.sex} onChange={set('sex')}>
          <option value="" />
          {(lists.data?.sexes ?? []).map((o) => (
            <option key={o.code} value={o.value}>
              {o.value === 'M' ? t('male') : o.value === 'F' ? t('female') : o.value === 'O' ? t('other') : o.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('age')}
        <input type="number" min={0} max={125} value={f.ageYears} onChange={set('ageYears')} disabled={!!f.dob} />
      </label>
      <label>
        {t('dob')}
        <input type="date" value={f.dob} onChange={set('dob')} />
      </label>
      <label>
        Blood group
        <select value={f.bloodGroup} onChange={set('bloodGroup')}>
          <option value="" />
          {(lists.data?.bloodGroups ?? []).map((b) => (
            <option key={b.code} value={b.value}>
              {b.label}
            </option>
          ))}
        </select>
      </label>
      <MobileBox label={t('mobile')} value={f.mobile} onChange={set('mobile')} cc={f.mobileCc} onCc={(cc) => patch?.({ mobileCc: cc })} required={rules.on('RUL-001')} />
      <MobileBox label="Other mobile / phone" value={f.altMobile} onChange={set('altMobile')} cc={f.altMobileCc} onCc={(cc) => patch?.({ altMobileCc: cc })} />
      <label>
        Email
        <input type="email" value={f.email} onChange={set('email')} placeholder="for visit papers" />
      </label>
      {afterMobile && <div className="span4">{afterMobile}</div>}
      <label className="span2">
        {t('city')}
        <input value={f.city} onChange={set('city')} />
      </label>
      <label className="span4">
        {t('address')}
        <input value={f.address} onChange={set('address')} />
      </label>
      {rules.on('RUL-074', true) && (<>
      <label>
        Who referred
        <select value={f.referralType} onChange={set('referralType')}>
          <option value="" />
          {lists.data?.referralTypes.map((o) => (
            <option key={o.code} value={o.code}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Referred by (name)
        <input value={f.referredBy} onChange={set('referredBy')} />
      </label>
      </>)}
      <label>
        Payer
        <select value={f.payerType} onChange={set('payerType')}>
          {lists.data?.payerTypes.map((o) => (
            <option key={o.code} value={o.code}>
              {o.label}
            </option>
          ))}
        </select>
      </label>
      <PayerBoxes f={f} patch={patch} />
      <label>
        Prints in
        <select value={f.printLanguage} onChange={set('printLanguage')}>
          <option value="en">English</option>
          <option value="hi">हिंदी</option>
          <option value="gu">ગુજરાતી</option>
        </select>
      </label>
      <div className="span2 occ-field">
        <span className="field-label">Occupation (several allowed)</span>
        <OccupationPicker value={f.occupation} onChange={(codes) => setOcc?.(codes)} />
      </div>
      <label className="span2">
        Allergies
        <input value={f.allergies} onChange={set('allergies')} />
      </label>
      <label className="span2">
        High-risk note
        <input value={f.riskNote} onChange={set('riskNote')} placeholder="e.g. on blood thinners, one-eyed, pacemaker" />
      </label>
      <label className="span2">
        {t('oldId')}
        <input value={f.oldId} onChange={set('oldId')} />
      </label>
    </div>
  );
}

export function NewPatientPage({ extra }: { extra?: Box[] } = {}) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const lists = useCoreLists();
  // From an appointment: ?appointment=<id>&name=&mobile= fills the form, and after registration
  // the appointment is linked to the new patient and (if ticked) the patient joins the queue.
  const [sp] = useSearchParams();
  const appointmentId = sp.get('appointment');
  const [f, setF] = useState<Form>(() => ({ ...toForm(), name: sp.get('name') ?? '', mobile: sp.get('mobile') ?? '' }));
  const [consent, setConsent] = useState(false);
  const [queue, setQueue] = useState(true);
  const rules = useRules();
  // RUL-007: "Add to today's queue" ticked at start or not
  useEffect(() => {
    if (rules.data) setQueue(rules.on('RUL-007', true));
  }, [rules.data]);
  const consentNeeded = rules.on('RUL-005', true);
  const reasonNeeded = queue && !appointmentId && rules.on('RUL-008');
  const [reasons, setReasons] = useState<string[]>([]);
  const [doctorId, setDoctorId] = useState('');
  const [err, setErr] = useState('');
  useKeyAction('new-patient', () => document.querySelector<HTMLInputElement>('.reg-form input')?.focus());
  const [dups, setDups] = useState<{ id: string; patientNo: string; name: string; mobile: string | null; dob: string | null }[] | null>(null);
  const [familyPick, setFamilyPick] = useState<FamilyPick | null>(null);
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });

  const save = async (allowDuplicate = false) => {
    setErr('');
    try {
      const r = await api<{ patient: Patient }>('/api/patients', {
        body: {
          patient: toInput(f),
          consent,
          allowDuplicate,
          family: familyPick ? { withPatientId: familyPick.withPatientId, relation: familyPick.relation } : null,
          startVisit: queue && !appointmentId ? { reasons, doctorId: doctorId || (lists.data?.doctors.length === 1 ? lists.data.doctors[0]!.id : null) } : null,
        },
      });
      if (appointmentId) {
        await api(`/api/appointments/${appointmentId}/link`, { body: { patientId: r.patient.id } });
        if (queue) await api(`/api/appointments/${appointmentId}/arrive`, { method: 'POST' });
        void qc.invalidateQueries({ queryKey: ['appointments'] });
      }
      void qc.invalidateQueries({ queryKey: ['patients'] });
      void qc.invalidateQueries({ queryKey: ['queue'] });
      // RUL-004: WhatsApp check of the mobile number; staff tick Verified when the patient has it
      if (rules.on('RUL-004') && r.patient.mobile) await openFollowUpMessageRegister(r.patient.id).catch(() => {});
      nav(queue ? '/queue' : `/patients/${r.patient.id}`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        setDups((e.data?.duplicates as typeof dups) ?? []);
      } else setErr(errorText(e));
    }
  };

  const form = (
    <form
      className="card reg-form"
      data-enter-next
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h2>{t('newPatient')}</h2>
      <div className="shortcuts">Point at a drop-down or date and turn the mouse wheel to choose · Enter / Tab next box · Shift+Tab back · arrows change a drop-down · Enter on Register saves</div>
      <PatientFields
        f={f}
        set={set}
        compact
        setOcc={(codes) => setF({ ...f, occupation: codes })}
        patch={(x) => setF((cur) => ({ ...cur, ...x }))}
        afterMobile={
          <FamilyReminder
            mobile={f.mobile}
            picked={familyPick}
            onPick={(p, copy) => {
              setFamilyPick(p);
              if (p && copy) setF((x) => ({ ...x, address: x.address || copy.address || '', city: x.city || copy.city || '', altMobile: x.altMobile || copy.altMobile || '' }));
            }}
          />
        }
      />
      <label className="check">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> {t('consent')}
        {!consentNeeded && <span className="muted small"> (not needed: rule RUL-005 is off)</span>}
      </label>
      <div className="row wrap">
        <label className="check">
          <input type="checkbox" checked={queue} onChange={(e) => setQueue(e.target.checked)} /> {t('addToQueue')}
        </label>
        {queue && (
          <>
            <select value={doctorId || (lists.data?.doctors.length === 1 ? lists.data.doctors[0]!.id : '')} onChange={(e) => setDoctorId(e.target.value)}>
              <option value="">{t('doctor')}…</option>
              {lists.data?.doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
            <ExpectedWait />
          </>
        )}
      </div>
      {queue && !appointmentId && (
        <div className="reason-block">
          <span className="muted small">{t('reason')} (tick all that apply; the optometrist or doctor can change it later)</span>
          <ReasonPicker value={reasons} onChange={setReasons} />
        </div>
      )}
      {dups && (
        <div className="banner">
          <strong>This patient may already be registered:</strong>
          <ul>
            {dups.map((d) => (
              <li key={d.id}>
                <Link to={`/patients/${d.id}`}>
                  {d.patientNo} {d.name}
                </Link>{' '}
                {d.mobile} {d.dob}
              </li>
            ))}
          </ul>
          <button type="button" onClick={() => save(true)}>
            It is a different person: register anyway
          </button>
        </div>
      )}
      {err && <p className="error">{err}</p>}
      <button className="primary" disabled={(consentNeeded && !consent) || !mobilesOk(f, rules, lists.data?.countryCodes ?? []) || !payerOk(f, rules, lists.data?.payerFields ?? []) || (reasonNeeded && !reasons.length)}>
        {t('register')}
      </button>
      {consentNeeded && !consent && <span className="muted"> Tick the consent box to register.</span>}
      {!mobilesOk(f, rules, lists.data?.countryCodes ?? []) && <span className="muted"> Check the mobile number.</span>}
      {!payerOk(f, rules, lists.data?.payerFields ?? []) && <span className="muted"> Fill the payer boxes marked *.</span>}
      {reasonNeeded && !reasons.length && <span className="muted"> Tick the reason for visit.</span>}
    </form>
  );
  const boxes: Box[] = [{ id: 'form', title: t('newPatient'), node: form }, ...(extra ?? [{ id: 'upcoming', title: 'Upcoming appointments', node: <UpcomingAppointments /> }])];
  return <Board screen="R2" boxes={boxes} defaultLayout={{ cols: [{ w: 3, boxes: ['form'] }, { w: 2, boxes: boxes.slice(1).map((b) => b.id) }] }} />;
}

type Upcoming = { days: number; appointments: { appointment: { id: string; startAt: string; name: string | null; mobile: string | null; status: string; patientId: string | null; reason: string | null }; patientNo: string | null; patientName: string | null; doctorName: string | null }[] };

/** Beside the registration form: appointments from today on (next month, or next week when over 50). */
function UpcomingAppointments() {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['appointments', 'upcoming'], queryFn: () => api<Upcoming>('/api/appointments/upcoming'), refetchInterval: 60_000 });
  const rows = q.data?.appointments ?? [];
  const byDay = new Map<string, Upcoming['appointments']>();
  for (const r of rows) {
    const d = new Date(r.appointment.startAt);
    const key = d.toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' });
    byDay.set(key, [...(byDay.get(key) ?? []), r]);
  }
  const today = new Date().toLocaleDateString(undefined, { weekday: 'short', day: '2-digit', month: 'short' });
  return (
    <div className="card reg-upcoming">
      <h2>Upcoming appointments</h2>
      <p className="muted small">{q.data ? `Next ${q.data.days === 7 ? 'week' : 'month'}: ${rows.length} appointment${rows.length === 1 ? '' : 's'}${q.data.days === 7 ? ' (more than 50 in the month, so one week is shown)' : ''}` : '…'}</p>
      {q.data && !rows.length && <p className="muted">No appointments booked from today.</p>}
      {[...byDay.entries()].map(([day, list]) => (
        <div key={day}>
          <h3 className="day-head">
            {day === today ? `Today, ${day}` : day} <span className="muted small">({list.length})</span>
          </h3>
          <table className="data small">
            <tbody>
              {list.map((r) => (
                <tr key={r.appointment.id}>
                  <td>{new Date(r.appointment.startAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                  <td>
                    {r.appointment.patientId ? <Link to={`/patients/${r.appointment.patientId}`}>{r.patientName}</Link> : <>{r.appointment.name}</>}{' '}
                    {r.patientNo ? <span className="code">{r.patientNo}</span> : <span className="tag">not registered</span>}
                  </td>
                  <td>{r.appointment.mobile ?? ''}</td>
                  <td>{r.doctorName ? `${/^dr\b/i.test(r.doctorName) ? '' : 'Dr '}${r.doctorName}` : ''}</td>
                  <td>{labelOf(r.appointment.reason)}</td>
                  <td>
                    {!r.appointment.patientId && (
                      <button
                        type="button"
                        className="small"
                        onClick={() => nav(`/patients/new?appointment=${r.appointment.id}&name=${encodeURIComponent(r.appointment.name ?? '')}&mobile=${encodeURIComponent(r.appointment.mobile ?? '')}`)}
                      >
                        Register
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}

type Detail = {
  patient: Patient;
  visits: { id: string; visitDate: string; queueNo: number; status: string; reason: string | null; reasons?: string | null }[];
  bills: { id: string; billNo: string; billDate: string; totalPaise: number; paidPaise: number; status: string }[];
};

export function PatientDetailPage({ me }: { me: SessionUser }) {
  const { id } = useParams();
  const qc = useQueryClient();
  const nav = useNavigate();
  const lists = useCoreLists();
  const d = useQuery({ queryKey: ['patient', id], queryFn: () => api<Detail>(`/api/patients/${id}`) });
  useSelectPatient(d.data ? { patientId: d.data.patient.id, name: d.data.patient.name, visitId: d.data.visits[0]?.id ?? null } : null);
  const [edit, setEdit] = useState<Form | null>(null);
  const [msg, setMsg] = useState('');
  if (lists.data) seedLabels([...lists.data.visitReasons, ...lists.data.visitStatuses, ...lists.data.billStatuses, ...lists.data.referralTypes, ...lists.data.payerTypes]);
  if (!d.data) return <div className="muted">…</div>;
  const p = d.data.patient;
  const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setEdit({ ...edit!, [k]: e.target.value });

  const addToQueue = async () => {
    try {
      await api('/api/visits', { body: { patientId: p.id } });
      void qc.invalidateQueries({ queryKey: ['queue'] });
      nav('/queue');
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const saveEdit = async () => {
    try {
      await api(`/api/patients/${p.id}`, { method: 'PUT', body: toInput(edit!) });
      setEdit(null);
      setMsg(t('saved'));
      void d.refetch();
      void qc.invalidateQueries({ queryKey: ['occupation', p.id] });
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  return (
    <div>
      <div className="card">
        <div className="row between">
          <div>
            <h2>
              {p.name} {p.nameLocal && <span className="muted">({p.nameLocal})</span>}
            </h2>
            <div>
              <span className="code">{p.patientNo}</span> · {ageSex(p)} · {p.mobile ? `${ccOf(p.mobileCc, lists.data?.countryCodes)}${p.mobile}` : '—'} · {p.city ?? ''}
              {p.oldId && (
                <>
                  {' '}
                  · old ID <span className="code">{p.oldId}</span>
                </>
              )}
            </div>
            <AlertBanner allergies={p.allergies} riskNote={p.riskNote} />
            {canView(me, SECTION.billing) && <DuesLine patientId={p.id} />}
            <MobileHistory patientId={p.id} />
            <MobileCheck patientId={p.id} mobile={p.mobile} verifiedNumber={p.mobileVerifiedNumber} canEdit={canEdit(me, SECTION.registration)} onChanged={() => void d.refetch()} />
            <div className="muted">
              Registered {fmtDate(p.createdAt)} · consent {p.consentAt ? fmtDate(p.consentAt) : '—'} · {labelOf(p.payerType)}
              {p.payerDetails && <PayerLine details={p.payerDetails} />}
            </div>
            <OccupationLine patientId={p.id} canEdit={canEdit(me, SECTION.registration) || canEdit(me, SECTION.examination) || canEdit(me, SECTION.visionRefraction) || canEdit(me, SECTION.diagnosisRx)} />
            <FlagsLine patientId={p.id} canEdit={canEdit(me, SECTION.registration) || canEdit(me, SECTION.queue) || canEdit(me, SECTION.examination) || canEdit(me, SECTION.visionRefraction) || canEdit(me, SECTION.diagnosisRx) || canEdit(me, SECTION.reports)} />
          </div>
          <div className="row">
            <button onClick={() => nav(`/patients/${p.id}/history`)}>History and trends</button>
            {canEdit(me, SECTION.queue) && d.data.visits.length > 0 && <RevisitButton patientId={p.id} />}
            {canEdit(me, SECTION.queue) && <button onClick={addToQueue}>{t('addToQueue')}</button>}
            {canEdit(me, SECTION.billing) && <button onClick={() => nav(`/billing/new?patient=${p.id}`)}>{t('newBill')}</button>}
            {canEdit(me, SECTION.registration) && !edit && <button onClick={() => setEdit(toForm(p))}>Edit</button>}
          </div>
        </div>
        {msg && <p className="muted">{msg}</p>}
        {edit && (
          <div>
            <PatientFields f={edit} set={set} setOcc={(codes) => setEdit({ ...edit, occupation: codes })} patch={(x) => setEdit((cur) => (cur ? { ...cur, ...x } : cur))} />
            <div className="row">
              <button className="primary" onClick={saveEdit}>
                {t('save')}
              </button>
              <button onClick={() => setEdit(null)}>{t('cancel')}</button>
            </div>
          </div>
        )}
      </div>
      <FamilyCard patientId={p.id} canEdit={canEdit(me, SECTION.registration)} />
      <NotesCard patientId={p.id} canEdit={canEdit(me, SECTION.registration) || canEdit(me, SECTION.queue) || canEdit(me, SECTION.billing) || canEdit(me, SECTION.examination) || canEdit(me, SECTION.diagnosisRx)} />
      <div className="grid">
        <div className="card">
          <h3>Visits</h3>
          <table className="data small">
            <tbody>
              {d.data.visits.map((v) => (
                <tr key={v.id} className="click" onClick={() => nav(`/visits/${v.id}`)}>
                  <td>{v.visitDate}</td>
                  <td>#{v.queueNo}</td>
                  <td>{v.reasons ? reasonText(v.reasons.split(','), lists.data?.visitReasons) : labelOf(v.reason)}</td>
                  <td>{labelOf(v.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {canView(me, SECTION.billing) && (
          <div className="card">
            <h3>Bills</h3>
            <table className="data small">
              <tbody>
                {d.data.bills.map((b) => (
                  <tr key={b.id} className="click" onClick={() => nav(`/billing/${b.id}`)}>
                    <td className="code">{b.billNo}</td>
                    <td>{b.billDate}</td>
                    <td>₹ {paiseToRupees(b.totalPaise)}</td>
                    <td>{labelOf(b.status)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
