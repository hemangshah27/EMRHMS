import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EYES, SECTION, VISIT_STATUS, isRepeat, type FieldUse, type RepeatGroup, type SectionLayout, type SessionUser } from '@avc/shared';
import { api, errorText, fmtDate } from '../api';
import { canEdit } from '../App';
import { t } from '../i18n';
import { labelOf, seedLabels, useCasePaperLists, useCoreLists, useLabels, type Opt } from '../lists';
import { ageSex, type Patient } from './Patients';

export type Val = { field: string; eye?: string | null; code?: string | null; num?: string | null; text?: string | null; unit?: string | null };
type Entry = { entryId: string | null; group: number | 'main'; values: Val[] };

export type Obs = {
  id: string;
  section: string;
  fieldCode: string;
  entryId: string;
  position: number;
  eye: string | null;
  valueCode: string | null;
  valueNum: string | null;
  valueText: string | null;
  unit: string | null;
  performedAt: string;
};
export type SectionRow = { section: string; performedByName: string; performedAt: string; updatedAt: string | null };
export type VisitDetail = {
  visit: { id: string; visitDate: string; queueNo: number; status: string; reason: string | null; doctorId: string | null; patientId: string };
  patient: Patient;
  doctorName: string | null;
  sections: SectionRow[];
  observations: Obs[];
};

const toVal = (o: Obs): Val => ({ field: o.fieldCode, eye: o.eye, code: o.valueCode, num: o.valueNum, text: o.valueText, unit: o.unit });

/** Split a section's saved values into the main entry and one entry per repeated row. */
function toEntries(layout: SectionLayout, obs: Obs[]): Entry[] {
  const groups = layout.items.map((i, n) => (isRepeat(i) ? { n, fields: new Set(i.parts.map((p) => p.field)) } : null)).filter(Boolean) as { n: number; fields: Set<string> }[];
  const byEntry = new Map<string, Obs[]>();
  for (const o of obs) byEntry.set(o.entryId, [...(byEntry.get(o.entryId) ?? []), o]);
  const out: Entry[] = [];
  for (const [entryId, rows] of [...byEntry.entries()].sort((a, b) => a[1][0]!.position - b[1][0]!.position)) {
    const g = groups.find((x) => rows.some((r) => x.fields.has(r.fieldCode)));
    out.push({ entryId, group: g ? g.n : 'main', values: rows.map(toVal) });
  }
  if (!out.some((e) => e.group === 'main')) out.unshift({ entryId: null, group: 'main', values: [] });
  return out;
}

