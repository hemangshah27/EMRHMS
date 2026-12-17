import { createContext, useContext, useState } from 'react';
import { scalesForDiagnosis } from '@avc/shared';
import { labelOf } from '../lists';
import type { Val } from '../pages/Visit';
import type { ScaleDef, WorkupDef } from './hooks';

export const ClinicalContext = createContext<{ age: number | null; scales: ScaleDef[]; workups: WorkupDef[]; allergies?: string | null }>({ age: null, scales: [], workups: [] });

/**
 * Grade on a diagnosis line (GR scales, M3). The scales offered are those of the diagnosis's
 * workup and its words (DR -> ICDR and ETDRS; glaucoma -> field stage, DDLS ...); "other scale"
 * lists all 54. The criteria of each stage are one click away, so picking stays quick.
 */
export function GradePick({ values, editable, onChange }: { values: Val[]; editable: boolean; onChange: (grades: Val[]) => void }) {
  const { age, scales, workups } = useContext(ClinicalContext);
  const [help, setHelp] = useState(false);
  const [all, setAll] = useState(false);
  const dx = values.find((v) => v.field === 'DX-01');
  const dxLabel = dx ? (dx.code ? labelOf(dx.code) : (dx.text ?? '')) : '';
  const links = Object.fromEntries(workups.map((w) => [w.code, w.links]));
  const offered = scalesForDiagnosis(dxLabel, age, links);
  const picked = values.filter((v) => /^GR-\d+$/.test(v.field) && v.code);
  const scaleOf = (field: string) => scales.find((s) => s.field === field);
  const list = all || !offered.length ? scales : offered.map(scaleOf).filter((s): s is ScaleDef => !!s);
  const criteria = (code: string) => scales.flatMap((s) => s.options).find((o) => o.code === code);

  const pick = (code: string) => {
    const field = code.split('-').slice(0, 2).join('-');
    onChange([...picked.filter((p) => p.field !== field), { field, code }]);
  };

  if (!dxLabel && !picked.length) return <span className="muted small">—</span>;
  return (
    <span className="grade-pick">
      {picked.map((p) => {
        const c = criteria(p.code!);
        return (
          <span key={p.field} className="chip on" title={c?.criteria ?? ''}>
            {labelOf(p.code)} <span className="muted small">{scaleOf(p.field)?.scale ?? p.field}</span>
            {editable && (
              <button className="link" title="Remove" onClick={() => onChange(picked.filter((x) => x !== p))}>
                ✕
              </button>
            )}
          </span>
        );
      })}
      {editable && (dxLabel || all) && (
        <select
          value=""
          onChange={(e) => {
            if (e.target.value === '*') setAll(true);
            else if (e.target.value) pick(e.target.value);
          }}
        >
          <option value="">{picked.length ? '+ grade' : offered.length ? 'grade…' : 'grade (any scale)…'}</option>
          {list.map((s) => (
            <optgroup key={s.field} label={`${s.scale} (${s.field})`}>
              {s.options.map((o) => (
                <option key={o.code} value={o.code} title={o.criteria ?? ''}>
                  {o.label}
                </option>
              ))}
            </optgroup>
          ))}
          {!all && offered.length > 0 && <option value="*">other scale…</option>}
        </select>
      )}
      {(offered.length > 0 || picked.length > 0) && (
        <button className="link small" onClick={() => setHelp(!help)} title="Criteria for each stage">
          {help ? 'hide criteria' : 'criteria'}
        </button>
      )}
      {help && (
        <div className="grade-help">
          {[...new Set([...picked.map((p) => p.field), ...offered])].map((f) => {
            const s = scaleOf(f);
            if (!s) return null;
            return (
              <table key={f} className="data small">
                <caption>
                  {s.scale} <span className="muted">({s.field})</span>
                </caption>
                <tbody>
                  {s.options.map((o) => (
                    <tr key={o.code} className={picked.some((p) => p.code === o.code) ? 'picked' : ''}>
                      <td>
                        {editable ? (
                          <button className="link" onClick={() => pick(o.code)}>
                            {o.label}
                          </button>
                        ) : (
                          o.label
                        )}
                      </td>
                      <td>{o.criteria}</td>
                      <td className="muted">{o.next}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          })}
          {scales.find((s) => offered.includes(s.field))?.source && <div className="muted small">Source: {scales.find((s) => offered.includes(s.field))!.source}</div>}
        </div>
      )}
    </span>
  );
}
