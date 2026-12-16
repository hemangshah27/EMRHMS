import { CHART, TYPED_CHARTS, VISION_ROWS, logmarFromTyped, logmarOf, type EyeSectionDef } from '@avc/shared';
import { labelOf } from '../lists';
import type { Obs, SectionRow, Val } from '../pages/Visit';
import { BOTH, EyeCard, EyeHead, NumBox, OneSelect, first, numOf, optsOf, put, useSectionState, type Entry, type EyeLists } from './common';

const NEAR_CHARTS = ['VA-05-015', 'VA-05-016', 'VA-05-017'];

/**
 * Vision: one row per test (unaided, pinhole, best corrected, near). Each row has the chart
 * used (VA-05) and RE / LE values; LogMAR is worked out and saved with every value.
 */
export function VisionCard(props: { visitId: string; def: EyeSectionDef; lists: EyeLists; saved: Obs[]; meta?: SectionRow; editable: boolean; onSaved: () => void }) {
  const { lists, editable } = props;
  const st = useSectionState(props.visitId, props.def.key, props.saved, props.onSaved);
  const charts = optsOf(lists, 'VA-05');
  const rowIdx = (field: string) => st.entries.findIndex((e) => e.values.some((v) => v.field === field));
  const mainIdx = st.entries.findIndex((e) => e.values.some((v) => v.field === 'VA-07'));

  const update = (field: string, fn: (e: Entry) => Entry) =>
    st.setEntries((prev) => {
      const i = prev.findIndex((e) => e.values.some((v) => v.field === field));
      if (i >= 0) return prev.map((e, j) => (j === i ? fn(e) : e));
      return [...prev, fn({ entryId: null, values: [] })];
    });

  /** Keep the chart value only while the row has a vision value. */
  const tidy = (e: Entry, field: string, chart: string | null): Entry => {
    const hasValue = e.values.some((v) => v.field === field);
    const noChart = put(e, 'VA-05', undefined, []);
    return hasValue && chart ? put(noChart, 'VA-05', undefined, [{ field: 'VA-05', code: chart }]) : noChart;
  };

  return (
    <EyeCard id={props.def.key} def={props.def} meta={props.meta} editable={editable} state={st}>
      <table className="eye-table vision">
        <thead>
          <tr>
            <th>Test</th>
            <th>Chart</th>
            {BOTH.map((eye) => (
              <th key={eye} colSpan={2}>
                <EyeHead eye={eye} />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {VISION_ROWS.map((row) => {
            const e = st.entries[rowIdx(row.field)];
            const near = row.field === 'VA-04';
            const chart = first(e, 'VA-05')?.code ?? (near ? CHART.nearN : CHART.snellen6m);
            const typed = TYPED_CHARTS[chart];
            let opts = optsOf(lists, row.field);
            if (row.field === 'VA-03') opts = [...optsOf(lists, 'VA-02'), ...opts.filter((o) => o.code === 'VA-03-002')];
            return (
              <tr key={row.field}>
                <td className="test-name">{row.label}</td>
                <td>
                  <OneSelect
                    className="chart"
                    disabled={!editable}
                    opts={charts.filter((c) => (near ? NEAR_CHARTS.includes(c.code) || c.code === CHART.logmar : !NEAR_CHARTS.includes(c.code)))}
                    value={chart}
                    onChange={(c) => update(row.field, (x) => tidy(x, row.field, c))}
                  />
                </td>
                {BOTH.map((eye) => {
                  const v = first(e, row.field, eye);
                  const lm = numOf(v);
                  const set = (val: Val | null) => update(row.field, (x) => tidy(put(x, row.field, eye, val ? [val] : []), row.field, chart));
                  return [
                    <td key={eye} className="va-cell">
                      {typed ? (
                        <NumBox
                          disabled={!editable}
                          placeholder={typed.label}
                          value={v?.text ? Number(v.text) : null}
                          onChange={(n) => {
                            if (n == null) return set(null);
                            if (n < typed.min || n > typed.max) return;
                            const l = logmarFromTyped(chart, n);
                            set({ field: row.field, eye, text: String(n), num: l == null ? null : l.toFixed(2), unit: 'logMAR' });
                          }}
                        />
                      ) : (
                        <OneSelect
                          className="va"
                          disabled={!editable}
                          opts={opts}
                          value={v?.code}
                          onChange={(c) => {
                            if (!c) return set(null);
                            const l = logmarOf(labelOf(c));
                            set({ field: row.field, eye, code: c, num: l == null ? null : l.toFixed(2), unit: l == null ? null : 'logMAR' });
                          }}
                        />
                      )}
                    </td>,
                    <td key={`${eye}-lm`} className="logmar">
                      {lm != null ? <span title="LogMAR">{lm.toFixed(2)}</span> : <span className="muted">–</span>}
                    </td>,
                  ];
                })}
              </tr>
            );
          })}
          <tr>
            <td className="test-name">Fixation (children)</td>
            <td />
            {BOTH.map((eye) => (
              <td key={eye} colSpan={2}>
                <OneSelect
                  disabled={!editable}
                  opts={optsOf(lists, 'VA-07')}
                  value={first(st.entries[mainIdx], 'VA-07', eye)?.code}
                  onChange={(c) => update('VA-07', (x) => put(x, 'VA-07', eye, c ? [{ field: 'VA-07', eye, code: c }] : []))}
                />
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      <p className="muted small">LogMAR is worked out from the value (Snellen by the fraction, CF 1.85, HM 2.3, N notation at 40 cm). PL and NPL have no LogMAR.</p>
    </EyeCard>
  );
}
