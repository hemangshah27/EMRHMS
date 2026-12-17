import { createContext, useContext, useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  ADULT_MONTHS,
  VITAL,
  ageWords,
  bmiOf,
  bmiWords,
  centileOf,
  centileWords,
  growthAt,
  GROWTH_OF,
  valueLevel,
  vitalExpect,
  vitalForAge,
  vitalsOn,
  type BmiBandRow,
  type ExtraVital,
  type GrowthRow,
  type VitalNorm,
} from '@avc/shared';
import { api, errorText } from '../api';
import { useRules, type Opt } from '../lists';
import { WheelInput, type ValueRange } from './WheelInput';

export type VitalsLists = { growth: GrowthRow[]; norms: VitalNorm[]; bands: BmiBandRow[]; extras: ExtraVital[]; shown: string[] | null };

export function useVitalsLists() {
  return useQuery({ queryKey: ['lists', 'vitals'], queryFn: () => api<VitalsLists>('/api/lists/vitals'), staleTime: 5 * 60_000 });
}

/** The patient the Vitals section is for: age in months on the visit date, and sex (M / F). */
export const VitalsContext = createContext<{ patientId: string | null; months: number | null; sex: 'M' | 'F' | null }>({ patientId: null, months: null, sex: null });

const PLACE_KEY = 'avc.vitals.place';
const nowHHMM = () => new Date().toTimeString().slice(0, 5);

type Val = { field: string; eye?: string | null; code?: string | null; num?: string | null; text?: string | null; unit?: string | null };

const unitOf = (label: string) => /\(([^)]+)\)\s*$/.exec(label)?.[1] ?? null;
const nameOf = (label: string) => label.replace(/\s*\([^)]*\)\s*$/, '');

/**
 * The Vitals section (VIS-09). Every number box starts its wheel at the usual value for the patient's age and sex
 * (RUL-032) and turns amber outside the usual range (RUL-033); BMI is worked out and saved (RUL-034); a growth chart
 * link sits on top (RUL-035). Which vitals show is ticked in Settings > Vitals; a vital that already has a value
 * always shows.
 */
