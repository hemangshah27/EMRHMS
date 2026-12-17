import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  DURATION_UNITS,
  MEDICINE_FORMS,
  OFTEN_WHEEL,
  durationShort,
  formOf,
  isDuration,
  isOften,
  parseDuration,
  parseOften,
  rxChecks,
  defaultPack,
  rxQty,
  rxSentence,
  rupees,
  taperDays,
  type MedicineContent,
  type PackInfo,
  type PackKind,
  type MedicineForm,
  type RxCheckLine,
  type RxProblem,
} from '@avc/shared';
import { api, errorText } from '../api';
import { labelOf, seedLabels, useCoreLists, useRules, type Opt } from '../lists';
import { AddSelect } from './AddSelect';
import { ClinicalContext } from './GradePick';

/**
 * The medicine line (user request 17 Dec 2026, RUL-095): one pick fills the line from the medicine's standard;
 * the boxes follow the form (eye box for eye medicines, food timing for medicines by mouth); How often and For
 * read short forms (111, 1-0-1, 2hr, 6x, bd, 6>1/7d; 5d, 2w, c, tnv); the line shows what it means in words;
 * checks run across the prescription (RUL-098 .. RUL-102). Reading the line is in @avc/shared medicines.ts.
 */

type Val = { field: string; eye?: string | null; code?: string | null; num?: string | null; text?: string | null; unit?: string | null };
type Row = { e: { values: Val[]; entryId?: string | null }; i: number };

export type MedicineCard = {
  code: string;
  label: string;
  form: string | null;
  formGuessed: boolean;
  contents: string[];
  contentsText: string | null;
  known: boolean;
  standard: { dose: string | null; often: string | null; durNum: string | null; durCode: string | null; eye: string | null; notes: string[]; by: string | null; at: string; specialty: string } | null;
  /** what one pack holds and costs (RUL-105); null until the clinic saves it */
  pack: Partial<PackInfo> | null;
};

/** A medicine bill of this visit and the lines it gave (RUL-105). */
type MedBill = {
  bill: { id: string; billNo: string; status: string; totalPaise: number; paidPaise: number };
  lines: { entryId: string | null; medCode: string; qty: number; unit: string; amountPaise: number; status: string }[];
};
/** What the desk changed on a line before billing: not given here, quantity or amount typed. */
type DeskEdit = { off?: boolean; qty?: number | null; amount?: number | null };
type Setup = { specialty: string; contents: MedicineContent[]; forms: MedicineForm[] };

export function useMedicineSetup() {
  return useQuery({ queryKey: ['med-setup'], queryFn: () => api<Setup>('/api/medicines/setup'), staleTime: 5 * 60_000 });
}

/** Form, contents and standard of the medicines on screen. */
export function useMedicineCards(codes: (string | null | undefined)[]) {
  const list = [...new Set(codes.filter((c): c is string => !!c && /^RX-01-/.test(c)))].sort();
  return useQuery({
    queryKey: ['med-info', list.join(',')],
    enabled: list.length > 0,
    staleTime: 60_000,
    queryFn: () => api<{ medicines: MedicineCard[] }>(`/api/medicines/info?codes=${encodeURIComponent(list.join(','))}`),
  });
}

const FOOD = [
  { key: 'after', code: 'RX-07-007', label: 'after food' },
  { key: 'before', code: 'RX-07-016', label: 'before food' },
  { key: 'empty', code: 'RX-07-051', label: 'empty stomach' },
];
const FOOD_CODES = new Set(FOOD.map((f) => f.code));
const EYES = ['RE', 'LE', 'BE'];
const SHORTCUTS = 'Type a brand or a content (moxi, timolol) · How often: 111, 1-0-1, 2hr, 6x, bd, hs, sos, 6>1/7d · For: 5d, 2w, 1m, c, tnv · Eye: R / L / B · point + wheel to change · ↑ ↓ line · Ctrl+Del remove line';

const first = (vals: Val[], f: string) => vals.find((v) => v.field === f) ?? null;
const fmtDose = (n: number) => (n === 0.5 ? '½' : String(n).replace(/\.5$/, '½'));
const readDose = (s: string) => {
  const t = s.trim().replace('½', '.5').replace(/^\./, '0.');
  const n = Number(t);
  return t && Number.isFinite(n) && n > 0 ? n : null;
};

/** What the screen and the checks need from one line. */
function readLine(values: Val[], card: MedicineCard | undefined) {
  const med = first(values, 'RX-01');
  const formCode = first(values, 'RX-03')?.code ?? card?.form ?? null;
  const doseV = first(values, 'RX-02');
  const oftenV = first(values, 'RX-09');
  const durV = first(values, 'RX-05');
  return {
    med,
    name: med ? (med.code ? (card?.label ?? labelOf(med.code)) : (med.text ?? '')) : '',
    eye: med?.eye ?? null,
    form: formOf(formCode),
    formCode,
    dose: doseV?.num != null ? readDose(doseV.num) : null,
    legacyDose: doseV?.code ? labelOf(doseV.code) : null,
    often: oftenV?.text ?? null,
    legacyOften: oftenV?.code ? labelOf(oftenV.code) : null,
    dur: durV ? { num: durV.num ?? null, code: durV.code ?? null } : null,
    notes: values.filter((v) => v.field === 'RX-07' && v.code).map((v) => v.code!),
  };
}

/** Values of a line from a medicine's card: its form, and its standard when RUL-096 is on. */
function lineFromCard(card: MedicineCard, useStandard: boolean): Val[] {
  const f = formOf(card.form);
  const s = useStandard ? card.standard : null;
  const vals: Val[] = [{ field: 'RX-01', code: card.code, eye: f?.eye ? (s?.eye ?? null) : null }];
  if (card.form) vals.push({ field: 'RX-03', code: card.form });
  const dose = s?.dose ?? (f?.unit ? String(f.dose) : null);
  if (dose && f?.unit) vals.push({ field: 'RX-02', num: dose, unit: f.unit[0] });
  if (s?.often) vals.push({ field: 'RX-09', text: s.often });
  if (s?.durCode) vals.push({ field: 'RX-05', num: s.durNum, code: s.durCode });
  for (const n of s?.notes ?? []) vals.push({ field: 'RX-07', code: n });
  return vals;
}

