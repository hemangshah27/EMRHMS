import { IOP_TIME, K_CODES, TONOMETER_SCHIOTZ, kBand, kToMm, schiotzMmHg, type EyeSectionDef } from '@avc/shared';
import { labelOf } from '../lists';
import type { Obs, SectionRow, Val } from '../pages/Visit';
import { BOTH, EyeCard, EyeHead, NumBox, OneSelect, first, numOf, numStr, optsOf, put, useSectionState, type Entry, type Eye, type EyeLists } from './common';

type CardProps = { visitId: string; def: EyeSectionDef; lists: EyeLists; saved: Obs[]; meta?: SectionRow; editable: boolean; onSaved: () => void };

/** K1 / K2 with axis for one eye, from the keratometry or biometry values (AT-15). */
export function kOf(e: Entry | undefined, eye: Eye) {
  const k1 = e?.values.find((v) => v.field === 'AT-15' && v.eye === eye && v.code === K_CODES.k1);
  const k2 = e?.values.find((v) => v.field === 'AT-15' && v.eye === eye && v.code === K_CODES.k2);
  return { k1: numOf(k1), a1: k1?.text ? Number(k1.text) : null, k2: numOf(k2), a2: k2?.text ? Number(k2.text) : null };
}

/**
 * Keratometry: K1 and K2 (dioptres) with their axes for each eye, saved as AT-15 "K1 (D) and
 * axis" / "K2 (D) and axis" (number = dioptres, text = axis). Shows mm, mean K, corneal
 * astigmatism and the K band from the masters.
 */
