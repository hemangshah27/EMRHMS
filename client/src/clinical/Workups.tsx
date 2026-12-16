import { useEffect, useMemo, useState } from 'react';
import { followUpOption, outOfRange, type ValueSpec } from '@avc/shared';
import { api, errorText, fmtDate } from '../api';
import { groupEntries, type Entry } from '../eye/common';
import { labelOf } from '../lists';
import { t } from '../i18n';
import type { Obs, SectionRow, Val } from '../pages/Visit';
import { applyAction, type AssistData, type WorkupDef } from './hooks';

const TYPE_TITLE: Record<'S' | 'G' | 'I' | 'V', string> = { S: 'Symptoms and history to ask', G: 'Signs to look for', I: 'Tests to order', V: 'Result values (if done)' };

/**
 * Diagnosis workups (DW, M3). A workup opens when its diagnosis is picked (or a rule suggests it
 * and the doctor agrees). Tick what applies, type result values (unit and usual range shown,
 * out-of-range in red), add any other item in words, and save. Saved as section E-DW: one entry
 * per workup, field = workup code, value = item code.
 */
export function WorkupsCard({ visitId, assist, defs, saved, meta, observations, editable, onSaved }: { visitId: string; assist: AssistData; defs: WorkupDef[]; saved: Obs[]; meta?: SectionRow; observations: Obs[]; editable: boolean; onSaved: () => void }) {
  const initial = useMemo(() => groupEntries(saved), [saved]);
  const [entries, setEntries] = useState<Entry[]>(initial);
  const [extra, setExtra] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    setEntries(initial);
    setDirty(false);
  }, [initial]);

  const openCodes = [...new Set([...assist.workups.map((w) => w.code), ...extra, ...entries.flatMap((e) => e.values.map((v) => v.field))])];
  const why = (code: string) => assist.workups.find((w) => w.code === code);
  const entryOf = (code: string) => entries.find((e) => e.values.some((v) => v.field === code)) ?? { entryId: null, values: [] };
  const setFor = (code: string, values: Val[]) => {
    setEntries((prev) => {
      const i = prev.findIndex((e) => e.values.some((v) => v.field === code));
      if (i < 0) return [...prev, { entryId: null, values }];
      return prev.map((e, j) => (j === i ? { ...e, values } : e));
    });
    setDirty(true);
    setMsg(null);
  };
  const save = async () => {
    try {
      await api(`/api/visits/${visitId}/sections/E-DW`, { method: 'PUT', body: { entries: entries.filter((e) => e.values.length).map((e) => ({ entryId: e.entryId, values: e.values })) } });
      setDirty(false);
      setMsg({ ok: true, text: t('saved') });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    }
  };

  return (
    <section className="card eye-card" id="E-DW">
      <div className="eye-card-head">
        <h2>Diagnosis workups</h2>
        {editable && (
          <select value="" onChange={(e) => e.target.value && setExtra([...extra, e.target.value])} title="Open another workup">
            <option value="">+ open a workup…</option>
            {defs
              .filter((d) => !openCodes.includes(d.code))
              .map((d) => (
                <option key={d.code} value={d.code}>
                  {d.diagnosis}
                </option>
              ))}
          </select>
        )}
      </div>
      <div className={`performed ${meta ? '' : 'none'}`}>
        {meta ? (
          <>
            {t('performedBy')}: <b>{meta.performedByName}</b>, {fmtDate(meta.performedAt)}
          </>
        ) : (
          <span className="muted">{openCodes.length ? 'Not saved yet' : 'A workup opens when its diagnosis is picked.'}</span>
        )}
      </div>
      {openCodes.map((code) => {
        const def = defs.find((d) => d.code === code);
        if (!def) return null;
        const w = why(code);
        return (
          <Workup
            key={code}
            def={def}
            why={w ? (w.why === 'diagnosis' ? `from diagnosis: ${w.dx}` : w.why === 'suggested' ? 'opened from a suggestion' : '') : ''}
            values={entryOf(code).values}
            editable={editable}
            onChange={(v) => setFor(code, v)}
            onFollowUp={async (option) => {
              try {
                await applyAction(visitId, observations, { kind: 'set-follow-up', option });
                setMsg({ ok: true, text: `Follow-up set: ${labelOf(option)}` });
                onSaved();
              } catch (e) {
                setMsg({ ok: false, text: errorText(e) });
              }
            }}
          />
        );
      })}
      {editable && openCodes.length > 0 && (
        <div className="row save-row">
          <button className={dirty ? 'primary big-btn' : 'big-btn'} disabled={!dirty} onClick={save}>
            {t('save')} workups
          </button>
          {msg && <span className={msg.ok ? 'ok' : 'error'}>{msg.text}</span>}
        </div>
      )}
    </section>
  );
}