export function MedicineEditor(props: {
  title: string;
  rows: Row[];
  notes: Opt[];
  editable: boolean;
  onChange: (i: number, v: Val[]) => void;
  onAdd: (v: Val[]) => void;
  onRemove: (i: number) => void;
  /** the ready bunch, given the function that adds a medicine by its code */
  bunch?: (add: (values: Val[]) => void, remove: (i: number) => void) => ReactNode;
  /** SectionEditor asks this before saving */
  guard: { current: null | (() => RxProblem[]) };
  /** for the quantity, price and medicine bill (RUL-105) */
  visitId?: string;
  /** unsaved changes: the medicine bill waits for the save */
  dirty?: boolean;
}) {
  const { rows, editable } = props;
  const rules = useRules();
  const qc = useQueryClient();
  const { allergies } = useContext(ClinicalContext);
  const setup = useMedicineSetup();
  const cardsQ = useMedicineCards(rows.flatMap((r) => r.e.values.filter((v) => v.field === 'RX-01').map((v) => v.code)));
  const [extraCards, setExtraCards] = useState<Record<string, MedicineCard>>({});
  const cards = useMemo(() => {
    const m: Record<string, MedicineCard> = { ...extraCards };
    for (const c of cardsQ.data?.medicines ?? []) m[c.code] = c;
    return m;
  }, [cardsQ.data, extraCards]);
  const contents = useMemo(() => new Map((setup.data?.contents ?? []).map((c) => [c.code, c])), [setup.data]);
  const remember = (c: MedicineCard) => {
    seedLabels([{ code: c.code, label: c.label }]);
    setExtraCards((x) => ({ ...x, [c.code]: c }));
  };
  const useStd = rules.on('RUL-096', true);
  const askFirst = rules.on('RUL-097', true);
  const [asking, setAsking] = useState<{ row: number | 'new'; card: MedicineCard | null; name: string } | null>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const pendingFocus = useRef<{ row: number; box: string } | null>(null);
  const lastDown = useRef(0);

  const lines: { values: Val[]; i: number | null; entryId: string | null }[] = [
    ...rows.map((r) => ({ values: r.e.values, i: r.i as number | null, entryId: r.e.entryId ?? null })),
    ...(editable ? [{ values: [] as Val[], i: null, entryId: null }] : []),
  ];
  const read = lines.map((l) => readLine(l.values, cards[first(l.values, 'RX-01')?.code ?? '']));

  // checks across the prescription (the empty new line is left out)
  const checkLines: RxCheckLine[] = read
    .filter((_, n) => lines[n]!.i != null)
    .map((r, n) => {
      const card = cards[r.med?.code ?? ''];
      return { name: r.name || `Line ${n + 1}`, form: r.formCode, eye: r.eye, often: r.often, duration: r.dur, contents: card?.contents ?? [], contentsText: card?.contentsText ?? null };
    });
  const problems = rxChecks(checkLines, { contents, allergies, on: (code) => rules.on(code, true) });
  props.guard.current = () => problems;

  // medicines given at the desk (RUL-105): quantity and price per line, Given here tick, Rx cost, medicine bill
  const desk = rules.on('RUL-105', true) && !!props.visitId;
  const billsQ = useQuery({
    queryKey: ['med-bills', props.visitId],
    enabled: desk,
    queryFn: () => api<{ bills: MedBill[] }>(`/api/visits/${props.visitId}/medicine-bills`),
  });
  const billedLine = useMemo(() => {
    const m = new Map<string, { line: MedBill['lines'][number]; bill: MedBill['bill'] }>();
    for (const b of billsQ.data?.bills ?? []) for (const l of b.lines) if (l.entryId) m.set(l.entryId, { line: l, bill: b.bill });
    return m;
  }, [billsQ.data]);
  const [deskEdits, setDeskEdits] = useState<Record<string, DeskEdit>>({});
  const [packOpen, setPackOpen] = useState<string | null>(null);
  const deskKey = (l: { i: number | null; entryId: string | null }) => l.entryId ?? `i${l.i}`;
  const deskLines = lines.map((l, n) => {
    const r = read[n]!;
    const code = r.med?.code ?? null;
    if (!desk || !code || l.i == null) return null;
    const k = deskKey(l);
    const ed = deskEdits[k] ?? {};
    const q = rxQty({ form: r.formCode, dose: r.dose, often: r.often, eye: r.eye, duration: r.dur }, cards[code]?.pack ?? null, ed.qty ?? null);
    const amount = ed.amount != null ? ed.amount : q.amountPaise != null ? q.amountPaise / 100 : null;
    const billed = l.entryId ? (billedLine.get(l.entryId) ?? null) : null;
    return { key: k, code, q, amount, given: !ed.off, billed, entryId: l.entryId, name: r.name };
  });
  const toBill = deskLines.filter((d): d is NonNullable<typeof d> => !!d && d.given && !d.billed);
  const rxCost = deskLines.reduce((n, d) => n + (d && d.given ? (d.billed ? d.billed.line.amountPaise / 100 : (d.amount ?? 0)) : 0), 0);
  const editDesk = (k: string, e: DeskEdit) => setDeskEdits((x) => ({ ...x, [k]: { ...x[k], ...e } }));

  useEffect(() => {
    const want = pendingFocus.current;
    if (!want || !tableRef.current) return;
    pendingFocus.current = null;
    const el = tableRef.current.querySelector<HTMLElement>(`tr[data-row="${want.row}"] [data-box="${want.box}"]`) ?? tableRef.current.querySelector<HTMLElement>(`tr[data-row="${want.row + 1}"] [data-box="med"]`);
    el?.focus();
  });

  const write = (pos: number, values: Val[]) => {
    const line = lines[pos]!;
    if (line.i == null) {
      if (values.length) props.onAdd(values);
    } else props.onChange(line.i, values);
  };
  /** Next box that still needs a value, else the next line. */
  const focusNext = (pos: number, values: Val[], after?: string) => {
    const r = readLine(values, cards[first(values, 'RX-01')?.code ?? '']);
    const order = ['eye', 'dose', 'often', 'dur'];
    const start = after ? order.indexOf(after) + 1 : 0;
    for (const box of order.slice(start)) {
      if (box === 'eye' && r.form?.eye && !r.eye) return (pendingFocus.current = { row: pos, box });
      if (box === 'often' && !r.often && !r.legacyOften) return (pendingFocus.current = { row: pos, box });
      if (box === 'dur' && !r.dur && !(r.often && taperDays(r.often))) return (pendingFocus.current = { row: pos, box });
    }
    pendingFocus.current = { row: pos + 1, box: 'med' };
  };

  const pickCard = (pos: number, picked: MedicineCard) => {
    // a card saved on this screen is fresher than a search result kept from before
    const card = extraCards[picked.code] ?? picked;
    remember(card);
    const values = lineFromCard(card, useStd);
    // keep what was already typed on this line apart from the medicine and its standard values
    write(pos, values);
    if (askFirst && (!card.known || !card.standard)) setAsking({ row: pos, card, name: card.label });
    else focusNext(pos, values);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.defaultPrevented) return;
    const el = e.target as HTMLElement;
    const box = el.getAttribute('data-box');
    if (!box) return;
    const pos = Number(el.closest('tr')?.getAttribute('data-row'));
    const go = (row: number) => {
      const to = tableRef.current?.querySelector<HTMLElement>(`tr[data-row="${row}"] [data-box="${box}"]`) ?? tableRef.current?.querySelector<HTMLElement>(`tr[data-row="${row}"] [data-box="med"]`);
      if (to) {
        e.preventDefault();
        to.focus();
      }
    };
    if (e.key === 'ArrowDown' && box !== 'med') {
      const now = Date.now();
      if (now - lastDown.current < 450 && editable) {
        lastDown.current = 0;
        return go(lines.length - 1);
      }
      lastDown.current = now;
      return go(pos + 1);
    }
    if (e.key === 'ArrowUp' && box !== 'med') return go(pos - 1);
    if (e.key === 'Delete' && e.ctrlKey && editable) {
      const line = lines[pos];
      if (line?.i != null) {
        e.preventDefault();
        pendingFocus.current = { row: pos, box: 'med' };
        props.onRemove(line.i);
      }
    }
  };

  const stops = problems.filter((p) => p.level === 'stop');
  return (
    <div className="repeat meds">
      <div className="field-label">{props.title}</div>
      {editable && props.bunch?.(
        (values) => {
          const code = first(values, 'RX-01')?.code;
          const card = code ? cards[code] : undefined;
          const pos = lines.length - 1;
          if (card) return pickCard(pos, card);
          if (!code) return props.onAdd(values);
          void api<{ medicines: MedicineCard[] }>(`/api/medicines/info?codes=${code}`).then((r) => (r.medicines[0] ? pickCard(pos, r.medicines[0]) : props.onAdd(values)));
        },
        props.onRemove,
      )}
      {editable && <div className="shortcuts">{SHORTCUTS}</div>}
      <table className="data small repeat-table med-table" ref={tableRef} onKeyDown={onKeyDown}>
        <thead>
          <tr>
            <th>Medicine</th>
            <th>Eye</th>
            <th>Dose</th>
            <th>How often</th>
            <th>For</th>
            <th>Food / note</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {lines.map((line, pos) => {
            const r = read[pos]!;
            const card = cards[r.med?.code ?? ''];
            // while the first-use box is open on a line, its own questions come first
            const lineProblems = line.i == null || asking?.row === pos ? [] : problems.filter((p) => p.line === pos);
            const set = (field: string, vals: Val[]) => write(pos, [...line.values.filter((v) => v.field !== field), ...vals]);
            const sentence = r.med ? rxSentence({ form: r.formCode, dose: r.dose, often: r.often, eye: r.eye, duration: r.dur }) : '';
            const contentsTxt = card ? [...card.contents.map((c) => contents.get(c)?.name ?? c), ...(card.contentsText ? [card.contentsText] : [])].join(' + ') : '';
            const std = card?.standard;
            const differs = !!std && !!r.med && (String(std.often ?? '') !== String(r.often ?? '') || String(std.dose ?? '') !== String(r.dose ?? '') || durationShort({ num: std.durNum, code: std.durCode }) !== durationShort(r.dur));
            return [
              <tr key={`${line.i ?? 'new'}-a`} data-row={pos} className={`${line.i == null ? 'new-line' : ''} med-line`}>
                <td>
                  <MedicinePick
                    value={r.med ? { code: r.med.code ?? null, text: r.med.text ?? null, label: r.name } : null}
                    form={r.form}
                    editable={editable}
                    onPick={(c) => pickCard(pos, c)}
                    onTyped={(name) => (askFirst ? setAsking({ row: pos, card: null, name }) : (write(pos, [{ field: 'RX-01', text: name }]), focusNext(pos, [{ field: 'RX-01', text: name }])))}
                    onClear={() => write(pos, [])}
                  />
                </td>
                <td>{r.med && r.form?.eye ? <EyeBox value={r.eye} editable={editable} need={rules.on('RUL-099', true)} onChange={(eye) => {
                  const vals = line.values.map((v) => (v.field === 'RX-01' ? { ...v, eye } : v));
                  write(pos, vals);
                  if (eye) focusNext(pos, vals, 'eye');
                }} /> : <span className="muted small">{r.form && r.med ? r.form.site === 'mouth' ? 'by mouth' : r.form.site : ''}</span>}</td>
                <td>
                  {r.med && (r.form?.unit || !r.form) ? (
                    <DoseBox
                      value={r.dose}
                      legacy={r.legacyDose}
                      form={r.form}
                      editable={editable}
                      onChange={(n) => set('RX-02', n == null ? [] : [{ field: 'RX-02', num: String(n), unit: r.form?.unit?.[0] ?? null }])}
                    />
                  ) : r.med ? (
                    <span className="muted small">apply</span>
                  ) : null}
                </td>
                <td>
                  {r.med && (
                    <ShortBox
                      box="often"
                      value={r.often ?? r.legacyOften ?? ''}
                      editable={editable}
                      placeholder="111, 2hr, bd"
                      wheel={r.form?.ready ?? OFTEN_WHEEL}
                      choices={(r.form?.ready ?? OFTEN_WHEEL).map((v) => ({ value: v, label: rxSentence({ form: r.formCode, often: v }) }))}
                      parse={(s) => {
                        const o = parseOften(s);
                        return o == null ? { ok: '' } : 'error' in o ? { error: o.error } : { ok: o.short };
                      }}
                      onCommit={(s, fromEnter) => {
                        const o = parseOften(s);
                        let vals = [...line.values.filter((v) => v.field !== 'RX-09'), ...(s ? [{ field: 'RX-09', text: isOften(o) ? o.short : s }] : [])];
                        // 111 / 2-2-2: the short form gives the dose too
                        if (isOften(o) && o.dose != null && r.form?.unit) vals = [...vals.filter((v) => v.field !== 'RX-02'), { field: 'RX-02', num: String(o.dose), unit: r.form.unit[0] }];
                        // a taper sets For to its whole length
                        const days = taperDays(s);
                        if (days) vals = [...vals.filter((v) => v.field !== 'RX-05'), { field: 'RX-05', num: String(days), code: DURATION_UNITS.day }];
                        write(pos, vals);
                        if (fromEnter && isOften(o)) focusNext(pos, vals, 'often');
                      }}
                    />
                  )}
                </td>
                <td>
                  {r.med && (
                    <ShortBox
                      box="dur"
                      value={durationShort(r.dur)}
                      editable={editable}
                      placeholder="5d, 2w, c"
                      numberWheel
                      parse={(s) => {
                        const d = parseDuration(s, r.dur?.code && r.dur.code !== DURATION_UNITS.continue && r.dur.code !== DURATION_UNITS.nextVisit ? r.dur.code : DURATION_UNITS.day);
                        return d == null ? { ok: '' } : 'error' in d ? { error: d.error } : { ok: durationShort(d) };
                      }}
                      onCommit={(s, fromEnter) => {
                        const d = parseDuration(s, r.dur?.code && /RX-05-00[123]/.test(r.dur.code) ? r.dur.code : DURATION_UNITS.day);
                        set('RX-05', isDuration(d) ? [{ field: 'RX-05', num: d.num, code: d.code }] : []);
                        if (fromEnter && isDuration(d)) pendingFocus.current = r.form?.food ? { row: pos, box: 'food' } : { row: pos + 1, box: 'med' };
                      }}
                    />
                  )}
                </td>
                <td>
                  {r.med && (
                    <span className="row tight" style={{ margin: 0, flexWrap: 'wrap' }}>
                      {r.form?.food && <FoodBox value={r.notes.find((n) => FOOD_CODES.has(n)) ?? null} editable={editable} onChange={(code, fromEnter) => {
                        set('RX-07', [...r.notes.filter((n) => !FOOD_CODES.has(n)).map((n) => ({ field: 'RX-07', code: n })), ...(code ? [{ field: 'RX-07', code }] : [])]);
                        if (fromEnter) pendingFocus.current = { row: pos + 1, box: 'med' };
                      }} />}
                      {r.notes
                        .filter((n) => !FOOD_CODES.has(n))
                        .map((n) => (
                          <span key={n} className="chip on small">
                            {labelOf(n).toLowerCase()}
                            {editable && (
                              <button className="link" tabIndex={-1} onClick={() => set('RX-07', r.notes.filter((x) => x !== n).map((x) => ({ field: 'RX-07', code: x })))}>
                                ✕
                              </button>
                            )}
                          </span>
                        ))}
                      {editable && (
                        <AddSelect
                          className="med-note"
                          placeholder="+ note"
                          options={props.notes.filter((o) => !r.notes.includes(o.code) && !FOOD_CODES.has(o.code)).map((o) => ({ value: o.code, label: o.label }))}
                          onAdd={(c) => set('RX-07', [...r.notes.map((x) => ({ field: 'RX-07', code: x })), { field: 'RX-07', code: c }])}
                        />
                      )}
                    </span>
                  )}
                </td>
                <td className="nowrap">
                  {editable && r.med?.code && card && (differs || !std) && (
                    <button
                      className="link small"
                      tabIndex={-1}
                      title={`Keep these values as the standard for ${card.label}${setup.data?.specialty ? ` (${setup.data.specialty})` : ''}: picking it next time fills them`}
                      onClick={async () => {
                        try {
                          const res = await api<{ medicine: MedicineCard }>(`/api/medicines/${encodeURIComponent(card.code)}`, {
                            method: 'PUT',
                            body: {
                              form: r.formCode ?? card.form,
                              contents: card.contents,
                              contentsText: card.contentsText,
                              standard: { dose: r.dose != null ? String(r.dose) : null, often: r.often, durNum: r.dur?.num ?? null, durCode: r.dur?.code ?? null, eye: null, notes: r.notes },
                            },
                          });
                          remember(res.medicine);
                          void qc.invalidateQueries({ queryKey: ['med-info'] });
                          void qc.invalidateQueries({ queryKey: ['med-search'] });
                        } catch (err) {
                          alertLine(errorText(err));
                        }
                      }}
                    >
                      ★
                    </button>
                  )}
                  {editable && line.i != null && (
                    <button className="link" tabIndex={-1} onClick={() => props.onRemove(line.i!)} title="Remove this line (Ctrl+Del)">
                      ✕
                    </button>
                  )}
                </td>
              </tr>,
              r.med || asking?.row === pos ? (
                <tr key={`${line.i ?? 'new'}-b`} className="med-says">
                  <td colSpan={7}>
                    {desk && r.med && line.i != null && <DeskCells d={deskLines[pos] ?? null} typed={!r.med.code} onEdit={(e) => editDesk(deskKey(line), e)} />}
                    {r.med && (
                      <span className="small">
                        {contentsTxt && <span className="muted">{contentsTxt} · </span>}
                        {r.form && <span className="muted">{r.form.name}{card?.formGuessed && !first(line.values, 'RX-03') ? ' (guessed)' : ''} · </span>}
                        <b>{sentence || (r.legacyOften ? [r.legacyDose, r.legacyOften].filter(Boolean).join(', ') : '')}</b>
                        {std && !differs && <span className="muted"> · standard</span>}
                        {desk && deskLines[pos] && (
                          <>
                            <span className="muted"> · {packText(card?.pack ?? null, r.formCode)} </span>
                            <button className="link small" tabIndex={-1} onClick={() => setPackOpen(packOpen === deskLines[pos]!.key ? null : deskLines[pos]!.key)}>
                              pack &amp; price
                            </button>
                          </>
                        )}
                      </span>
                    )}
                    {desk && card && deskLines[pos] && packOpen === deskLines[pos]!.key && (
                      <PackBox
                        card={card}
                        formCode={r.formCode}
                        onClose={() => setPackOpen(null)}
                        onSaved={(c) => {
                          remember(c);
                          setPackOpen(null);
                          editDesk(deskLines[pos]!.key, { qty: null, amount: null });
                          void qc.invalidateQueries({ queryKey: ['med-info'] });
                        }}
                      />
                    )}
                    {lineProblems.map((p, k) => (
                      <div key={k} className={p.level === 'stop' ? 'error small' : 'warn small'}>
                        {p.level === 'stop' ? '✋ ' : '⚠ '}
                        {p.text}
                      </div>
                    ))}
                    {asking?.row === pos && editable && (
                      <FirstUse
                        name={asking.name}
                        card={asking.card}
                        setup={setup.data}
                        onCancel={() => {
                          // use once without saving a standard (a typed name stays as typed)
                          if (!asking.card) write(pos, [{ field: 'RX-01', text: asking.name }]);
                          setAsking(null);
                          pendingFocus.current = { row: pos, box: 'often' };
                        }}
                        onSaved={(c) => {
                          setAsking(null);
                          remember(c);
                          void qc.invalidateQueries({ queryKey: ['med-info'] });
                          void qc.invalidateQueries({ queryKey: ['med-search'] });
                          const values = lineFromCard(c, true);
                          write(pos, values);
                          focusNext(pos, values);
                        }}
                      />
                    )}
                  </td>
                </tr>
              ) : null,
            ];
          })}
        </tbody>
      </table>
      {stops.length > 0 && editable && <div className="error small">Fix the lines marked ✋ before saving.</div>}
      {desk && deskLines.some(Boolean) && (
        <MedicineBillBar
          visitId={props.visitId!}
          cost={rxCost}
          toBill={toBill}
          bills={billsQ.data?.bills ?? []}
          dirty={!!props.dirty}
          onDone={() => {
            setDeskEdits((x) => Object.fromEntries(Object.entries(x).filter(([, e]) => e.off).map(([k]) => [k, { off: true }])));
            void qc.invalidateQueries({ queryKey: ['med-bills', props.visitId] });
          }}
        />
      )}
    </div>
  );
}

