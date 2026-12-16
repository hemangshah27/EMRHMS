import { useMemo, useState } from 'react';
import { AS_ROWS, DRAW_TOOLS, NORMAL_OPTION, PS_ROWS, STAMP_FINDING, parseMark, type DiagramMark, type EyeSectionDef } from '@avc/shared';
import { labelOf } from '../lists';
import type { Obs, SectionRow, Val } from '../pages/Visit';
import { BOTH, ChipPicker, addFinding, EyeCard, EyeHead, OneSelect, first, optsOf, put, useSectionState, vals, type Entry, type Eye, type EyeLists } from './common';
import { Diagram, type PlacedMark, type Tool } from './Diagram';

type Props = { kind: 'AS' | 'PS'; visitId: string; def: EyeSectionDef; lists: EyeLists; saved: Obs[]; meta?: SectionRow; editable: boolean; onSaved: () => void };

/** Diagram marks of one eye, keyed by their place in the entry so they can be removed. */
export function marksOf(e: Entry | undefined, field: string, eye: Eye): PlacedMark[] {
  return (e?.values ?? []).flatMap((v, key) => {
    if (v.field !== field || v.eye !== eye) return [];
    const mark = parseMark(v.text);
    return mark && v.code ? [{ code: v.code, mark, key }] : [];
  });
}

/**
 * Anterior or posterior segment: RE | structure | LE rows with "All normal" and "Same for LE",
 * and a diagram per eye. Stamps on the diagram are saved as coded marks (AS-13 / PS-07) and
 * also tick the matching finding in the form for that eye.
 */