export function VitalsInput({ opts, mine, editable, put, ranges, first = true, onRemove }: { opts: Opt[]; mine: Val[]; editable: boolean; put: (v: Val[]) => void; ranges: Record<string, ValueRange[]>; /** the first reading shows the age line, BMI words and the chart link */ first?: boolean; onRemove?: () => void }) {
  const lists = useVitalsLists();
  const rules = useRules();
  const { patientId, months, sex } = useContext(VitalsContext);
  const L = lists.data;
  const extras = L?.extras ?? [];
  const byCode = new Map(extras.map((e) => [e.code, e]));
  const on = vitalsOn(extras, L?.shown);
  const has = (code: string) => mine.some((v) => v.code === code && (v.num || v.text));
  const visible = opts.filter((o) => {
    const x = byCode.get(o.code);
    if (o.code === VITAL.time || o.code === VITAL.takenAt) return false; // shown in the reading's own line
    if (has(o.code) && x?.kind !== 'Auto') return true;
    if (!x) return !extras.length; // masters without the vitals list: show every option as before
    return x.kind !== 'Auto' && x.kind !== 'Time' && on.has(o.code) && vitalForAge(x.ages, months);
  });
  const numOf = (code: string) => {
    const v = Number(mine.find((x) => x.code === code)?.num);
    return Number.isFinite(v) && v > 0 ? v : null;
  };
  const heightCm = numOf(VITAL.height);
  const useNorms = rules.on('RUL-032', true);
  const flag = rules.on('RUL-033', true);
  const bmiOn = rules.on('RUL-034', true) && opts.some((o) => o.code === VITAL.bmi) && (!extras.length || on.has(VITAL.bmi));
  const bmi = bmiOf(numOf(VITAL.weight), heightCm);
  const bmiInfo = bmi != null && L ? bmiWords(bmi, months, sex, L.growth, L.bands) : null;

  const timeOn = opts.some((o) => o.code === VITAL.time) && (!extras.length || on.has(VITAL.time));
  const placeOn = opts.some((o) => o.code === VITAL.takenAt) && (!extras.length || on.has(VITAL.takenAt));
  const places = byCode.get(VITAL.takenAt)?.choices ?? [];
  const textOf = (code: string) => mine.find((x) => x.code === code)?.text ?? '';
  /**
   * Saves the values: BMI follows weight and height; a reading gets the time of entry and this PC's last place
   * when its first value goes in, and loses them when it is emptied.
   */
  const save = (values: Val[]) => {
    let out = values;
    if (bmiOn) {
      const n = (code: string) => Number(out.find((x) => x.code === code)?.num) || null;
      const b = bmiOf(n(VITAL.weight), n(VITAL.height));
      out = out.filter((x) => x.code !== VITAL.bmi);
      if (b != null) out = [...out, { field: 'VIS-09', code: VITAL.bmi, num: b.toFixed(1), unit: 'kg/m²' }];
    }
    const real = out.some((x) => x.code !== VITAL.time && x.code !== VITAL.takenAt && (x.num || x.text));
    if (!real) out = out.filter((x) => x.code !== VITAL.time && x.code !== VITAL.takenAt);
    else if (!mine.some((x) => x.code !== VITAL.time && x.code !== VITAL.takenAt && (x.num || x.text))) {
      // the reading's first value: stamp the time, and this PC's last place
      if (timeOn && !out.some((x) => x.code === VITAL.time)) out = [...out, { field: 'VIS-09', code: VITAL.time, text: nowHHMM() }];
      const last = localStorage.getItem(PLACE_KEY);
      if (placeOn && last && places.includes(last) && !out.some((x) => x.code === VITAL.takenAt)) out = [...out, { field: 'VIS-09', code: VITAL.takenAt, text: last }];
    }
    put(out);
  };
  const setNum = (code: string, raw: string, unit: string | null) => {
    const val = raw.trim();
    const rest = mine.filter((x) => x.code !== code);
    save(val ? [...rest, { field: 'VIS-09', code, num: val, unit }] : rest);
  };
  const setText = (code: string, text: string) => {
    const rest = mine.filter((x) => x.code !== code);
    if (code === VITAL.takenAt && text) localStorage.setItem(PLACE_KEY, text);
    save(text ? [...rest, { field: 'VIS-09', code, text }] : rest);
  };

  const who = months == null ? 'Age not known: adult ranges' : `${sex === 'M' ? 'Male' : sex === 'F' ? 'Female' : 'Sex not known'}, ${ageWords(months)}${months <= ADULT_MONTHS ? ' (growth chart)' : ''}`;
  return (
    <div className="vitals">
      {(timeOn || placeOn || onRemove) && (
        <div className="vitals-reading row tight">
          {timeOn && (
            <label className="inline">
              Time
              <input type="time" disabled={!editable} value={textOf(VITAL.time)} onChange={(e) => setText(VITAL.time, e.target.value)} />
            </label>
          )}
          {placeOn && (
            <label className="inline">
              Taken at
              <select disabled={!editable} value={textOf(VITAL.takenAt)} onChange={(e) => setText(VITAL.takenAt, e.target.value)}>
                <option value="" />
                {places.map((c) => (
                  <option key={c}>{c}</option>
                ))}
                {textOf(VITAL.takenAt) && !places.includes(textOf(VITAL.takenAt)) && <option>{textOf(VITAL.takenAt)}</option>}
              </select>
            </label>
          )}
          {onRemove && editable && (
            <button type="button" className="link" onClick={onRemove} title="Remove this reading">
              ✕ Remove reading
            </button>
          )}
        </div>
      )}
      {first && (
      <div className="vitals-top muted small">
        {useNorms && <span>Usual values for: {who}</span>}
        {bmiOn && bmi != null && (
          <span className={`vital-chip ${bmiInfo?.level ?? ''}`} title="Worked out from weight and height; saved with the vitals">
            BMI <b>{bmi.toFixed(1)}</b>
            {bmiInfo?.text ? ` · ${bmiInfo.text}` : ''}
          </span>
        )}
        {rules.on('RUL-035', true) && patientId && (
          <Link to={`/patients/${patientId}/growth`} className="vital-link" title="O8 Growth chart: height, weight, BMI and head circumference with centiles">
            Growth chart and readings ↗
          </Link>
        )}
      </div>
      )}
      {!first && bmiOn && bmi != null && (
        <div className="vitals-top muted small">
          <span className={`vital-chip ${bmiInfo?.level ?? ''}`}>
            BMI <b>{bmi.toFixed(1)}</b>
            {bmiInfo?.text ? ` · ${bmiInfo.text}` : ''}
          </span>
        </div>
      )}
      <span className="chips">
        {visible.map((o) => {
          const x = byCode.get(o.code);
          const v = mine.find((m) => m.code === o.code);
          if (x?.kind === 'One')
            return (
              <label key={o.code} className="param">
                {o.label}
                <select disabled={!editable} value={v?.text ?? ''} onChange={(e) => setText(o.code, e.target.value)}>
                  <option value="" />
                  {x.choices.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                  {v?.text && !x.choices.includes(v.text) && <option>{v.text}</option>}
                </select>
              </label>
            );
          if (x?.kind === 'Several') {
            const picked = (v?.text ?? '').split(',').map((s) => s.trim()).filter(Boolean);
            return (
              <div key={o.code} className="param wide">
                {o.label}
                <span className="chips">
                  {x.choices.map((c) => {
                    const isOn = picked.includes(c);
                    return (
                      <button key={c} type="button" disabled={!editable} className={`chip ${isOn ? 'on' : ''}`} onClick={() => setText(o.code, (isOn ? picked.filter((p) => p !== c) : [...picked, c]).join(', '))}>
                        {c}
                      </button>
                    );
                  })}
                </span>
              </div>
            );
          }
          const base = ranges[o.code];
          const unit = unitOf(o.label);
          if (!base?.length)
            return (
              <label key={o.code} className="param">
                {o.label}
                <input disabled={!editable} inputMode="decimal" value={v?.num ?? ''} onChange={(e) => setNum(o.code, e.target.value, unit)} />
              </label>
            );
          const exp = base.map((r, i) => (useNorms && L ? vitalExpect({ code: o.code, part: i, months, sex, growth: L.growth, norms: L.norms, heightCm, step: r.step }) : null));
          const adjusted: ValueRange[] = base.map((r, i) => {
            const e = exp[i];
            return e ? { ...r, normal: Math.min(r.to, Math.max(r.from, e.start)), usual: `${e.low} to ${e.high}` } : r;
          });
          const parts = (v?.num ?? '').split('/');
          const warn = exp.map((e, i) => flag && !!e && parts[i] != null && parts[i] !== '' && valueLevel(Number(parts[i]), e) !== 'ok');
          const centile = GROWTH_OF[o.code] && v?.num && months != null && months <= ADULT_MONTHS && sex && L ? growthAt(L.growth, GROWTH_OF[o.code]!, sex, months) : null;
          const c = centile ? centileOf(Number(v!.num), centile.p) : null;
          return (
            <label key={o.code} className="param">
              <span>
                {nameOf(o.label)} {unit && <span className="muted">({unit})</span>}
                {c != null && <span className={`centile ${c < 3 || c > 97 ? 'warn' : ''}`}> {centileWords(c)}</span>}
              </span>
              <WheelInput disabled={!editable} ranges={adjusted} value={v?.num ?? ''} warn={warn} note={exp.find(Boolean)?.why} onChange={(raw) => setNum(o.code, raw, unit)} />
            </label>
          );
        })}
      </span>
    </div>
  );
}

/** Settings > Vitals: tick the vitals the Vitals section shows (Extra vitals list in the CORE masters). */
export function VitalsSettingsCard({ editable }: { editable: boolean }) {
  const lists = useVitalsLists();
  const qc = useQueryClient();
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState('');
  useEffect(() => {
    if (lists.data) setTicked(vitalsOn(lists.data.extras, lists.data.shown));
  }, [lists.data]);
  if (!lists.data?.extras.length) return null;
  const save = async () => {
    try {
      await api('/api/settings/vitals', { method: 'PUT', body: { shown: [...ticked] } });
      await qc.invalidateQueries({ queryKey: ['lists', 'vitals'] });
      setMsg('Vitals saved.');
    } catch (e) {
      setMsg(errorText(e));
    }
  };
  return (
    <div className="card" id="vitals-settings">
      <h2>Vitals shown on the case paper</h2>
      <p className="muted">
        Tick the vitals your clinic records. Values already saved always show. Age-limited vitals (head circumference, arm circumference) show only for that age. Usual ranges, BMI and the
        growth chart link have their own rules (RUL-032 to RUL-035) above.
      </p>
      <div className="vital-ticks">
        {lists.data.extras.map((x) => (
          <label key={x.code} className="tick" title={x.note}>
            <input
              type="checkbox"
              disabled={!editable}
              checked={ticked.has(x.code)}
              onChange={(e) => {
                const n = new Set(ticked);
                if (e.target.checked) n.add(x.code);
                else n.delete(x.code);
                setTicked(n);
              }}
            />
            {x.name}
            <span className="muted small">
              {' '}
              {x.kind === 'Auto' ? 'worked out' : x.kind === 'Time' ? 'time' : x.kind === 'Number' ? 'number' : x.kind === 'One' ? 'pick one' : 'tick several'}
              {x.ages !== 'All' ? ` · ${x.ages.toLowerCase()}` : ''}
            </span>
          </label>
        ))}
      </div>
      {editable && (
        <div className="row">
          <button className="primary" onClick={save}>
            Save vitals
          </button>
          {msg && <span className="muted">{msg}</span>}
        </div>
      )}
    </div>
  );
}