type DeskLine = { key: string; code: string; q: ReturnType<typeof rxQty>; amount: number | null; given: boolean; billed: { line: MedBill['lines'][number]; bill: MedBill['bill'] } | null; entryId: string | null; name: string };

const PACK_KIND_LABEL: Record<PackKind, string> = { piece: 'pieces (strip / box)', ml: 'liquid (ml)', gram: 'powder (g)', whole: 'whole pack (drops, tube)' };
const PAID = 'BL-04-003';

/** "strip of 10 · ₹20 · loose ₹2 each", or what is still to set. */
function packText(pack: Partial<PackInfo> | null, formCode: string | null) {
  const q = rxQty({ form: formCode, dose: 1, often: 'od', duration: { num: '1', code: DURATION_UNITS.day } }, pack);
  if (!pack || pack.pricePaise == null) return 'price not set';
  const name = pack.packName || q.unit;
  const size = pack.size ? ` of ${pack.size}${pack.kind === 'ml' ? ' ml' : pack.kind === 'gram' ? ' g' : ''}` : '';
  const loose = pack.loose && pack.size && (pack.kind === 'piece' || pack.kind === 'gram') ? ` · loose ₹${rupees(pack.pricePaise / pack.size)} a ${pack.kind === 'gram' ? 'g' : q.unit}` : '';
  return `${name}${size} ₹${rupees(pack.pricePaise)}${loose}`;
}

