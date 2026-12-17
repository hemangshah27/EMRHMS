import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { normalizeMobile } from '@avc/shared';
import { api, errorText, fmtDate } from '../api';
import { useCoreLists, useRules, type FormOpt } from '../lists';
import { PatientFinder } from './PatientFinder';

/**
 * Family linking (Dec 2026). A mobile number shared by a family is not a duplicate: registration shows who is
 * already on that number, and one click attaches the new patient to that family with the relation to the main
 * member (CORE "Form lists" FRL). The main member's patient ID is the family's reference.
 */
type SameMobile = {
  id: string;
  patientNo: string;
  name: string;
  sex: string;
  dob: string | null;
  address: string | null;
  city: string | null;
  altMobile: string | null;
  familyId: string | null;
  familyRelation: string | null;
  headPatientId: string | null;
};
export type FamilyPick = {
  withPatientId: string;
  relation: string;
  label: string;
};
type Member = {
  id: string;
  patientNo: string;
  name: string;
  sex: string;
  dob: string | null;
  relation: string | null;
  isHead: boolean;
  lastVisit: string | null;
};
type Family = { id: string; headPatientId: string | null; members: Member[] };

const relName = (list: FormOpt[] | undefined, code: string | null) => list?.find((r) => r.code === code)?.label ?? code ?? '';

/** Relation chips (all but "Main member"): a click picks. */
function RelationChips({ value, onPick }: { value?: string; onPick: (code: string) => void }) {
  const lists = useCoreLists();
  return (
    <span className="chips relation-chips">
      {(lists.data?.familyRelations ?? [])
        .filter((r) => r.code !== 'FRL-01')
        .map((r) => (
          <button type="button" key={r.code} className={`chip ${value === r.code ? 'on' : ''}`} onClick={() => onPick(r.code)}>
            {r.label}
          </button>
        ))}
    </span>
  );
}

/**
 * At registration: "this number is already used by ...". Picking a relation attaches the new patient to that
 * family and copies the shared details (address, city, other mobile) into empty boxes.
 */
export function FamilyReminder({
  mobile,
  picked,
  onPick,
}: {
  mobile: string;
  picked: FamilyPick | null;
  onPick: (
    p: FamilyPick | null,
    copy?: {
      address: string | null;
      city: string | null;
      altMobile: string | null;
    },
  ) => void;
}) {
  const rules = useRules();
  const lists = useCoreLists();
  const n = normalizeMobile(mobile, rules.num('RUL-002', 10), rules.num('RUL-003', 91));
  const local = n.ok ? n.local : null;
  const q = useQuery({
    queryKey: ['same-mobile', local],
    enabled: !!local,
    queryFn: () => api<{ patients: SameMobile[] }>(`/api/patients/same-mobile?mobile=${encodeURIComponent(local ?? '')}`),
  });
  const rows = q.data?.patients ?? [];
  if (!rows.length) return null;
  // one line per family (its main member), and one per patient on the number without a family
  const heads = new Map<string, SameMobile>();
  for (const r of rows) {
    const key = r.familyId ?? r.id;
    const head = rows.find((x) => x.id === r.headPatientId) ?? r;
    if (!heads.has(key) || head.id === r.headPatientId) heads.set(key, head);
  }
  const membersOf = (h: SameMobile) => rows.filter((r) => (h.familyId ? r.familyId === h.familyId : r.id === h.id));
  return (
    <div className="family-reminder">
      <strong>This mobile number is already used.</strong> Is the new patient from the same family? Tick how they are related to the main member.
      {[...heads.values()].map((h) => (
        <div key={h.id} className="family-line">
          <div>
            {membersOf(h).map((m, i) => (
              <span key={m.id}>
                {i > 0 && ', '}
                <Link to={`/patients/${m.id}`} target="_blank">
                  {m.name}
                </Link>{' '}
                <span className="code">{m.patientNo}</span>
                {m.familyRelation && <span className="muted"> ({relName(lists.data?.familyRelations, m.familyRelation)})</span>}
              </span>
            ))}
          </div>
          <div className="small">
            Relation to <strong>{h.name}</strong>:{' '}
            <RelationChips
              value={picked?.withPatientId === h.id ? picked.relation : undefined}
              onPick={(code) =>
                picked?.withPatientId === h.id && picked.relation === code
                  ? onPick(null)
                  : onPick(
                      {
                        withPatientId: h.id,
                        relation: code,
                        label: `${relName(lists.data?.familyRelations, code)} of ${h.name} (${h.patientNo})`,
                      },
                      {
                        address: h.address,
                        city: h.city,
                        altMobile: h.altMobile,
                      },
                    )
              }
            />
          </div>
        </div>
      ))}
      {picked ? (
        <div className="ok small">Will be attached to the family as {picked.label}. Address copied where empty.</div>
      ) : (
        <div className="muted small">Not family? Just carry on: the number stays shared.</div>
      )}
    </div>
  );
}

