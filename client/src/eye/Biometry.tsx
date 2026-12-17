import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { BIO_CODES, IOL_FORMULAS, LENS_STATES, biometryAlerts, biometryProblems, calculateIol, fmtD, formulaAdvice, statusAdvice, toggleEyeStatus, type BiometryInput, type EyeSectionDef } from '@avc/shared';
import { api } from '../api';
import { labelOf } from '../lists';
import type { Obs, SectionRow } from '../pages/Visit';
import { BOTH, EyeCard, EyeHead, NumBox, OneSelect, first, numOf, numStr, optsOf, put, useSectionState, type Entry, type Eye, type EyeLists } from './common';
import { kOf } from './Tests';

type Props = { visitId: string; def: EyeSectionDef; lists: EyeLists; saved: Obs[]; meta?: SectionRow; editable: boolean; onSaved: () => void; keratometry: Obs[] };
type Lens = Record<string, string | number | null> & { code: string };

const A_CONST = 'AT-08-010';
const LIB_LENS = 'SX-06-001';

const machineKind = (code: string | null | undefined) => (code === 'AT-12-001' ? 'Contact A-scan' : code === 'AT-12-002' ? 'Immersion A-scan' : code ? 'Optical biometer' : null);
const triplet = (s: unknown) => {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)\s*\/\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(s ?? ''));
  return m ? { a0: Number(m[1]), a1: Number(m[2]), a2: Number(m[3]) } : null;
};
const numCell = (s: unknown) => {
  const n = Number(String(s ?? '').trim());
  return String(s ?? '').trim() && Number.isFinite(n) ? n : null;
};

/** The biometry numbers of one eye, as typed. */
function inputOf(e: Entry | undefined, eye: Eye): Partial<BiometryInput> {
  const n = (code: string) => numOf(e?.values.find((v) => v.field === 'AT-15' && v.eye === eye && v.code === code));
  const a = e?.values.find((v) => v.field === 'AT-08' && v.eye === eye && v.code === A_CONST);
  return {
    al: n(BIO_CODES.al) ?? undefined,
    k1: n(BIO_CODES.k1) ?? undefined,
    k2: n(BIO_CODES.k2) ?? undefined,
    acd: n(BIO_CODES.acd),
    target: n(BIO_CODES.target) ?? 0,
    aConst: numOf(a) ?? undefined,
    haigis: triplet(a?.text),
  };
}

/**
 * A-scan and IOL power, per eye: biometry numbers, the lens (clinic list or IOL library) with
 * its A-constant for the biometry machine, and the built-in formulas side by side with the
 * expected refraction for each lens power. Clicking a power records it with its formula.
 */