const unitPlural = (u: string, n: number) => (n === 1 || u === 'g' || u === 'ml' || u.endsWith('s') ? u : `${u}s`);

/**
 * Quantity, amount and Given here of one line, at the right of the line's second row (the line stays as
 * wide as before). A line already on a medicine bill shows what was billed.
 */
function DeskCells({ d, typed, onEdit }: { d: DeskLine | null; typed: boolean; onEdit: (e: DeskEdit) => void }) {
  if (!d) return typed ? <span className="desk-cells muted small" title="A typed name has no pack or price: pick it from the list, or add it as a new medicine">not in the list: no price</span> : null;
  if (d.billed)
    return (
      <span className="desk-cells small" title={`On medicine bill ${d.billed.bill.billNo}`}>
        {d.billed.line.qty} {unitPlural(d.billed.line.unit, d.billed.line.qty)} · ₹{rupees(d.billed.line.amountPaise)} · <b>{d.billed.line.status === 'out' || d.billed.bill.status === PAID ? '✓ paid' : '✓ billed'}</b>
      </span>
    );
  return (
    <span className={`desk-cells${d.given ? '' : ' off'}`}>
      <label className="check small" title="Given here (untick when the patient buys it outside: it leaves the bill and stock)">
        <input type="checkbox" checked={d.given} onChange={(e) => onEdit({ off: !e.target.checked })} /> given
      </label>
      <input
        className="num desk-qty"
        inputMode="decimal"
        disabled={!d.given}
        value={d.q.qty ?? ''}
        placeholder="qty"
        title={d.q.text || 'Type the quantity (when needed / continue lines cannot be counted)'}
        onChange={(e) => onEdit({ qty: e.target.value === '' ? null : Number(e.target.value) || null, amount: null })}
      />
      <span className="muted small">{d.q.qty != null ? unitPlural(d.q.unit, d.q.qty) : ''}</span>
      <span className="small">₹</span>
      <input
        className="num desk-amt"
        inputMode="decimal"
        disabled={!d.given}
        value={d.amount ?? ''}
        placeholder="price"
        title="Amount for this line (type to change)"
        onChange={(e) => onEdit({ amount: e.target.value === '' ? null : Number(e.target.value) })}
      />
    </span>
  );
}