/** Patient page: the family, main member first, with last visits; attach to a family or leave it. */
export function FamilyCard({ patientId, canEdit }: { patientId: string; canEdit: boolean }) {
  const lists = useCoreLists();
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['family', patientId],
    queryFn: () => api<{ family: Family | null }>(`/api/patients/${patientId}/family`),
  });
  const [adding, setAdding] = useState(false);
  const [other, setOther] = useState<{ id: string; name: string } | null>(null);
  const [err, setErr] = useState('');
  const done = () => {
    setAdding(false);
    setOther(null);
    setErr('');
    void qc.invalidateQueries({ queryKey: ['family'] });
  };
  const attach = async (relation: string) => {
    try {
      await api(`/api/patients/${patientId}/family`, {
        body: { withPatientId: other!.id, relation },
      });
      done();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const leave = async () => {
    try {
      await api(`/api/patients/${patientId}/family`, { method: 'DELETE' });
      done();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const f = q.data?.family;
  const yearAgo = new Date(Date.now() - 365 * 86400000).toLocaleDateString('en-CA');
  return (
    <div className="card family-card">
      <div className="row between">
        <h3>Family</h3>
        {canEdit && !f && !adding && (
          <button className="link" onClick={() => setAdding(true)}>
            Attach to a family
          </button>
        )}
      </div>
      {f ? (
        <table className="data small">
          <tbody>
            {f.members.map((m) => (
              <tr key={m.id} className={m.id === patientId ? 'selected' : ''}>
                <td>
                  {m.id === patientId ? <strong>{m.name}</strong> : <Link to={`/patients/${m.id}`}>{m.name}</Link>} <span className="code">{m.patientNo}</span>
                </td>
                <td>{m.isHead ? 'Main member' : relName(lists.data?.familyRelations, m.relation)}</td>
                <td>{m.lastVisit ? `last visit ${fmtDate(m.lastVisit)}` : 'never seen'}</td>
                <td>
                  {(!m.lastVisit || m.lastVisit < yearAgo) && (
                    <Link className="print-mark stale" to={`/appointments?patient=${m.id}`} title="No visit in the last year: book a family check-up">
                      check-up due
                    </Link>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        !adding && <p className="muted small">Not linked to a family. Patients who share a mobile number are offered at registration.</p>
      )}
      {adding && (
        <div>
          {!other ? (
            <PatientFinder autoFocus placeholder="Find a family member: name, mobile or patient ID" onPick={(p) => setOther({ id: p.id, name: p.name })} />
          ) : (
            <div className="small">
              Relation to the main member of <strong>{other.name}</strong>'s family: <RelationChips onPick={(c) => void attach(c)} />
            </div>
          )}
          <button className="link" onClick={() => (setAdding(false), setOther(null))}>
            Cancel
          </button>
        </div>
      )}
      {f && canEdit && (
        <button className="link small" onClick={() => void leave()}>
          Remove this patient from the family
        </button>
      )}
      {err && <p className="error">{err}</p>}
    </div>
  );
}