export function KeratometryCard(props: CardProps) {
  const { lists, editable } = props;
  const st = useSectionState(props.visitId, props.def.key, props.saved, props.onSaved);
  const e = st.entries[0];
  const update = (fn: (x: Entry) => Entry) => st.setEntries((prev) => (prev.length ? [fn(prev[0]!), ...prev.slice(1)] : [fn({ entryId: null, values: [] })]));
  const setK = (eye: Eye, which: 'k1' | 'k2', d: number | null, axis: number | null) =>
    update((x) => {
      const code = K_CODES[which];
      const rest = x.values.filter((v) => !(v.field === 'AT-15' && v.eye === eye && v.code === code));
      return { ...x, values: d == null ? rest : [...rest, { field: 'AT-15', eye, code, num: numStr(d), unit: 'D', text: axis == null ? null : String(axis) }] };
    });
  return (
    <EyeCard id={props.def.key} def={props.def} meta={props.meta} editable={editable} state={st}>
      <div className="row">
        <label className="inline">
          Keratometer
          <OneSelect disabled={!editable} opts={optsOf(lists, 'AT-09')} value={first(e, 'AT-09')?.code} onChange={(c) => update((x) => put(x, 'AT-09', undefined, c ? [{ field: 'AT-09', code: c }] : []))} />
        </label>
      </div>
      <div className="two-eyes">
        {BOTH.map((eye) => {
          const k = kOf(e, eye);
          const mean = k.k1 != null && k.k2 != null ? (k.k1 + k.k2) / 2 : null;
          return (
            <div key={eye} className="eye-col">
              <EyeHead eye={eye} />
              <table className="eye-table">
                <thead>
                  <tr>
                    <th />
                    <th>Dioptres</th>
                    <th>Axis °</th>
                    <th>mm</th>
                  </tr>
                </thead>
                <tbody>
                  {(['k1', 'k2'] as const).map((w) => {
                    const d = w === 'k1' ? k.k1 : k.k2;
                    const a = w === 'k1' ? k.a1 : k.a2;
                    return (
                      <tr key={w}>
                        <td className="test-name">{w.toUpperCase()}</td>
                        <td>
                          <NumBox disabled={!editable} value={d} onChange={(n) => setK(eye, w, n, a ?? (w === 'k2' && k.a1 != null ? ((k.a1 + 89) % 180) + 1 : null))} placeholder="43.50" />
                        </td>
                        <td>
                          <NumBox disabled={!editable || d == null} className="axis" value={a} onChange={(n) => setK(eye, w, d, n)} placeholder="180" />
                        </td>
                        <td>{d != null && d >= 30 && d <= 60 ? kToMm(d).toFixed(2) : ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {mean != null && (
                <div className="k-summary">
                  Mean K <b>{mean.toFixed(2)} D</b> · corneal cyl <b>{Math.abs(k.k2! - k.k1!).toFixed(2)} D</b> · <span className={/keratoconus/.test(kBand(Math.max(k.k1!, k.k2!))) ? 'error' : ''}>{kBand(Math.max(k.k1!, k.k2!))}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </EyeCard>
  );
}

const nowHHMM = () => new Date().toTimeString().slice(0, 5);
const isReading = (e: Entry) => e.values.some((v) => v.field === 'IOP-01');

/**
 * IOP: one row per reading (tonometer, time, RE, LE). With a Schiotz tonometer the scale
 * reading is picked and the mmHg comes from the 1955 table in the masters; otherwise the
 * mmHg is typed. Pachymetry (CCT) below.
 */
export function IopCard(props: CardProps) {
  const { lists, editable } = props;
  const st = useSectionState(props.visitId, props.def.key, props.saved, props.onSaved);
  const readings = st.entries.map((e, i) => ({ e, i })).filter((x) => isReading(x.e));
  const mainIdx = st.entries.findIndex((e) => !isReading(e) && e.values.length);
  const main = st.entries[mainIdx];
  const updateAt = (i: number, fn: (e: Entry) => Entry) => st.setEntries((prev) => prev.map((e, j) => (j === i ? fn(e) : e)));
  const updateMain = (fn: (e: Entry) => Entry) =>
    st.setEntries((prev) => {
      const i = prev.findIndex((e) => !isReading(e) && e.values.length);
      if (i >= 0) return prev.map((e, j) => (j === i ? fn(e) : e));
      return [...prev, fn({ entryId: null, values: [] })];
    });
  const lastTonometer = readings.length ? first(readings[readings.length - 1]!.e, 'IOP-01')?.code : 'IOP-01-004';
  const addReading = () =>
    st.setEntries((prev) => [...prev, { entryId: null, values: [{ field: 'IOP-01', code: lastTonometer ?? 'IOP-01-004' }, { field: 'IOP-06', code: IOP_TIME, text: nowHHMM() }] }]);
  const tools = editable ? <button onClick={addReading}>+ Add reading</button> : null;

  return (
    <EyeCard id={props.def.key} def={props.def} meta={props.meta} editable={editable} state={st} tools={tools}>
      {readings.length === 0 && <p className="muted">No IOP yet. Press “+ Add reading”.</p>}
      {readings.length > 0 && (
        <table className="eye-table iop">
          <thead>
            <tr>
              <th>Tonometer</th>
              <th>Time</th>
              {BOTH.map((eye) => (
                <th key={eye}>
                  <EyeHead eye={eye} />
                </th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {readings.map(({ e, i }) => {
              const ton = first(e, 'IOP-01')?.code ?? null;
              const sch = ton ? TONOMETER_SCHIOTZ[ton] : undefined;
              return (
                <tr key={i}>
                  <td>
                    <OneSelect
                      disabled={!editable}
                      opts={optsOf(lists, 'IOP-01')}
                      value={ton}
                      onChange={(c) => c && updateAt(i, (x) => ({ ...x, values: x.values.filter((v) => !['IOP-02', 'IOP-03', 'IOP-04', 'IOP-05', 'IOP-09', 'IOP-01'].includes(v.field)).concat({ field: 'IOP-01', code: c }) }))}
                    />
                  </td>
                  <td>
                    <input
                      className="time"
                      type="time"
                      disabled={!editable}
                      value={first(e, 'IOP-06')?.text ?? ''}
                      onChange={(ev) => updateAt(i, (x) => put(x, 'IOP-06', undefined, ev.target.value ? [{ field: 'IOP-06', code: IOP_TIME, text: ev.target.value }] : []))}
                    />
                  </td>
                  {BOTH.map((eye) => {
                    const mm = numOf(first(e, 'IOP-02', eye));
                    return (
                      <td key={eye} className="iop-cell">
                        {sch ? (
                          <span className="row tight">
                            <OneSelect
                              disabled={!editable}
                              placeholder={`scale (${sch.weight})`}
                              opts={optsOf(lists, sch.field)}
                              value={first(e, sch.field, eye)?.code}
                              onChange={(c) => {
                                const m = c ? schiotzMmHg(labelOf(c)) : null;
                                updateAt(i, (x) => {
                                  let y = put(x, sch.field, eye, c ? [{ field: sch.field, eye, code: c }] : []);
                                  y = put(y, 'IOP-02', eye, m != null ? [{ field: 'IOP-02', eye, num: m.toFixed(1), unit: 'mmHg' }] : []);
                                  return y;
                                });
                              }}
                            />
                            {mm != null && <b className={mm > 21 ? 'error' : ''}>{mm} mmHg</b>}
                          </span>
                        ) : (
                          <span className="row tight">
                            <NumBox
                              disabled={!editable}
                              className={mm != null && mm > 21 ? 'high' : ''}
                              value={mm}
                              onChange={(n) => updateAt(i, (x) => put(x, 'IOP-02', eye, n == null ? [] : [{ field: 'IOP-02', eye, num: numStr(n), unit: 'mmHg' } as Val]))}
                              placeholder="mmHg"
                            />
                            <span className="muted">mmHg</span>
                          </span>
                        )}
                      </td>
                    );
                  })}
                  <td>
                    {editable && (
                      <button className="small" onClick={() => st.setEntries((prev) => prev.filter((_, j) => j !== i))}>
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      <div className="row wrap pachy">
        <label className="inline">
          Pachymeter
          <OneSelect disabled={!editable} opts={optsOf(lists, 'IOP-07')} value={first(main, 'IOP-07')?.code} onChange={(c) => updateMain((x) => put(x, 'IOP-07', undefined, c ? [{ field: 'IOP-07', code: c }] : []))} />
        </label>
        {BOTH.map((eye) => (
          <label key={eye} className="inline">
            CCT {eye} (microns)
            <NumBox disabled={!editable} value={numOf(first(main, 'IOP-08', eye))} onChange={(n) => updateMain((x) => put(x, 'IOP-08', eye, n == null ? [] : [{ field: 'IOP-08', eye, num: numStr(n), unit: 'µm' }]))} placeholder="540" />
          </label>
        ))}
      </div>
    </EyeCard>
  );
}