/** Rx cost and the medicine bill (with receipt) for the ticked lines. Stock leaves when the bill is paid. */
function MedicineBillBar({ visitId, cost, toBill, bills, dirty, onDone }: { visitId: string; cost: number; toBill: DeskLine[]; bills: MedBill[]; dirty: boolean; onDone: () => void }) {
  const lists = useCoreLists();
  const [payNow, setPayNow] = useState(true);
  const [method, setMethod] = useState('BL-02-001');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const noPrice = toBill.filter((d) => d.amount == null || d.q.qty == null);
  const total = toBill.reduce((n, d) => n + (d.amount ?? 0), 0);
  const make = async () => {
    setErr('');
    if (dirty) return setErr('Save the medicines first.');
    if (noPrice.length) return setErr(`Give the quantity and price for ${noPrice.map((d) => d.name).join(', ')}.`);
    setBusy(true);
    try {
      const res = await api<{ bill: { id: string } }>(`/api/visits/${visitId}/medicine-bill`, {
        body: {
          lines: toBill.map((d) => ({ entryId: d.entryId, medCode: d.code, text: d.q.text || `${d.q.qty} ${d.q.unit}`, qty: d.q.qty, unit: d.q.unit, packs: d.q.packs, pieces: d.q.pieces, amount: d.amount })),
          payment: payNow && total > 0 ? { method, amount: Math.round(total * 100) / 100, reference: null } : null,
        },
      });
      onDone();
      window.open(`/print/bill/${res.bill.id}`, '_blank');
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="med-bill-bar">
      <span>
        Rx cost <b>₹{rupees(Math.round(cost * 100))}</b>
      </span>
      {bills.map((b) => (
        <a key={b.bill.id} className="small" href={`/print/bill/${b.bill.id}`} target="_blank" rel="noreferrer" title="Print this medicine bill">
          {b.bill.billNo} ₹{rupees(b.bill.totalPaise)} {b.bill.status === PAID ? 'paid' : `due ₹${rupees(b.bill.totalPaise - b.bill.paidPaise)}`}
        </a>
      ))}
      {toBill.length > 0 && (
        <span className="row tight" style={{ margin: 0 }}>
          <label className="check small">
            <input type="checkbox" checked={payNow} onChange={(e) => setPayNow(e.target.checked)} /> paid now
          </label>
          {payNow && (
            <select value={method} onChange={(e) => setMethod(e.target.value)}>
              {lists.data?.paymentMethods.map((o) => (
                <option key={o.code} value={o.code}>
                  {o.label}
                </option>
              ))}
            </select>
          )}
          <button className="primary" disabled={busy} onClick={() => void make()} title={dirty ? 'Save the medicines first' : 'Bill the ticked medicines and print the bill'}>
            Medicine bill ₹{rupees(Math.round(total * 100))}
          </button>
        </span>
      )}
      {err && <span className="error small">{err}</span>}
    </div>
  );
}

/** What one pack holds and costs: asked once per medicine, used for every patient after. */
function PackBox({ card, formCode, onClose, onSaved }: { card: MedicineCard; formCode: string | null; onClose: () => void; onSaved: (c: MedicineCard) => void }) {
  const start = { ...defaultPack(formCode), ...Object.fromEntries(Object.entries(card.pack ?? {}).filter(([, v]) => v != null)) } as PackInfo;
  const [kind, setKind] = useState<PackKind>(start.kind);
  const [size, setSize] = useState(start.size != null ? String(start.size) : '');
  const [name, setName] = useState(start.packName ?? '');
  const [price, setPrice] = useState(start.pricePaise != null ? rupees(start.pricePaise) : '');
  const [loose, setLoose] = useState(!!start.loose);
  const [doseAmount, setDoseAmount] = useState(start.doseAmount != null ? String(start.doseAmount) : '');
  const [err, setErr] = useState('');
  const save = async () => {
    try {
      const res = await api<{ medicine: MedicineCard }>(`/api/medicines/${encodeURIComponent(card.code)}/pack`, {
        method: 'PUT',
        body: { kind, size: size ? Number(size) : null, packName: name || null, price: price ? Number(price) : null, loose: (kind === 'piece' || kind === 'gram') && loose, doseAmount: doseAmount ? Number(doseAmount) : null },
      });
      onSaved(res.medicine);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const unitWord = kind === 'ml' ? 'ml' : kind === 'gram' ? 'g' : kind === 'whole' ? 'ml of drops (optional)' : 'pieces';
  return (
    <div
      className="first-use pack-box"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.ctrlKey) void save();
        if (e.key === 'Escape') onClose();
      }}
    >
      <b>Pack and price of {card.label}</b> <span className="muted small">(saved once, used for every patient)</span>
      <div className="row tight wrap">
        <select value={kind} onChange={(e) => setKind(e.target.value as PackKind)} autoFocus>
          {(Object.keys(PACK_KIND_LABEL) as PackKind[]).map((k) => (
            <option key={k} value={k}>
              {PACK_KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <label className="small">
          pack name <input className="short" value={name} onChange={(e) => setName(e.target.value)} placeholder="strip" />
        </label>
        <label className="small">
          holds <input className="num" inputMode="decimal" value={size} onChange={(e) => setSize(e.target.value)} /> {unitWord}
        </label>
        <label className="small">
          price of one pack ₹ <input className="num" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        </label>
        {(kind === 'piece' || kind === 'gram') && (
          <label className="check small" title="A pack may be opened: 2 tablets from a strip of 10 at ₹20 cost ₹4">
            <input type="checkbox" checked={loose} onChange={(e) => setLoose(e.target.checked)} /> sell loose
          </label>
        )}
        {(kind === 'ml' || kind === 'gram') && (
          <label className="small">
            one dose = <input className="num" inputMode="decimal" value={doseAmount} onChange={(e) => setDoseAmount(e.target.value)} placeholder={kind === 'ml' ? '5' : '3'} /> {kind === 'ml' ? 'ml (1 teaspoon)' : 'g'}
          </label>
        )}
        <button className="primary" onClick={() => void save()}>
          Save (Ctrl+Enter)
        </button>
        <button onClick={onClose}>Close (Esc)</button>
      </div>
      {err && <div className="error small">{err}</div>}
    </div>
  );
}

/** A message without a dialog box (dialogs stop the page for everyone watching it). */
function alertLine(text: string) {
  console.warn(text);
}

/** Search by brand or content; Enter on no match offers to add the medicine (first-use box). */
function MedicinePick({ value, form, editable, onPick, onTyped, onClear }: { value: { code: string | null; text: string | null; label: string } | null; form: MedicineForm | null; editable: boolean; onPick: (c: MedicineCard) => void; onTyped: (name: string) => void; onClear: () => void }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const changing = useRef(false);
  const res = useQuery({
    queryKey: ['med-search', q],
    enabled: open && q.trim().length >= 2,
    queryFn: () => api<{ medicines: MedicineCard[]; byContent: string[] }>(`/api/medicines/search?q=${encodeURIComponent(q.trim())}&limit=15`),
    staleTime: 30_000,
  });
  if (value && !open) {
    return (
      <span className="picked med-picked">
        {value.code ? value.label : <em>{value.text}</em>}
        {form && <span className={`form-tag site-${form.site}`}>{form.name}</span>}
        {editable && (
          <button className="link" data-box="med" onClick={() => ((changing.current = true), onClear(), setOpen(true))}>
            change
          </button>
        )}
      </span>
    );
  }
  if (!editable) return <span className="muted">—</span>;
  const list = res.data?.medicines ?? [];
  const pick = (c: MedicineCard) => (onPick(c), setQ(''), setOpen(false));
  const typed = () => (onTyped(q.trim().toUpperCase()), setQ(''), setOpen(false));
  return (
    <span className="search-pick">
      <input
        data-box="med"
        value={q}
        autoFocus={changing.current}
        placeholder="medicine or content"
        onFocus={() => ((changing.current = false), setOpen(true))}
        onBlur={() => setOpen(false)}
        onChange={(e) => (setQ(e.target.value), setOpen(true), setHi(0))}
        onKeyDown={(e) => {
          const listOpen = open && q.trim().length >= 2;
          if (listOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            setHi((h) => Math.max(0, Math.min(list.length, h + (e.key === 'ArrowDown' ? 1 : -1))));
            return;
          }
          if (e.key === 'Escape') return setOpen(false);
          if (e.key === 'Enter') {
            if (!q.trim()) return;
            e.preventDefault();
            if (list[hi]) pick(list[hi]!);
            else if (res.data) typed();
          }
        }}
      />
      {open && q.trim().length >= 2 && (
        <ul className="dropdown med-dropdown">
          {list.map((c, n) => {
            const f = formOf(c.form);
            const s = c.standard;
            return (
              <li key={c.code} className={n === hi ? 'hi' : ''} onMouseDown={() => pick(c)}>
                <b>{c.label}</b> {f && <span className={`form-tag site-${f.site}`}>{f.name}</span>}
                {res.data?.byContent.includes(c.code) && <span className="muted small"> · same content</span>}
                {s && <div className="muted small">{rxSentence({ form: c.form, dose: s.dose ? Number(s.dose) : null, often: s.often, eye: s.eye, duration: { num: s.durNum, code: s.durCode } })}</div>}
                {!c.known && <div className="muted small">first time: form and standard will be asked</div>}
              </li>
            );
          })}
          {res.data && (
            <li className={`muted ${hi === list.length ? 'hi' : ''}`} onMouseDown={typed}>
              + Add “{q.trim()}” as a new medicine
            </li>
          )}
        </ul>
      )}
    </span>
  );
}

/** RE / LE / BE in one box: R, L, B (or 1, 2, 3) on the keyboard, the wheel or a click to step. */
function EyeBox({ value, editable, need, onChange }: { value: string | null; editable: boolean; need: boolean; onChange: (v: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const live = useRef({ value, onChange });
  live.current = { value, onChange };
  const step = (dir: number) => {
    const i = EYES.indexOf(live.current.value ?? '');
    const n = i < 0 ? (dir > 0 ? 0 : EYES.length - 1) : (i + dir + EYES.length) % EYES.length;
    live.current.onChange(EYES[n]!);
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (el.disabled || e.deltaY === 0) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      step(e.deltaY > 0 ? 1 : -1);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  return (
    <input
      ref={ref}
      data-box="eye"
      readOnly
      disabled={!editable}
      className={`numbox wheel eyebox ${!value && need ? 'bad' : ''}`}
      value={value ?? ''}
      placeholder="eye?"
      title="R = right, L = left, B = both (or turn the wheel)"
      onClick={() => step(1)}
      onKeyDown={(e) => {
        const k = e.key.toLowerCase();
        const map: Record<string, string> = { r: 'RE', l: 'LE', b: 'BE', '1': 'RE', '2': 'LE', '3': 'BE' };
        if (map[k]) {
          e.preventDefault();
          onChange(map[k]!);
        } else if (e.key === 'Backspace' || e.key === 'Delete') {
          if (!e.ctrlKey) {
            e.preventDefault();
            onChange(null);
          }
        } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          step(e.key === 'ArrowRight' ? 1 : -1);
        }
      }}
    />
  );
}

/** Dose: a number with the form's unit; the wheel steps by the form's step (½ tablet, 2.5 ml). */
function DoseBox({ value, legacy, form, editable, onChange }: { value: number | null; legacy: string | null; form: MedicineForm | null; editable: boolean; onChange: (n: number | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(value != null ? fmtDose(value) : '');
  useEffect(() => setText(value != null ? fmtDose(value) : ''), [value]);
  const live = useRef({ value, onChange, step: form?.step ?? 1 });
  live.current = { value, onChange, step: form?.step ?? 1 };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (el.disabled || e.deltaY === 0) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      const s = live.current.step;
      const n = Math.max(s, Math.min(99, (live.current.value ?? 0) + (e.deltaY < 0 ? s : -s)));
      live.current.onChange(Math.round(n * 10) / 10);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const unit = form?.unit ? (value != null && value > 1 ? form.unit[1] : form.unit[0]) : '';
  return (
    <span className="row tight" style={{ margin: 0 }}>
      <input
        ref={ref}
        data-box="dose"
        className="numbox wheel dosebox"
        disabled={!editable}
        value={text}
        placeholder={legacy ? legacy.slice(0, 12) : 'no.'}
        title={legacy ?? undefined}
        onChange={(e) => setText(e.target.value.replace(/[^\d.½]/g, '').slice(0, 4))}
        onBlur={() => onChange(readDose(text))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            onChange(readDose(text));
            (e.currentTarget.closest('tr')?.querySelector('[data-box="often"]') as HTMLElement | null)?.focus();
          }
        }}
      />
      <span className="muted small">{unit}</span>
    </span>
  );
}

/**
 * A short-form box (How often, For): type the short form, Enter or Tab keeps it (cleaned up, e.g. 111 -> 1-1-1);
 * a form it cannot read stays red with the reason. The wheel steps through usual values (How often) or the number (For).
 */
function ShortBox(props: { box: string; value: string; editable: boolean; placeholder: string; wheel?: string[]; numberWheel?: boolean; choices?: { value: string; label: string }[]; parse: (s: string) => { ok: string } | { error: string }; onCommit: (s: string, fromEnter: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(props.value);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => (setText(props.value), setErr('')), [props.value]);
  const live = useRef(props);
  live.current = props;
  const textRef = useRef(text);
  textRef.current = text;
  const commit = (s: string, fromEnter: boolean) => {
    const r = props.parse(s);
    if ('error' in r) {
      setErr(r.error);
      return false;
    }
    setErr('');
    setText(r.ok);
    if (r.ok !== props.value || fromEnter) props.onCommit(r.ok, fromEnter);
    return true;
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (el.disabled || e.deltaY === 0) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      const p = live.current;
      const cur = textRef.current;
      let next = cur;
      if (p.wheel) {
        const i = p.wheel.indexOf(cur);
        next = p.wheel[Math.max(0, Math.min(p.wheel.length - 1, i < 0 ? 0 : i + (e.deltaY > 0 ? 1 : -1)))]!;
      } else if (p.numberWheel) {
        const m = /^(\d+)(\D*)$/.exec(cur);
        const n = Math.max(1, Math.min(999, (m ? Number(m[1]) : 0) + (e.deltaY < 0 ? 1 : -1)));
        next = `${n}${m?.[2] || 'd'}`;
      }
      if (next !== cur) {
        setText(next);
        const r = p.parse(next);
        if ('ok' in r) p.onCommit(r.ok, false);
      }
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  return (
    <span className="shortbox">
      <input
        ref={ref}
        data-box={props.box}
        className={`numbox wheel short ${err ? 'bad' : ''}`}
        disabled={!props.editable}
        value={text}
        placeholder={props.placeholder}
        title={err || undefined}
        onChange={(e) => (setText(e.target.value), setErr(''))}
        onFocus={() => setOpen(true)}
        onBlur={() => (setOpen(false), commit(text.trim(), false))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit(text.trim(), true);
          }
        }}
      />
      {err && <span className="error small short-err">{err}</span>}
      {open && props.editable && props.choices && (!text || props.choices.some((c) => c.value === text)) && (
        <ul className="dropdown ready-list">
          {props.choices.map((c) => (
            <li key={c.value} className={c.value === text ? 'hi' : ''} onMouseDown={(e) => (e.preventDefault(), setText(c.value), setOpen(false), commit(c.value, true))}>
              <span className="code">{c.value}</span> <span className="small">{c.label}</span>
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

/** Food timing for medicines by mouth: A after, B before, E empty stomach; wheel or click steps. */
function FoodBox({ value, editable, onChange }: { value: string | null; editable: boolean; onChange: (code: string | null, fromEnter: boolean) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const live = useRef({ value, onChange });
  live.current = { value, onChange };
  const step = (dir: number) => {
    const all = [null, ...FOOD.map((f) => f.code)];
    const i = all.indexOf(live.current.value);
    live.current.onChange(all[(i + dir + all.length) % all.length] ?? null, false);
  };
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (el.disabled || e.deltaY === 0) return;
      e.preventDefault();
      el.focus({ preventScroll: true });
      step(e.deltaY > 0 ? 1 : -1);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  return (
    <input
      ref={ref}
      data-box="food"
      readOnly
      disabled={!editable}
      className="numbox wheel foodbox"
      value={FOOD.find((f) => f.code === value)?.label ?? ''}
      placeholder="food?"
      title="A = after food, B = before food, E = empty stomach (or turn the wheel)"
      onClick={() => step(1)}
      onKeyDown={(e) => {
        const k = e.key.toLowerCase();
        const map: Record<string, string> = { a: 'RX-07-007', b: 'RX-07-016', e: 'RX-07-051' };
        if (map[k]) {
          e.preventDefault();
          onChange(map[k]!, false);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          onChange(value, true);
        } else if ((e.key === 'Backspace' || e.key === 'Delete') && !e.ctrlKey) {
          e.preventDefault();
          onChange(null, false);
        }
      }}
    />
  );
}

/**
 * First time a medicine is used (RUL-097): what it is (form, contents) and its standard values, asked once
 * and saved for the specialty, so the next time it is one pick. A new name gets the clinic's own code.
 */
function FirstUse({ name, card, setup, onCancel, onSaved }: { name: string; card: MedicineCard | null; setup: Setup | undefined; onCancel: () => void; onSaved: (c: MedicineCard) => void }) {
  const [form, setForm] = useState<string>(card?.form ?? '');
  const [picked, setPicked] = useState<string[]>(card?.contents ?? []);
  const [cq, setCq] = useState('');
  const [other, setOther] = useState(card?.contentsText ?? '');
  const f = formOf(form);
  const s = card?.standard;
  const [dose, setDose] = useState(s?.dose ?? (f ? String(f.dose) : '1'));
  const [often, setOften] = useState(s?.often ?? '');
  const [dur, setDur] = useState(s ? durationShort({ num: s.durNum, code: s.durCode }) : '');
  const [food, setFood] = useState<string | null>(s?.notes.find((n) => FOOD_CODES.has(n)) ?? null);
  const [err, setErr] = useState('');
  const formRef = useRef<HTMLDivElement>(null);
  useEffect(() => formRef.current?.querySelector<HTMLElement>(form ? '.fu-contents input' : '.fu-forms button')?.focus(), []);
  const o = parseOften(often);
  const d = parseDuration(dur);
  const hits = cq.trim().length >= 2 ? (setup?.contents ?? []).filter((c) => c.name.toLowerCase().includes(cq.trim().toLowerCase()) && !picked.includes(c.code)).slice(0, 8) : [];
  const save = async () => {
    setErr('');
    if (!form) return setErr('Pick the form');
    if (o && 'error' in o) return setErr(`How often: ${o.error}`);
    if (d && 'error' in d) return setErr(`For: ${d.error}`);
    const body = {
      form,
      contents: picked,
      contentsText: other.trim() || null,
      standard: { dose: f?.unit ? dose || null : null, often: isOften(o) ? o.short : null, durNum: isDuration(d) ? d.num : null, durCode: isDuration(d) ? d.code : null, eye: null, notes: f?.food && food ? [food] : [] },
    };
    try {
      const res = card
        ? await api<{ medicine: MedicineCard }>(`/api/medicines/${encodeURIComponent(card.code)}`, { method: 'PUT', body })
        : await api<{ medicine: MedicineCard }>('/api/medicines', { method: 'POST', body: { ...body, name } });
      onSaved(res.medicine);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  return (
    <div
      className="first-use"
      ref={formRef}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onCancel();
        }
        if (e.key === 'Enter' && e.ctrlKey) {
          e.preventDefault();
          void save();
        }
      }}
    >
      <div className="row between tight" style={{ margin: 0 }}>
        <b>
          {card ? 'First use of' : 'New medicine'}: {name}
        </b>
        <span className="muted small">Asked once, saved as the standard{setup?.specialty ? ` for ${setup.specialty}` : ''}. Ctrl+Enter saves, Esc uses it once.</span>
      </div>
      <div className="fu-row fu-forms">
        <span className="fu-label">Form</span>
        {MEDICINE_FORMS.map((x) => (
          <button key={x.code} type="button" className={`chip ${form === x.code ? 'on' : ''}`} onClick={() => (setForm(x.code), x.unit && !s?.dose && setDose(String(x.dose)))}>
            {x.name}
          </button>
        ))}
        {card?.formGuessed && card.form && <span className="muted small">(guessed from the name: check)</span>}
      </div>
      <div className="fu-row fu-contents">
        <span className="fu-label">Contents</span>
        {picked.map((c) => (
          <span key={c} className="chip on">
            {setup?.contents.find((x) => x.code === c)?.name ?? c}
            <button type="button" className="link" tabIndex={-1} onClick={() => setPicked(picked.filter((x) => x !== c))}>
              ✕
            </button>
          </span>
        ))}
        <span className="search-pick">
          <input
            value={cq}
            placeholder="generic name, e.g. moxi"
            onChange={(e) => setCq(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && hits[0]) {
                e.preventDefault();
                setPicked([...picked, hits[0].code]);
                setCq('');
              }
            }}
          />
          {hits.length > 0 && (
            <ul className="dropdown">
              {hits.map((h) => (
                <li key={h.code} onMouseDown={() => (setPicked([...picked, h.code]), setCq(''))}>
                  {h.name} <span className="muted small">· {h.group}</span>
                </li>
              ))}
            </ul>
          )}
        </span>
        <input className="fu-other" value={other} placeholder="other contents / strength, as typed" onChange={(e) => setOther(e.target.value)} />
      </div>
      <div className="fu-row">
        <span className="fu-label">Standard</span>
        {f?.unit && (
          <label className="inline">
            dose <input className="numbox" value={dose} onChange={(e) => setDose(e.target.value.replace(/[^\d.]/g, '').slice(0, 4))} /> <span className="muted small">{f.unit[1]}</span>
          </label>
        )}
        <label className="inline">
          how often <input className={`numbox short ${o && 'error' in o ? 'bad' : ''}`} value={often} placeholder="111, bd, 2hr" onChange={(e) => setOften(e.target.value)} />
        </label>
        <label className="inline">
          for <input className={`numbox short ${d && 'error' in d ? 'bad' : ''}`} value={dur} placeholder="5d, 1m, c" onChange={(e) => setDur(e.target.value)} />
        </label>
        {f?.food && (
          <span className="chips">
            {FOOD.map((x) => (
              <button key={x.code} type="button" className={`chip ${food === x.code ? 'on' : ''}`} onClick={() => setFood(food === x.code ? null : x.code)}>
                {x.label}
              </button>
            ))}
          </span>
        )}
      </div>
      <div className="fu-row">
        <span className="small">
          {form ? <b>{rxSentence({ form, dose: f?.unit ? readDose(dose) : null, often: isOften(o) ? o.short : null, duration: isDuration(d) ? d : null })}</b> : <span className="muted">Pick the form first.</span>}
        </span>
      </div>
      <div className="row tight" style={{ margin: 0 }}>
        <button type="button" className="primary" onClick={() => void save()}>
          Save as standard and use
        </button>
        <button type="button" onClick={onCancel}>
          Use once, don&apos;t save
        </button>
        {err && <span className="error small">{err}</span>}
      </div>
    </div>
  );
}

/** Medicine lines for prints: the sentence in the patient's language and the contents under the name (RUL-104). */
export function medicinePrintRows(
  obs: { entryId: string; position: number; fieldCode: string; eye: string | null; valueCode: string | null; valueNum: string | null; valueText: string | null; unit: string | null }[],
  cards: Record<string, MedicineCard>,
  contents: Map<string, MedicineContent>,
) {
  const byEntry = new Map<string, typeof obs>();
  for (const o of obs) byEntry.set(o.entryId, [...(byEntry.get(o.entryId) ?? []), o]);
  return [...byEntry.values()]
    .sort((a, b) => a[0]!.position - b[0]!.position)
    .filter((rows) => rows.some((o) => o.fieldCode === 'RX-01'))
    .map((rows) => {
      const values: Val[] = rows.map((o) => ({ field: o.fieldCode, eye: o.eye, code: o.valueCode, num: o.valueNum, text: o.valueText, unit: o.unit }));
      const card = cards[first(values, 'RX-01')?.code ?? ''];
      const r = readLine(values, card);
      const modern = !!(r.often || first(values, 'RX-03') || (first(values, 'RX-02')?.num != null && !first(values, 'RX-02')?.code));
      const legacy = [r.legacyDose, r.legacyOften, first(values, 'RX-05')?.num ? `${first(values, 'RX-05')!.num} ${labelOf(first(values, 'RX-05')!.code)}` : labelOf(first(values, 'RX-05')?.code ?? null), labelOf(first(values, 'RX-04')?.code ?? null)].filter(Boolean).join(', ');
      return {
        name: r.name,
        eye: r.eye,
        contents: card ? [...card.contents.map((c) => contents.get(c)?.name ?? c), ...(card.contentsText ? [card.contentsText] : [])].join(' + ') : '',
        sentence: modern ? rxSentence({ form: r.formCode, dose: r.dose, often: r.often, eye: r.eye, duration: r.dur }) : [r.eye ? `${r.eye}:` : '', legacy].filter(Boolean).join(' '),
        modern,
        notes: r.notes,
      };
    });
}
