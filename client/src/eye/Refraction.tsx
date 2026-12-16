import { useState } from 'react';
import { FINAL_RX, RF_METHOD, fmtD, logmarOf, parseDioptre, rxLine, sphericalEquivalent, transpose, type EyeSectionDef, type RxEye } from '@avc/shared';
import { labelOf } from '../lists';
import type { Obs, SectionRow, Val } from '../pages/Visit';
import { BOTH, ChipPicker, EyeCard, EyeHead, NumBox, OneSelect, first, numOf, numStr, optsOf, put, useSectionState, vals, type Entry, type Eye, type EyeLists } from './common';

const RX_FIELDS = { sph: 'RF-02', cyl: 'RF-03', axis: 'RF-04', add: 'RF-05', prism: 'RF-06' } as const;

export function rxOf(e: Entry | undefined, eye: Eye): RxEye {
  return {
    sph: numOf(first(e, 'RF-02', eye)),
    cyl: numOf(first(e, 'RF-03', eye)),
    axis: numOf(first(e, 'RF-04', eye)),
    add: numOf(first(e, 'RF-05', eye)),
    prism: numOf(first(e, 'RF-06', eye)),
    base: first(e, 'RF-07', eye)?.code ?? null,
  };
}

function setRx(e: Entry, eye: Eye, rx: RxEye): Entry {
  let x = e;
  for (const [k, f] of Object.entries(RX_FIELDS) as [keyof typeof RX_FIELDS, string][]) {
    const n = rx[k];
    x = put(x, f, eye, n == null ? [] : [{ field: f, eye, num: numStr(n), unit: k === 'axis' ? null : k === 'prism' ? 'PD' : 'D' }]);
  }
  return put(x, 'RF-07', eye, rx.base ? [{ field: 'RF-07', eye, code: rx.base }] : []);
}

const isRow = (e: Entry) => e.values.some((v) => v.field === 'RF-01');
const ADD_ROWS = [RF_METHOD.autoRef, RF_METHOD.retinoscopy, RF_METHOD.subjective, RF_METHOD.cycloplegic, RF_METHOD.final];

/**
 * Refraction: one row per method (auto-refractometer, retinoscopy, subjective, cycloplegic,
 * final glasses Rx...), each with RE and LE sphere, cylinder, axis, add, prism and the vision
 * with that correction. The row "Final prescription" is what the glasses Rx prints.
 */
