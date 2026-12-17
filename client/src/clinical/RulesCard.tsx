import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { useCoreLists, useRules, type ScreenRule } from '../lists';
import { nameOfCode } from '../screens';

/**
 * Settings > Rules: the clinic's screen rules (CORE "Screen rules", RUL codes), grouped by screen and
 * section, each ticked on or off (or a number). Changes are kept in the activity log.
 */
export function RulesCard({ editable }: { editable: boolean }) {
  const qc = useQueryClient();
  const rules = useRules();
  const lists = useCoreLists();
  const countries = (lists.data?.countryCodes ?? []).filter((c) => c.dial && c.whatsapp);
  const [draft, setDraft] = useState<Record<string, boolean | number>>({});
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (rules.data) setDraft(Object.fromEntries(rules.data.rules.map((r) => [r.code, r.value])));
  }, [rules.data]);
  if (!rules.data) return null;
  const groups = new Map<string, ScreenRule[]>();
  for (const r of rules.data.rules) groups.set(`${r.screen} ${nameOfCode(r.screen)} › ${r.section}`, [...(groups.get(`${r.screen} ${nameOfCode(r.screen)} › ${r.section}`) ?? []), r]);
  const changed = rules.data.rules.filter((r) => draft[r.code] !== r.value);
  const save = async () => {
    setMsg('');
    try {
      await api('/api/rules', { method: 'PUT', body: { values: Object.fromEntries(changed.map((r) => [r.code, draft[r.code]!])) } });
      await qc.invalidateQueries({ queryKey: ['rules'] });
      setMsg('Saved. The rules work at once on every PC.');
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <div className="card" id="rules">
      <h2>Rules</h2>
      <p className="muted small">Tick to switch a rule on, untick to switch it off. Each rule has a code (RUL-…) so you can name it in an instruction.</p>
      {[...groups.entries()].map(([g, list]) => (
        <div key={g} className="rule-group">
          <h3>{g}</h3>
          {list.map((r) => (
            <div key={r.code} className={`rule-row ${draft[r.code] !== r.defaultValue ? 'not-default' : ''}`}>
              {r.kind === 'switch' ? (
                <label className="check">
                  <input type="checkbox" disabled={!editable} checked={draft[r.code] === true} onChange={(e) => setDraft({ ...draft, [r.code]: e.target.checked })} />
                  <span>
                    <span className="muted small">{r.field}:</span> {r.rule}
                  </span>
                </label>
              ) : r.code === 'RUL-003' && countries.length ? (
                // default country: picked by name (CORE "Country codes"); its digits go into RUL-002
                <label className="check">
                  <select
                    disabled={!editable}
                    value={String(draft[r.code] ?? '')}
                    onChange={(e) => {
                      const c = countries.find((x) => x.dial === e.target.value);
                      setDraft({ ...draft, 'RUL-003': Number(e.target.value), ...(c ? { 'RUL-002': c.min } : {}) });
                    }}
                  >
                    {!countries.some((c) => c.dial === String(draft[r.code])) && <option value={String(draft[r.code] ?? '')}>+{String(draft[r.code] ?? '')}</option>}
                    {countries.map((c) => (
                      <option key={c.code} value={c.dial}>
                        {c.country} +{c.dial}
                      </option>
                    ))}
                  </select>
                  <span>
                    <span className="muted small">{r.field}:</span> Default country for phone numbers (sets the digits in RUL-002 too)
                  </span>
                </label>
              ) : (
                <label className="check">
                  <input
                    type="number"
                    className="num"
                    disabled={!editable}
                    value={String(draft[r.code] ?? '')}
                    onChange={(e) => setDraft({ ...draft, [r.code]: e.target.value === '' ? 0 : Math.trunc(Number(e.target.value)) })}
                  />
                  <span>
                    <span className="muted small">{r.field}:</span> {r.rule}
                  </span>
                </label>
              )}
              <span className="code">{r.code}</span>
              <span className="muted small">default {r.kind === 'switch' ? (r.defaultValue ? 'on' : 'off') : String(r.defaultValue)}</span>
            </div>
          ))}
        </div>
      ))}
      {editable && (
        <div className="row">
          <button className="primary" disabled={!changed.length} onClick={save}>
            Save rules{changed.length ? ` (${changed.length} changed)` : ''}
          </button>
        </div>
      )}
      {msg && <p className="muted">{msg}</p>}
    </div>
  );
}