export function BiometryCard(props: Props) {
  const { lists, editable } = props;
  const st = useSectionState(props.visitId, props.def.key, props.saved, props.onSaved);
  const e = st.entries[0];
  const update = (fn: (x: Entry) => Entry) => st.setEntries((prev) => (prev.length ? [fn(prev[0]!), ...prev.slice(1)] : [fn({ entryId: null, values: [] })]));
  const machine = first(e, 'AT-12')?.code ?? null;
  const setNum = (eye: Eye, code: string, n: number | null, unit: string) =>
    update((x) => {
      const rest = x.values.filter((v) => !(v.field === 'AT-15' && v.eye === eye && v.code === code));
      return { ...x, values: n == null ? rest : [...rest, { field: 'AT-15', eye, code, num: numStr(n), unit }] };
    });
  const setA = (eye: Eye, a: number | null, haigis: string | null) => update((x) => put(x, 'AT-08', eye, a == null ? [] : [{ field: 'AT-08', eye, code: A_CONST, num: numStr(a), text: haigis }]));

  /** A-constant for the clinic's own lens list (IOL models + A-constants sheets). */
  const clinicConstant = (sx04: string, m: string | null) => {
    const name = labelOf(sx04);
    const model = lists.iolModels.find((r) => String(r['Name in your list (SX-04)'] ?? '').toLowerCase() === name.toLowerCase());
    if (!model) return null;
    const rows = lists.aConstants.filter((r) => r['IOL code'] === model['IOL code']);
    const row = rows.find((r) => r['Machine (AT-12)'] === m) ?? rows.find((r) => r['SRK/T A']);
    return row ? { a: numCell(row['SRK/T A']), haigis: row['Haigis a0/a1/a2'] ? String(row['Haigis a0/a1/a2']) : null } : null;
  };
  const libraryConstant = (lens: Lens, m: string | null) => {
    const optical = m === 'Optical biometer' || m == null;
    const a = optical ? numCell(lens['IOLCon optimised SRK/T A']) ?? numCell(lens['Mfr SRK/T A (optical)']) ?? numCell(lens['Nominal A (box)']) : numCell(lens['Nominal A (box)']) ?? numCell(lens['Mfr SRK/T A (optical)']);
    const h = (lens['IOLCon Haigis a0/a1/a2'] || lens['Mfr Haigis a0/a1/a2']) as string | null;
    return { a, haigis: triplet(h) ? String(h) : null };
  };

  const inputs = { RE: inputOf(e, 'RE'), LE: inputOf(e, 'LE') };
  const alerts = biometryAlerts(inputs.RE.al ? inputs.RE : null, inputs.LE.al ? inputs.LE : null);
  const kSaved = props.keratometry.length ? { entryId: null, values: props.keratometry.map((o) => ({ field: o.fieldCode, eye: o.eye, code: o.valueCode, num: o.valueNum, text: o.valueText, unit: o.unit })) } : undefined;

  return (
    <EyeCard id={props.def.key} def={props.def} meta={props.meta} editable={editable} state={st}>
      <div className="row wrap">
        <label className="inline">
          Biometry machine
          <OneSelect disabled={!editable} opts={optsOf(lists, 'AT-12')} value={machine} onChange={(c) => update((x) => put(x, 'AT-12', undefined, c ? [{ field: 'AT-12', code: c }] : []))} />
        </label>
      </div>
      {alerts.length > 0 && (
        <ul className="alerts">
          {alerts.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
      <div className="two-eyes">
        {BOTH.map((eye) => {
          const inp = inputs[eye];
          const full = { ...inp } as BiometryInput;
          const problems = biometryProblems(full);
          const res = problems.length ? [] : calculateIol(full, { steps: 4 });
          const chosenFormula = first(e, 'AT-13', eye)?.code ?? null;
          const chosenPower = numOf(e?.values.find((v) => v.field === 'AT-15' && v.eye === eye && v.code === BIO_CODES.power));
          const sx04 = first(e, 'SX-04', eye)?.code ?? null;
          const lib = first(e, 'SX-06', eye)?.text ?? null;
          const statuses = (e?.values ?? []).filter((v) => v.field === 'AT-14' && v.eye === eye && v.code).map((v) => v.code!);
          const kk = kOf(kSaved, eye);
          const choose = (formulaOpt: string, power: number, refraction: number) =>
            update((x) => {
              let y = put(x, 'AT-13', eye, [{ field: 'AT-13', eye, code: formulaOpt }]);
              y = { ...y, values: y.values.filter((v) => !(v.field === 'AT-15' && v.eye === eye && (v.code === BIO_CODES.power || v.code === BIO_CODES.expected))) };
              y.values.push({ field: 'AT-15', eye, code: BIO_CODES.power, num: power.toFixed(2), unit: 'D' }, { field: 'AT-15', eye, code: BIO_CODES.expected, num: refraction.toFixed(2), unit: 'D' });
              return y;
            });
          return (
            <div key={eye} className="eye-col bio">
              <EyeHead eye={eye} />
              <div className="form-grid bio-grid">
                <div className="span2 eye-status">
                  <span className="field-label">Eye status (tick all that apply)</span>
                  <div className="chips">
                    {optsOf(lists, 'AT-14').map((o) => {
                      const ticked = statuses.includes(o.code);
                      return (
                        <label key={o.code} className={`chip ${ticked ? 'on' : ''}`} title={LENS_STATES.includes(o.code) ? 'Phakic, aphakic and pseudophakic: one of them' : 'Can go with others'}>
                          <input
                            type={LENS_STATES.includes(o.code) ? 'radio' : 'checkbox'}
                            name={`lens-${eye}`}
                            disabled={!editable}
                            checked={ticked}
                            onChange={() => {}}
                            onClick={() => update((x) => put(x, 'AT-14', eye, toggleEyeStatus(statuses, o.code).map((c) => ({ field: 'AT-14', eye, code: c }))))}
                          />
                          {o.label}
                        </label>
                      );
                    })}
                  </div>
                  {statusAdvice(statuses, machineKind(machine) as Parameters<typeof statusAdvice>[1]).map((a) => (
                    <div key={a} className="bio-alert small">
                      ⚠ {a}
                    </div>
                  ))}
                </div>
                <label>
                  Axial length mm
                  <NumBox disabled={!editable} value={inp.al ?? null} onChange={(n) => setNum(eye, BIO_CODES.al, n, 'mm')} placeholder="23.50" />
                </label>
                <label>
                  ACD mm
                  <NumBox disabled={!editable} value={inp.acd ?? null} onChange={(n) => setNum(eye, BIO_CODES.acd, n, 'mm')} placeholder="3.20" />
                </label>
                <label>
                  K1 D
                  <NumBox disabled={!editable} value={inp.k1 ?? null} onChange={(n) => setNum(eye, BIO_CODES.k1, n, 'D')} />
                </label>
                <label>
                  K2 D
                  <NumBox disabled={!editable} value={inp.k2 ?? null} onChange={(n) => setNum(eye, BIO_CODES.k2, n, 'D')} />
                </label>
                <label>
                  Target refraction D
                  <NumBox disabled={!editable} value={numOf(e?.values.find((v) => v.field === 'AT-15' && v.eye === eye && v.code === BIO_CODES.target))} onChange={(n) => setNum(eye, BIO_CODES.target, n, 'D')} placeholder="0.00" />
                </label>
                <div className="k-use">
                  {editable && kk.k1 != null && kk.k2 != null && (
                    <button
                      className="small"
                      onClick={() =>
                        update((x) => {
                          const rest = x.values.filter((v) => !(v.field === 'AT-15' && v.eye === eye && (v.code === BIO_CODES.k1 || v.code === BIO_CODES.k2)));
                          return { ...x, values: [...rest, { field: 'AT-15', eye, code: BIO_CODES.k1, num: numStr(kk.k1), unit: 'D' }, { field: 'AT-15', eye, code: BIO_CODES.k2, num: numStr(kk.k2), unit: 'D' }] };
                        })
                      }
                    >
                      Use K from keratometry ({kk.k1} / {kk.k2})
                    </button>
                  )}
                </div>
                <label className="span2">
                  Lens (clinic list)
                  <OneSelect
                    disabled={!editable}
                    opts={optsOf(lists, 'SX-04')}
                    value={sx04}
                    onChange={(c) => {
                      update((x) => put(x, 'SX-04', eye, c ? [{ field: 'SX-04', eye, code: c }] : []));
                      const k = c ? clinicConstant(c, machineKind(machine)) : null;
                      if (k?.a) setA(eye, k.a, k.haigis);
                    }}
                  />
                </label>
                <div className="span2">
                  <LensSearch
                    disabled={!editable}
                    value={lib}
                    onPick={(lens) => {
                      update((x) => put(x, 'SX-06', eye, lens ? [{ field: 'SX-06', eye, code: LIB_LENS, text: `${lens.code} ${lens['Manufacturer']} ${lens['Lens']}` }] : []));
                      if (lens) {
                        const k = libraryConstant(lens, machineKind(machine));
                        if (k.a) setA(eye, k.a, k.haigis);
                      }
                    }}
                  />
                </div>
                <label>
                  A-constant (SRK/T)
                  <NumBox disabled={!editable} value={inp.aConst ?? null} onChange={(n) => setA(eye, n, e?.values.find((v) => v.field === 'AT-08' && v.eye === eye)?.text ?? null)} placeholder="118.4" />
                </label>
                <label>
                  Haigis a0/a1/a2
                  <input
                    disabled={!editable || inp.aConst == null}
                    value={e?.values.find((v) => v.field === 'AT-08' && v.eye === eye)?.text ?? ''}
                    placeholder="from IOLCon"
                    onChange={(ev) => setA(eye, inp.aConst ?? null, ev.target.value.trim() || null)}
                  />
                </label>
              </div>
              {inp.al != null && <p className="muted small">{formulaAdvice(inp.al)}</p>}
              {problems.length > 0 ? (
                <p className="muted small">To see IOL powers: {problems.join('; ')}.</p>
              ) : (
                <table className="eye-table iol">
                  <thead>
                    <tr>
                      <th>IOL power</th>
                      {res.map((r) => (
                        <th key={r.formula} className={IOL_FORMULAS.find((f) => f.id === r.formula)!.option === chosenFormula ? 'chosen' : ''}>
                          {r.name}
                          <div className="exact">{r.exact != null ? `${r.exact.toFixed(2)} D` : r.note}</div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {res[0]!.table.map((row, k) => (
                      <tr key={row.power}>
                        <td className="pw">{fmtD(row.power)}</td>
                        {res.map((r) => {
                          const t = r.table[k];
                          const opt = IOL_FORMULAS.find((f) => f.id === r.formula)!.option;
                          const on = chosenPower === row.power && chosenFormula === opt;
                          const near = r.nearest === row.power;
                          return (
                            <td key={r.formula} className={`${on ? 'chosen' : ''} ${near ? 'nearest' : ''} ${editable && t ? 'click' : ''}`} onClick={() => editable && t && choose(opt, row.power, t.refraction)} title={editable ? 'Click to choose this power' : ''}>
                              {t ? fmtD(t.refraction) : ''}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {chosenPower != null && (
                <div className="k-summary">
                  Chosen: <b>{fmtD(chosenPower)} D</b> by {labelOf(chosenFormula)}, expected refraction{' '}
                  <b>{fmtD(numOf(e?.values.find((v) => v.field === 'AT-15' && v.eye === eye && v.code === BIO_CODES.expected)))} D</b>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <p className="muted small">Numbers in the table are the expected refraction for each lens power; bold border = nearest 0.5 D to the target. Barrett, Kane, EVO and other proprietary formulas: use their websites and compare.</p>
    </EyeCard>
  );
}

function LensSearch({ value, onPick, disabled }: { value: string | null; onPick: (l: Lens | null) => void; disabled?: boolean }) {
  const [q, setQ] = useState('');
  const res = useQuery({ queryKey: ['iol', q], enabled: q.trim().length >= 2, queryFn: () => api<{ lenses: Lens[] }>(`/api/lists/iol?q=${encodeURIComponent(q.trim())}`) });
  if (value)
    return (
      <div className="picked">
        Library lens: {value}
        {!disabled && (
          <button className="link" onClick={() => onPick(null)}>
            change
          </button>
        )}
      </div>
    );
  if (disabled) return null;
  return (
    <label className="search-pick wide">
      Or find in the IOL library (IOLCon)
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="maker or lens, e.g. SN60WF" />
      {q.trim().length >= 2 && res.data && (
        <ul className="dropdown">
          {res.data.lenses.map((l) => (
            <li key={l.code} onMouseDown={() => (onPick(l), setQ(''))}>
              <b>{String(l['Manufacturer'])}</b> {String(l['Lens'])} <span className="muted">A {String(l['Nominal A (box)'] ?? '?')} · {String(l['Optic'] ?? '')}</span>
            </li>
          ))}
          {res.data.lenses.length === 0 && <li className="muted">No lens found</li>}
        </ul>
      )}
    </label>
  );
}