export function RefractionCard(props: { visitId: string; def: EyeSectionDef; lists: EyeLists; saved: Obs[]; meta?: SectionRow; editable: boolean; onSaved: () => void }) {
  const { lists, editable } = props;
  const st = useSectionState(props.visitId, props.def.key, props.saved, props.onSaved);
  const [addKind, setAddKind] = useState<string>(RF_METHOD.autoRef);
  const methods = optsOf(lists, 'RF-01');
  const rows = st.entries.map((e, i) => ({ e, i })).filter((x) => isRow(x.e));
  const mainIdx = st.entries.findIndex((e) => !isRow(e) && e.values.length);
  const main = st.entries[mainIdx];
  const hasFinal = rows.some((r) => first(r.e, 'RF-01')?.code === FINAL_RX);

  const updateAt = (i: number, fn: (e: Entry) => Entry) => st.setEntries((prev) => prev.map((e, j) => (j === i ? fn(e) : e)));
  const updateMain = (fn: (e: Entry) => Entry) =>
    st.setEntries((prev) => {
      const i = prev.findIndex((e) => !isRow(e) && e.values.length);
      if (i >= 0) return prev.map((e, j) => (j === i ? fn(e) : e));
      return [...prev, fn({ entryId: null, values: [] })];
    });
  const addRow = (method: string, from?: Entry) =>
    st.setEntries((prev) => {
      let e: Entry = { entryId: null, values: [{ field: 'RF-01', code: method }] };
      if (from) for (const eye of BOTH) e = setRx(e, eye, rxOf(from, eye));
      if (from) for (const v of vals(from, 'VA-02')) e = { ...e, values: [...e.values, { ...v }] };
      return [...prev, e];
    });

  const tools = editable ? (
    <>
      <select value={addKind} onChange={(e) => setAddKind(e.target.value)}>
        {[...ADD_ROWS.map((c) => methods.find((m) => m.code === c)).filter(Boolean), ...methods.filter((m) => !ADD_ROWS.includes(m.code as never))].map((m) => (
          <option key={m!.code} value={m!.code}>
            {m!.label}
          </option>
        ))}
      </select>
      <button onClick={() => addRow(addKind)}>+ Add row</button>
    </>
  ) : null;

  return (
    <EyeCard id={props.def.key} def={props.def} meta={props.meta} editable={editable} state={st} tools={tools}>
      {rows.length === 0 && <p className="muted">No refraction yet. Pick the method on the right and press “+ Add row”.</p>}
      {rows.map(({ e, i }) => {
        const method = first(e, 'RF-01')?.code ?? null;
        const final = method === FINAL_RX;
        return (
          <div key={i} className={`rx-row ${final ? 'final' : ''}`}>
            <div className="row between">
              <div className="row tight">
                <OneSelect disabled={!editable} opts={methods} value={method} onChange={(c) => c && updateAt(i, (x) => put(x, 'RF-01', undefined, [{ field: 'RF-01', code: c }]))} />
                {final && <span className="pill st-done">Glasses Rx (prints)</span>}
              </div>
              {editable && (
                <div className="row tight">
                  <button className="small" title="Copy the right eye values to the left eye" onClick={() => updateAt(i, (x) => setRx(x, 'LE', rxOf(x, 'RE')))}>
                    RE → LE
                  </button>
                  {!final && (
                    <button className="small" onClick={() => (hasFinal ? null : addRow(FINAL_RX, e))} disabled={hasFinal} title={hasFinal ? 'There is already a final glasses Rx row' : ''}>
                      Use as glasses Rx
                    </button>
                  )}
                  <button className="small" onClick={() => st.setEntries((prev) => prev.filter((_, j) => j !== i))}>
                    Remove row
                  </button>
                </div>
              )}
            </div>
            <table className="eye-table rx">
              <thead>
                <tr>
                  <th />
                  <th>Sphere</th>
                  <th>Cyl</th>
                  <th>Axis</th>
                  <th>Add</th>
                  <th>Prism</th>
                  <th>Base</th>
                  <th>Vision</th>
                  <th className="muted">SE / plus-cyl</th>
                </tr>
              </thead>
              <tbody>
                {BOTH.map((eye) => {
                  const rx = rxOf(e, eye);
                  const set = (patch: Partial<RxEye>) => updateAt(i, (x) => setRx(x, eye, { ...rxOf(x, eye), ...patch }));
                  const va = first(e, 'VA-02', eye);
                  const se = sphericalEquivalent(rx);
                  return (
                    <tr key={eye}>
                      <td>
                        <EyeHead eye={eye} />
                      </td>
                      <td>
                        <NumBox disabled={!editable} value={rx.sph ?? null} parse={parseDioptre} format={(n) => fmtD(n)} onChange={(n) => set({ sph: n })} placeholder="±0.00" />
                      </td>
                      <td>
                        <NumBox disabled={!editable} value={rx.cyl ?? null} parse={parseDioptre} format={(n) => fmtD(n)} onChange={(n) => set({ cyl: n })} placeholder="−0.00" />
                      </td>
                      <td>
                        <NumBox disabled={!editable} className="axis" value={rx.axis ?? null} onChange={(n) => set({ axis: n })} placeholder="1-180" />
                      </td>
                      <td>
                        <NumBox disabled={!editable} value={rx.add ?? null} parse={parseDioptre} format={(n) => fmtD(n)} onChange={(n) => set({ add: n })} placeholder="+0.00" />
                      </td>
                      <td>
                        <NumBox disabled={!editable} className="axis" value={rx.prism ?? null} onChange={(n) => set({ prism: n })} />
                      </td>
                      <td>
                        <OneSelect disabled={!editable} opts={optsOf(lists, 'RF-07')} value={rx.base} onChange={(c) => set({ base: c })} />
                      </td>
                      <td>
                        <OneSelect
                          disabled={!editable}
                          opts={optsOf(lists, 'VA-02')}
                          value={va?.code}
                          onChange={(c) => {
                            const l = c ? logmarOf(labelOf(c)) : null;
                            const v: Val[] = c ? [{ field: 'VA-02', eye, code: c, num: l == null ? null : l.toFixed(2), unit: l == null ? null : 'logMAR' }] : [];
                            updateAt(i, (x) => put(x, 'VA-02', eye, v));
                          }}
                        />
                      </td>
                      <td className="muted small">
                        {se != null && <>SE {fmtD(se)}</>}
                        {rx.cyl ? <div>{rxLine(transpose(rx))}</div> : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        );
      })}
      <div className="form-grid">
        <label>
          Cycloplegic drug
          <OneSelect disabled={!editable} opts={optsOf(lists, 'RF-08')} value={first(main, 'RF-08')?.code} onChange={(c) => updateMain((x) => put(x, 'RF-08', undefined, c ? [{ field: 'RF-08', code: c }] : []))} />
        </label>
        <label>
          Use of glasses
          <OneSelect disabled={!editable} opts={optsOf(lists, 'RF-10')} value={first(main, 'RF-10')?.code} onChange={(c) => updateMain((x) => put(x, 'RF-10', undefined, c ? [{ field: 'RF-10', code: c }] : []))} />
        </label>
        <label className="span2">
          Lens recommendation
          <ChipPicker
            disabled={!editable}
            opts={optsOf(lists, 'RF-09')}
            picked={vals(main, 'RF-09').map((v) => v.code!)}
            onChange={(codes) => updateMain((x) => put(x, 'RF-09', undefined, codes.map((c) => ({ field: 'RF-09', code: c }))))}
          />
        </label>
      </div>
    </EyeCard>
  );
}