function Workup({ def, why, values, editable, onChange, onFollowUp }: { def: WorkupDef; why: string; values: Val[]; editable: boolean; onChange: (v: Val[]) => void; onFollowUp: (option: string) => void }) {
  const [open, setOpen] = useState(true);
  const [other, setOther] = useState('');
  const ticked = new Set(values.filter((v) => v.code && !/-V\d+$/.test(v.code)).map((v) => v.code));
  const toggle = (code: string) => onChange(ticked.has(code) ? values.filter((v) => v.code !== code) : [...values, { field: def.code, code }]);
  const added = values.filter((v) => !v.code && v.text);
  const fu = followUpOption(def.followUp);
  return (
    <div className="workup">
      <button className="workup-head" onClick={() => setOpen(!open)}>
        <b>{def.diagnosis}</b> <span className="code">{def.code}</span> <span className="muted small">{why}</span>
        <span className="muted small">{open ? '▾' : '▸'}</span>
      </button>
      {open && (
        <div className="workup-body">
          {(['S', 'G', 'I'] as const).map((type) => {
            const items = def.items.filter((i) => i.type === type);
            if (!items.length) return null;
            return (
              <div key={type} className="workup-group">
                <div className="field-label">{TYPE_TITLE[type]}</div>
                <span className="chips">
                  {items.map((i) => (
                    <label key={i.code} className={`chip ${ticked.has(i.code) ? 'on' : ''}`} title={i.code}>
                      <input type="checkbox" disabled={!editable} checked={ticked.has(i.code)} onChange={() => toggle(i.code)} />
                      {i.text}
                    </label>
                  ))}
                </span>
              </div>
            );
          })}
          {def.items.some((i) => i.type === 'V') && (
            <div className="workup-group">
              <div className="field-label">{TYPE_TITLE.V}</div>
              <table className="data small workup-values">
                <tbody>
                  {def.items
                    .filter((i) => i.type === 'V')
                    .map((i) => (
                      <ValueRow key={i.code} field={def.code} code={i.code} spec={i.spec!} values={values} editable={editable} onChange={onChange} />
                    ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="workup-group">
            <div className="field-label">Other items (your own)</div>
            <span className="chips">
              {added.map((v, k) => (
                <span key={k} className="chip on">
                  {v.text}
                  {editable && (
                    <button className="link" onClick={() => onChange(values.filter((x) => x !== v))}>
                      ✕
                    </button>
                  )}
                </span>
              ))}
              {editable && (
                <input
                  value={other}
                  placeholder="+ add a symptom, sign, test or value"
                  onChange={(e) => setOther(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && other.trim()) {
                      onChange([...values, { field: def.code, text: other.trim() }]);
                      setOther('');
                    }
                  }}
                />
              )}
            </span>
          </div>
          {def.followUp && (
            <div className="workup-group muted small">
              Usual follow-up: {def.followUp}{' '}
              {editable && fu && (
                <button className="small" onClick={() => onFollowUp(fu)}>
                  Set follow-up {labelOf(fu)}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** One result value: unit and usual range from the masters, RE/LE or one box, red when outside the range. */
function ValueRow({ field, code, spec, values, editable, onChange }: { field: string; code: string; spec: ValueSpec; values: Val[]; editable: boolean; onChange: (v: Val[]) => void }) {
  const eyes: (string | null)[] = spec.perEye ? ['RE', 'LE'] : [null];
  const get = (eye: string | null) => values.find((v) => v.code === code && (v.eye ?? null) === eye);
  const set = (eye: string | null, raw: string) => {
    const rest = values.filter((v) => !(v.code === code && (v.eye ?? null) === eye));
    if (!raw.trim()) return onChange(rest);
    const n = Number(raw.trim());
    const isNum = !spec.choices && !spec.textual && raw.trim() !== '' && Number.isFinite(n);
    onChange([...rest, { field, code, eye, ...(isNum ? { num: String(n) } : { text: raw.trim() }), unit: spec.unit }]);
  };
  return (
    <tr>
      <td className="workup-name">{spec.name}</td>
      {eyes.map((eye) => {
        const v = get(eye);
        const shown = v?.num ?? v?.text ?? '';
        const bad = outOfRange(spec, v?.num != null ? Number(v.num) : null);
        return (
          <td key={eye ?? 'one'}>
            {eye && <span className={`eye-badge small ${eye}`}>{eye}</span>}{' '}
            {spec.choices ? (
              <select disabled={!editable} value={shown} onChange={(e) => set(eye, e.target.value)}>
                <option value="" />
                {spec.choices.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            ) : (
              <input className={`numbox ${bad ? 'bad' : ''}`} disabled={!editable} defaultValue={shown} key={shown} onBlur={(e) => e.target.value !== shown && set(eye, e.target.value)} placeholder={spec.textual ? 'text' : ''} />
            )}
            {spec.unit && <span className="muted small"> {spec.unit}</span>}
          </td>
        );
      })}
      {eyes.length === 1 && <td />}
      <td className="muted small">{spec.rangeText ? `usual ${spec.rangeText}` : ''}</td>
    </tr>
  );
}