export function SegmentCard(props: Props) {
  const { kind, lists, editable } = props;
  const st = useSectionState(props.visitId, props.def.key, props.saved, props.onSaved);
  const [tab, setTab] = useState<'form' | 'diagram'>('form');
  const [tool, setTool] = useState<Tool | null>(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const rows = kind === 'AS' ? AS_ROWS : PS_ROWS;
  const stampField = kind === 'AS' ? 'AS-13' : 'PS-07';
  const e = st.entries[0];
  const update = (fn: (x: Entry) => Entry) => st.setEntries((prev) => (prev.length ? [fn(prev[0]!), ...prev.slice(1)] : [fn({ entryId: null, values: [] })]));
  const picked = (field: string, eye: Eye) => vals(e, field, eye).map((v) => v.code!).filter(Boolean);
  const setPicked = (field: string, eye: Eye, codes: string[]) => update((x) => put(x, field, eye, codes.map((c) => ({ field, eye, code: c }))));

  const allNormal = (eye: Eye) =>
    update((x) => {
      let y = x;
      for (const r of rows) {
        const n = NORMAL_OPTION[r.field];
        if (n && !vals(y, r.field, eye).length && optsOf(lists, r.field).some((o) => o.code === n)) y = put(y, r.field, eye, [{ field: r.field, eye, code: n }]);
      }
      return y;
    });
  const copyRow = (x: Entry, field: string) => put(x, field, 'LE', vals(x, field, 'RE').map((v) => ({ ...v, eye: 'LE' })));
  const sameForLE = () => update((x) => rows.reduce((y, r) => copyRow(y, r.field), x));

  const stamps = optsOf(lists, stampField);
  const drawTools = stamps.filter((s) => DRAW_TOOLS[s.code]);
  const findingStamps = stamps.filter((s) => !DRAW_TOOLS[s.code]);
  const addMark = (eye: Eye) => (code: string, mark: DiagramMark) => {
    update((x) => {
      let y: Entry = { ...x, values: [...x.values, { field: stampField, eye, code, text: JSON.stringify(mark) } as Val] };
      const finding = STAMP_FINDING[code];
      if (finding) {
        const field = finding.slice(0, finding.lastIndexOf('-'));
        if (!vals(y, field, eye).some((v) => v.code === finding)) {
          const cur = vals(y, field, eye);
          const codes = addFinding(cur.flatMap((v) => (v.code ? [v.code] : [])), finding, NORMAL_OPTION[field]);
          y = put(y, field, eye, [...cur.filter((v) => !v.code), ...codes.map((c) => ({ field, eye, code: c }))]);
          setNote(`Also ticked in the form: ${labelOf(finding)} (${eye})`);
        }
      }
      return y;
    });
  };
  const removeMark = (key: number) => update((x) => ({ ...x, values: x.values.filter((_, i) => i !== key) }));
  const undo = (eye: Eye) => {
    const m = marksOf(e, stampField, eye);
    if (m.length) removeMark(m[m.length - 1]!.key);
  };
  const markCount = useMemo(() => BOTH.map((eye) => marksOf(e, stampField, eye).length), [e, stampField]);

  const tools = (
    <div className="tabs">
      <button className={tab === 'form' ? 'on' : ''} onClick={() => setTab('form')}>
        Form
      </button>
      <button className={tab === 'diagram' ? 'on' : ''} onClick={() => setTab('diagram')}>
        Diagram {markCount[0]! + markCount[1]! > 0 ? `(${markCount[0]! + markCount[1]!})` : ''}
      </button>
    </div>
  );

  return (
    <EyeCard id={props.def.key} def={props.def} meta={props.meta} editable={editable} state={st} tools={tools}>
      <div className="row wrap">
        {kind === 'AS' ? (
          <label className="inline">
            Instrument
            <OneSelect disabled={!editable} opts={optsOf(lists, 'AS-01')} value={first(e, 'AS-01')?.code} onChange={(c) => update((x) => put(x, 'AS-01', undefined, c ? [{ field: 'AS-01', code: c }] : []))} />
          </label>
        ) : (
          <>
            <label className="inline">
              Instrument
              <OneSelect disabled={!editable} opts={optsOf(lists, 'PS-02')} value={first(e, 'PS-02')?.code} onChange={(c) => update((x) => put(x, 'PS-02', undefined, c ? [{ field: 'PS-02', code: c }] : []))} />
            </label>
            <label className="inline grow">
              Dilated with
              <ChipPicker
                disabled={!editable}
                opts={optsOf(lists, 'PS-01')}
                picked={vals(e, 'PS-01').map((v) => v.code!)}
                onChange={(codes) => update((x) => put(x, 'PS-01', undefined, codes.map((c) => ({ field: 'PS-01', code: c }))))}
              />
            </label>
          </>
        )}
      </div>

      {tab === 'form' && (
        <table className="eye-table segment">
          <thead>
            <tr>
              <th className="eye-side">
                <EyeHead eye="RE" />
                {editable && (
                  <button className="small" onClick={() => allNormal('RE')} title="Tick the normal finding in every empty row for the right eye">
                    All normal
                  </button>
                )}
              </th>
              <th className="structure">
                {editable && (
                  <button className="small" onClick={sameForLE} title="Copy every right eye finding to the left eye">
                    Same for LE →
                  </button>
                )}
              </th>
              <th className="eye-side">
                <EyeHead eye="LE" />
                {editable && (
                  <button className="small" onClick={() => allNormal('LE')} title="Tick the normal finding in every empty row for the left eye">
                    All normal
                  </button>
                )}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const opts = optsOf(lists, r.field);
              if (!opts.length) return null;
              const one = 'one' in r && r.one;
              return (
                <tr key={r.field}>
                  {BOTH.map((eye) => {
                    const cell = one ? (
                      <OneSelect disabled={!editable} opts={opts} value={picked(r.field, eye)[0]} onChange={(c) => setPicked(r.field, eye, c ? [c] : [])} />
                    ) : (
                      <ChipPicker disabled={!editable} opts={opts} picked={picked(r.field, eye)} onChange={(c) => setPicked(r.field, eye, c)} normal={NORMAL_OPTION[r.field]} />
                    );
                    return eye === 'RE' ? (
                      <td key={eye} className="eye-side">
                        {cell}
                      </td>
                    ) : (
                      [
                        <td key="s" className="structure">
                          <div>{r.label}</div>
                          {editable && picked(r.field, 'RE').length > 0 && (
                            <button className="link small" onClick={() => update((x) => copyRow(x, r.field))} title="Copy this row from RE to LE">
                              same →
                            </button>
                          )}
                        </td>,
                        <td key={eye} className="eye-side">
                          {cell}
                        </td>,
                      ]
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {tab === 'diagram' && (
        <div>
          {editable && (
            <div className="palette">
              <span className="muted small">Stamps</span>
              {findingStamps.map((s) => (
                <button key={s.code} className={tool?.kind === 'stamp' && tool.code === s.code ? 'on' : ''} onClick={() => setTool({ kind: 'stamp', code: s.code })}>
                  {s.label}
                </button>
              ))}
              <span className="sep" />
              <span className="muted small">Draw</span>
              {drawTools.map((s) => {
                const k = DRAW_TOOLS[s.code]!;
                return (
                  <button key={s.code} className={tool?.kind === k ? 'on' : ''} onClick={() => setTool({ kind: k, code: s.code })}>
                    {s.label}
                  </button>
                );
              })}
              {tool?.kind === 'text' && <input value={text} onChange={(ev) => setText(ev.target.value)} placeholder="text, then click on the drawing" />}
              <button className={tool?.kind === 'erase' ? 'on danger-outline' : 'danger-outline'} onClick={() => setTool({ kind: 'erase' })}>
                Remove a mark
              </button>
            </div>
          )}
          {note && <div className="banner small">{note}</div>}
          <div className="two-eyes">
            {BOTH.map((eye) => (
              <div key={eye} className="eye-col">
                <div className="row between">
                  <EyeHead eye={eye} />
                  {editable && (
                    <button className="small" onClick={() => undo(eye)} disabled={!markCount[eye === 'RE' ? 0 : 1]}>
                      Undo last mark
                    </button>
                  )}
                </div>
                <Diagram kind={kind} eye={eye} marks={marksOf(e, stampField, eye)} tool={tool} text={text} editable={editable} onAdd={addMark(eye)} onRemove={removeMark} />
                <div className="legend small">
                  {[...new Set(marksOf(e, stampField, eye).map((m) => m.code))].filter((c) => !DRAW_TOOLS[c]).map((c) => (
                    <span key={c} className="chip">
                      {labelOf(c)}
                    </span>
                  ))}
                </div>
              </div>
            ))}
          </div>
          {kind === 'PS' && <p className="muted small">Drawn as seen in a fundus photograph (not inverted): disc on the nasal side.</p>}
        </div>
      )}
    </EyeCard>
  );
}