export function VisitPage({ me }: { me: SessionUser }) {
  const { id } = useParams();
  const nav = useNavigate();
  const lists = useCasePaperLists();
  const core = useCoreLists();
  const d = useQuery({ queryKey: ['visit', id], queryFn: () => api<VisitDetail>(`/api/visits/${id}`) });
  const [msg, setMsg] = useState('');
  if (lists.data) seedLabels(lists.data.options);
  if (core.data) seedLabels([...core.data.visitReasons, ...core.data.visitStatuses]);
  const labels = useLabels(d.data?.observations.map((o) => o.valueCode) ?? []);
  void labels;

  if (!d.data || !lists.data) return <div className="muted">…</div>;
  const { visit, patient } = d.data;
  const status = async (s: string) => {
    try {
      await api(`/api/visits/${visit.id}/status`, { body: { status: s } });
      void d.refetch();
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  const mayMove = canEdit(me, SECTION.queue) || canEdit(me, SECTION.examination) || canEdit(me, SECTION.diagnosisRx);

  return (
    <div>
      <div className="card sticky">
        <div className="row between wrap">
          <div>
            <h2>
              <Link to={`/patients/${patient.id}`}>{patient.name}</Link> <span className="muted">{ageSex(patient)}</span>
            </h2>
            <span className="code">{patient.patientNo}</span> · visit {visit.visitDate} #{visit.queueNo} · {labelOf(visit.reason)} · {labelOf(visit.status)}
            {d.data.doctorName && <> · Dr {d.data.doctorName}</>}
            {patient.allergies && <div className="error">Allergies: {patient.allergies}</div>}
          </div>
          <div className="row wrap">
            {mayMove && visit.status === VISIT_STATUS.waiting && <button onClick={() => status(VISIT_STATUS.engaged)}>{t('call')}</button>}
            {mayMove && visit.status === VISIT_STATUS.engaged && <button onClick={() => status(VISIT_STATUS.completed)}>{t('complete')}</button>}
            <button onClick={() => window.open(`/print/visit/${visit.id}`, '_blank')}>
              {t('print')} {t('caseP')}
            </button>
            <button onClick={() => window.open(`/print/rx/${visit.id}?size=A5`, '_blank')}>
              {t('print')} {t('prescription')} A5
            </button>
            {canEdit(me, SECTION.billing) && <button onClick={() => nav(`/billing/new?patient=${patient.id}&visit=${visit.id}`)}>{t('bill')}</button>}
          </div>
        </div>
        {msg && <p className="error">{msg}</p>}
      </div>
      {lists.data.layout.map((s) => (
        <SectionEditor
          key={s.key}
          visitId={visit.id}
          layout={s}
          options={lists.data!.options}
          fieldNames={Object.fromEntries(lists.data!.fields.map((f) => [f.fieldCode, f.field]))}
          saved={d.data!.observations.filter((o) => o.section === s.key)}
          meta={d.data!.sections.find((x) => x.section === s.key)}
          editable={canEdit(me, s.access) && visit.status !== VISIT_STATUS.cancelled}
          onSaved={() => d.refetch()}
        />
      ))}
    </div>
  );
}

function SectionEditor(props: {
  visitId: string;
  layout: SectionLayout;
  options: Opt[];
  fieldNames: Record<string, string>;
  saved: Obs[];
  meta?: SectionRow;
  editable: boolean;
  onSaved: () => void;
}) {
  const { layout, options, fieldNames, saved, meta, editable } = props;
  const initial = useMemo(() => toEntries(layout, saved), [saved, layout]);
  const [entries, setEntries] = useState<Entry[]>(initial);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState('');
  useEffect(() => {
    setEntries(initial);
    setDirty(false);
  }, [initial]);

  const opts = (field: string) => options.filter((o) => o.field === field);
  const update = (idx: number, values: Val[]) => {
    setEntries(entries.map((e, i) => (i === idx ? { ...e, values } : e)));
    setDirty(true);
  };
  const mainIdx = entries.findIndex((e) => e.group === 'main');

  const save = async () => {
    setMsg('');
    try {
      const payload = entries.filter((e) => e.values.length).map((e) => ({ entryId: e.entryId, values: e.values }));
      await api(`/api/visits/${props.visitId}/sections/${layout.key}`, { method: 'PUT', body: { entries: payload } });
      setDirty(false);
      setMsg(t('saved'));
      props.onSaved();
    } catch (e) {
      setMsg(errorText(e));
    }
  };

  return (
    <div className="card section">
      <div className="row between">
        <h3>{layout.title}</h3>
        <span className="muted small">
          {meta ? `${t('performedBy')}: ${meta.performedByName}, ${fmtDate(meta.performedAt)}${meta.updatedAt ? ` (changed ${fmtDate(meta.updatedAt)})` : ''}` : ''}
        </span>
      </div>
      {layout.items.map((item, n) =>
        isRepeat(item) ? (
          <RepeatEditor
            key={n}
            group={item}
            rows={entries.map((e, i) => ({ e, i })).filter((x) => x.e.group === n)}
            opts={opts}
            fieldNames={fieldNames}
            editable={editable}
            onChange={update}
            onAdd={() => (setEntries([...entries, { entryId: null, group: n, values: [] }]), setDirty(true))}
            onRemove={(i) => (setEntries(entries.filter((_, j) => j !== i)), setDirty(true))}
          />
        ) : (
          <div className="field-row" key={n}>
            <div className="field-label">{item.label ?? fieldNames[item.field] ?? item.field}</div>
            <FieldInput use={item} values={entries[mainIdx]?.values ?? []} opts={opts(item.field)} editable={editable} onChange={(v) => update(mainIdx, v)} />
          </div>
        ),
      )}
      {editable && (
        <div className="row">
          <button className={dirty ? 'primary' : ''} disabled={!dirty} onClick={save}>
            {t('save')} {layout.title.toLowerCase()}
          </button>
          {msg && <span className="muted">{msg}</span>}
        </div>
      )}
    </div>
  );
}

function RepeatEditor(props: {
  group: RepeatGroup;
  rows: { e: Entry; i: number }[];
  opts: (f: string) => Opt[];
  fieldNames: Record<string, string>;
  editable: boolean;
  onChange: (i: number, v: Val[]) => void;
  onAdd: () => void;
  onRemove: (i: number) => void;
}) {
  const { group, rows, opts, fieldNames, editable } = props;
  return (
    <div className="repeat">
      <div className="field-label">{group.title}</div>
      <table className="data small">
        <thead>
          <tr>
            {group.parts.map((p) => (
              <th key={p.field}>{p.label ?? fieldNames[p.field] ?? p.field}</th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map(({ e, i }) => (
            <tr key={i}>
              {group.parts.map((p) => (
                <td key={p.field}>
                  <FieldInput use={p} values={e.values} opts={opts(p.field)} editable={editable} onChange={(v) => props.onChange(i, v)} compact />
                </td>
              ))}
              <td>
                {editable && (
                  <button className="link" onClick={() => props.onRemove(i)} title="Remove this line">
                    ✕
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {editable && (
        <button className="small" onClick={props.onAdd}>
          + Add
        </button>
      )}
    </div>
  );
}

/** One field inside an entry. Reads and writes only that field's values in the entry. */
export function FieldInput({ use, values, opts, editable, onChange, compact }: { use: FieldUse; values: Val[]; opts: Opt[]; editable: boolean; onChange: (v: Val[]) => void; compact?: boolean }) {
  const mine = values.filter((v) => v.field === use.field);
  const others = values.filter((v) => v.field !== use.field);
  const put = (vals: Val[]) => onChange([...others, ...vals]);
  const eye = mine[0]?.eye ?? null;
  const eyeSel = use.eye ? (
    <select className="eye" disabled={!editable} value={eye ?? ''} onChange={(e) => put(mine.map((v) => ({ ...v, eye: e.target.value || null })))}>
      <option value="">eye</option>
      {EYES.map((x) => (
        <option key={x}>{x}</option>
      ))}
    </select>
  ) : null;

  switch (use.kind) {
    case 'one':
      return (
        <span className="row tight">
          <select disabled={!editable} value={mine[0]?.code ?? ''} onChange={(e) => put(e.target.value ? [{ field: use.field, code: e.target.value, eye }] : [])}>
            <option value="" />
            {opts.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
            {mine[0]?.code && !opts.some((o) => o.code === mine[0]!.code) && <option value={mine[0].code}>{labelOf(mine[0].code)}</option>}
          </select>
          {eyeSel}
        </span>
      );
    case 'many': {
      const on = new Set(mine.map((v) => v.code));
      if (compact) {
        // Inside a table row a long tick list is too tall: show the picked items and a "+ add" list.
        return (
          <span className="chips">
            {mine.map((v) => (
              <span key={v.code ?? v.text} className="chip on">
                {labelOf(v.code)}
                {editable && (
                  <button className="link" onClick={() => put(mine.filter((x) => x.code !== v.code))} title="Remove">
                    ✕
                  </button>
                )}
              </span>
            ))}
            {editable && (
              <select value="" onChange={(e) => e.target.value && put([...mine, { field: use.field, code: e.target.value, eye }])}>
                <option value="">+ add…</option>
                {opts
                  .filter((o) => !on.has(o.code))
                  .map((o) => (
                    <option key={o.code} value={o.code}>
                      {o.label}
                    </option>
                  ))}
              </select>
            )}
          </span>
        );
      }
      return (
        <span className={compact ? '' : 'chips'}>
          {opts.map((o) => (
            <label key={o.code} className={`chip ${on.has(o.code) ? 'on' : ''}`}>
              <input
                type="checkbox"
                disabled={!editable}
                checked={on.has(o.code)}
                onChange={(e) => put(e.target.checked ? [...mine, { field: use.field, code: o.code, eye }] : mine.filter((v) => v.code !== o.code))}
              />
              {o.label}
            </label>
          ))}
          {eyeSel}
        </span>
      );
    }
    case 'number-per-option':
    case 'text-per-option':
      return (
        <span className="chips">
          {opts.map((o) => {
            const v = mine.find((x) => x.code === o.code);
            const unit = /\(([^)]+)\)\s*$/.exec(o.label)?.[1] ?? null;
            const isNum = use.kind === 'number-per-option';
            return (
              <label key={o.code} className="param">
                {o.label}
                <input
                  disabled={!editable}
                  inputMode={isNum ? 'decimal' : undefined}
                  value={(isNum ? v?.num : v?.text) ?? ''}
                  onChange={(e) => {
                    const val = e.target.value.trim();
                    const rest = mine.filter((x) => x.code !== o.code);
                    put(val ? [...rest, { field: use.field, code: o.code, ...(isNum ? { num: val, unit } : { text: val }) }] : rest);
                  }}
                />
              </label>
            );
          })}
        </span>
      );
    case 'number-unit':
      return (
        <span className="row tight">
          <input
            className="num"
            disabled={!editable}
            inputMode="decimal"
            value={mine[0]?.num ?? ''}
            onChange={(e) => put(e.target.value || mine[0]?.code ? [{ field: use.field, num: e.target.value || null, code: mine[0]?.code ?? null }] : [])}
          />
          <select disabled={!editable} value={mine[0]?.code ?? ''} onChange={(e) => put([{ field: use.field, num: mine[0]?.num ?? null, code: e.target.value || null }].filter((v) => v.num || v.code))}>
            <option value="" />
            {opts.map((o) => (
              <option key={o.code} value={o.code}>
                {o.label}
              </option>
            ))}
          </select>
        </span>
      );
    case 'text':
      return <textarea disabled={!editable} value={mine[0]?.text ?? ''} onChange={(e) => put(e.target.value ? [{ field: use.field, text: e.target.value }] : [])} />;
    case 'search':
      return (
        <span className="row tight">
          <SearchPick field={use.field} value={mine[0] ?? null} editable={editable} onPick={(v) => put(v ? [{ ...v, eye }] : [])} />
          {eyeSel}
        </span>
      );
  }
}

/** Type to search a long master list; Enter on no match keeps the typed words as text. */
function SearchPick({ field, value, editable, onPick }: { field: string; value: Val | null; editable: boolean; onPick: (v: Val | null) => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const res = useQuery({
    queryKey: ['opt-search', field, q],
    enabled: open && q.length >= 2,
    queryFn: () => api<{ options: Opt[] }>(`/api/lists/options?field=${field}&q=${encodeURIComponent(q)}&limit=15`),
  });
  if (res.data) seedLabels(res.data.options);
  if (value && !open) {
    return (
      <span className="picked">
        {value.code ? labelOf(value.code) : <em>{value.text}</em>}
        {editable && (
          <button className="link" onClick={() => (onPick(null), setOpen(true))}>
            change
          </button>
        )}
      </span>
    );
  }
  if (!editable) return <span className="muted">—</span>;
  return (
    <span className="search-pick">
      <input
        value={q}
        placeholder="type to search"
        onFocus={() => setOpen(true)}
        onChange={(e) => (setQ(e.target.value), setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            const first = res.data?.options[0];
            if (first) onPick({ field, code: first.code });
            else if (q.trim()) onPick({ field, text: q.trim() });
            setQ('');
            setOpen(false);
          }
        }}
      />
      {open && q.length >= 2 && (
        <ul className="dropdown">
          {res.data?.options.map((o) => (
            <li key={o.code} onMouseDown={() => (onPick({ field, code: o.code }), setQ(''), setOpen(false))}>
              {o.label}
            </li>
          ))}
          {res.data && (
            <li className="muted" onMouseDown={() => (onPick({ field, text: q.trim() }), setQ(''), setOpen(false))}>
              Use “{q.trim()}” as typed
            </li>
          )}
        </ul>
      )}
    </span>
  );
}
