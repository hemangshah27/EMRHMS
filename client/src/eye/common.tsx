import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { eyeSectionProblems, type EyeSectionDef } from '@avc/shared';
import { api, errorText, fmtDate } from '../api';
import { t } from '../i18n';
import { labelOf, seedLabels, type Opt } from '../lists';
import type { Obs, SectionRow, Val } from '../pages/Visit';
import { SectionPrintButton, VisitIdContext, printState } from '../clinical/Prints';
import { DraftBar, LockContext, SectionToolbar, mergeEntries, offerUndo, useDraft, type LoadMode, type ToolEntry } from '../clinical/SectionTools';
import { useRules } from '../lists';

export type Eye = 'RE' | 'LE';
export const BOTH: Eye[] = ['RE', 'LE'];

export type EyeLists = {
  sections: EyeSectionDef[];
  fields: { fieldCode: string; field: string }[];
  options: Opt[];
  modules: string[];
  iolModels: Record<string, string | number | null>[];
  aConstants: Record<string, string | number | null>[];
};

export function useEyeLists() {
  const q = useQuery({ queryKey: ['lists', 'eye'], queryFn: () => api<EyeLists>('/api/lists/eye'), staleTime: 5 * 60_000 });
  if (q.data) seedLabels(q.data.options);
  return q;
}

export function optsOf(lists: EyeLists, field: string): Opt[] {
  return lists.options.filter((o) => o.field === field);
}

/* ------------------------------------------------------------------ entries */

export type Entry = { entryId: string | null; values: Val[] };

const toVal = (o: Obs): Val => ({ field: o.fieldCode, eye: o.eye, code: o.valueCode, num: o.valueNum, text: o.valueText, unit: o.unit });

/** Saved values of one section, grouped by entry, in their saved order. */
export function groupEntries(obs: Obs[]): Entry[] {
  const by = new Map<string, Obs[]>();
  for (const o of obs) by.set(o.entryId, [...(by.get(o.entryId) ?? []), o]);
  return [...by.entries()].sort((a, b) => a[1][0]!.position - b[1][0]!.position).map(([entryId, rows]) => ({ entryId, values: rows.map(toVal) }));
}

export const vals = (e: Entry | undefined, field: string, eye?: Eye | null) =>
  (e?.values ?? []).filter((v) => v.field === field && (eye === undefined || (v.eye ?? null) === (eye ?? null)));
export const first = (e: Entry | undefined, field: string, eye?: Eye | null) => vals(e, field, eye)[0];

/** Replace the values of one field (and eye) in an entry. */
export function put(e: Entry, field: string, eye: Eye | null | undefined, next: Val[]): Entry {
  const rest = e.values.filter((v) => !(v.field === field && (eye === undefined || (v.eye ?? null) === (eye ?? null))));
  return { ...e, values: [...rest, ...next] };
}

export const numOf = (v: Val | undefined) => (v?.num == null || v.num === '' ? null : Number(v.num));

/** Turn a number into the text the server stores ("-1.25"). */
export const numStr = (n: number | null | undefined, dp?: number) => (n == null || !Number.isFinite(n) ? null : dp == null ? String(n) : n.toFixed(dp));

/**
 * State of one eye card: the entries being edited, dirty flag, and save. After a save the
 * visit is read again so "performed by" and the saved values come from the server.
 */
export function useSectionState(visitId: string, key: string, saved: Obs[], onSaved: () => void) {
  const initial = useMemo(() => groupEntries(saved), [saved]);
  const [entries, setEntriesRaw] = useState<Entry[]>(initial);
  const [dirty, setDirty] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => {
    setEntriesRaw(initial);
    setDirty(false);
  }, [initial]);
  const setEntries = (fn: (prev: Entry[]) => Entry[]) => {
    setEntriesRaw((prev) => fn(prev));
    setDirty(true);
    setMsg(null);
  };
  const problems = useMemo(() => eyeSectionProblems(entries), [entries]);
  const lock = useContext(LockContext);
  const rules = useRules();
  const draft = useDraft(visitId, key, entries, dirty, (e) => setEntries(() => e));
  const save = async () => {
    setMsg(null);
    try {
      const payload = entries.filter((e) => e.values.length).map((e) => ({ entryId: e.entryId, values: e.values }));
      const before = initial.filter((e) => e.values.length).map((e) => ({ entryId: e.entryId, values: e.values }));
      const url = `/api/visits/${visitId}/sections/${key}`;
      const reason = lock.reason ?? undefined;
      await api(url, { method: 'PUT', body: { entries: payload, reason } });
      setDirty(false);
      setMsg({ ok: true, text: t('saved') });
      draft.clear();
      if (rules.on('RUL-018', true))
        offerUndo('Saved.', async () => {
          await api(url, { method: 'PUT', body: { entries: before, reason: reason ?? (lock.locked ? 'Undo' : undefined) } });
          onSaved();
        });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, text: errorText(e) });
    }
  };
  return { entries, setEntries, dirty, msg, problems, save, draft };
}

/** Frame of an eye card: title, "performed by" above the test area, the test, and Save. */
export function EyeCard(props: {
  id: string;
  def: EyeSectionDef;
  meta?: SectionRow;
  editable: boolean;
  state: { dirty: boolean; msg: { ok: boolean; text: string } | null; problems: string[]; save: () => void; entries?: Entry[]; setEntries?: (fn: (prev: Entry[]) => Entry[]) => void; draft?: Parameters<typeof DraftBar>[0]['draft'] };
  tools?: ReactNode;
  children: ReactNode;
}) {
  const { def, meta, state } = props;
  const lock = useContext(LockContext);
  // a locked visit opens for changes only after Edit with a reason (RUL-020)
  const editable = props.editable && (!lock.locked || !!lock.reason);
  const visitId = useContext(VisitIdContext);
  const prints = useQuery({ queryKey: ['prints', visitId], enabled: !!visitId, queryFn: () => api<{ prints: Record<string, { lang: string; by: string; at: string; count: number }> }>(`/api/visits/${visitId}/prints`), refetchInterval: 20_000 });
  const mark = prints.data?.prints[def.key];
  const pState = printState(mark, meta?.updatedAt ?? meta?.performedAt);
  return (
    <section className={`card eye-card ${pState === 'printed' ? 'printed' : pState === 'stale' ? 'printed-stale' : ''}`} id={props.id}>
      <div className="eye-card-head">
        <h2>{def.title}</h2>
        <div className="row tight">
          {state.entries && state.setEntries && (
            <SectionToolbar
              sectionKey={def.key}
              title={def.title}
              editable={editable}
              get={() => state.entries!.map((e) => ({ values: e.values }))}
              load={(incoming: ToolEntry[], mode: LoadMode) =>
                state.setEntries!((cur) => (mode === 'replace' ? incoming.map((e) => ({ entryId: null, values: e.values })) : mergeEntries(cur, incoming, (values) => ({ entryId: null, values }))))
              }
            />
          )}
          {props.tools}
          {visitId && meta && <SectionPrintButton visitId={visitId} what={def.key} mark={mark} changedAt={meta.updatedAt ?? meta.performedAt} />}
        </div>
      </div>
      <div className={`performed ${meta ? '' : 'none'}`}>
        {meta ? (
          <>
            {t('performedBy')}: <b>{meta.performedByName}</b>, {fmtDate(meta.performedAt)}
            {meta.updatedAt && <span className="muted"> (changed {fmtDate(meta.updatedAt)})</span>}
          </>
        ) : (
          <span className="muted">Not done yet</span>
        )}
        {!editable && <span className="tag">view only</span>}
      </div>
      {editable && state.draft && <DraftBar draft={state.draft} />}
      <fieldset className="plain" disabled={props.editable && !editable}>
        {props.children}
      </fieldset>
      {editable && (
        <div className="row save-row">
          <button className={state.dirty ? 'primary big-btn' : 'big-btn'} disabled={!state.dirty || state.problems.length > 0} onClick={state.save}>
            {t('save')} {softLower(def.title)}
          </button>
          {state.problems.length > 0 && <span className="error">{state.problems.join('; ')}</span>}
          {state.msg && <span className={state.msg.ok ? 'ok' : 'error'}>{state.msg.text}</span>}
        </div>
      )}
    </section>
  );
}

/** Pick one option from a list. */
export function OneSelect({ opts, value, onChange, disabled, placeholder, className }: { opts: Opt[]; value: string | null | undefined; onChange: (c: string | null) => void; disabled?: boolean; placeholder?: string; className?: string }) {
  return (
    <select className={className} disabled={disabled} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">{placeholder ?? ''}</option>
      {opts.map((o) => (
        <option key={o.code} value={o.code}>
          {o.label}
        </option>
      ))}
      {value && !opts.some((o) => o.code === value) && <option value={value}>{labelOf(value)}</option>}
    </select>
  );
}

/**
 * Picked findings as chips, plus a box that filters the field's options as you type
 * (mouse: click the box to see the whole list, click an option to add it).
 */
export function ChipPicker({ opts, picked, onChange, disabled, normal }: { opts: Opt[]; picked: string[]; onChange: (codes: string[]) => void; disabled?: boolean; normal?: string }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const on = new Set(picked);
  const list = opts.filter((o) => !on.has(o.code) && (!q || o.label.toLowerCase().includes(q.toLowerCase()))).slice(0, 80);
  return (
    <span className="chip-picker" ref={box}>
      {picked.map((c) => (
        <span key={c} className={`chip on ${c === normal ? 'normal' : ''}`}>
          {labelOf(c)}
          {!disabled && (
            <button className="link" title="Remove" onClick={() => onChange(picked.filter((x) => x !== c))}>
              ✕
            </button>
          )}
        </span>
      ))}
      {!disabled && (
        <span className="picker">
          <input value={q} placeholder={picked.length ? '+ add' : 'pick or type'} onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={(e) => (setQ(e.target.value), setOpen(true))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && list[0]) {
                onChange(addFinding(picked, list[0].code, normal));
                setQ('');
              }
              if (e.key === 'Escape') setOpen(false);
              // the box keeps the cursor after a pick: arrow down opens the list again
              else if (e.key === 'ArrowDown' && !open) (e.preventDefault(), setOpen(true));
            }}
          />
          {open && list.length > 0 && (
            <ul className="dropdown">
              {list.map((o) => (
                <li key={o.code} onMouseDown={(e) => (e.preventDefault(), onChange(addFinding(picked, o.code, normal)), setQ(''))}>
                  {o.label}
                </li>
              ))}
            </ul>
          )}
        </span>
      )}
    </span>
  );
}

/**
 * A number box that keeps what is typed and reports a number (or null) when it reads well.
 * format: how to show a saved number (e.g. with a + sign).
 */
export function NumBox({ value, onChange, parse, format, disabled, className, placeholder, title }: {
  value: number | null;
  onChange: (n: number | null) => void;
  parse?: (s: string) => number | null;
  format?: (n: number) => string;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  title?: string;
}) {
  const show = (n: number | null) => (n == null ? '' : format ? format(n) : String(n));
  const [text, setText] = useState(show(value));
  const [bad, setBad] = useState(false);
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(show(value));
  }, [value]);
  const read = (s: string) => {
    if (!s.trim()) return null;
    if (parse) {
      const p = parse(s);
      return p == null ? NaN : p;
    }
    const n = Number(s.trim());
    return Number.isFinite(n) ? n : NaN;
  };
  return (
    <input
      className={`numbox ${className ?? ''} ${bad ? 'bad' : ''}`}
      inputMode="decimal"
      disabled={disabled}
      placeholder={placeholder}
      title={title}
      value={text}
      onFocus={() => (focused.current = true)}
      onChange={(e) => {
        setText(e.target.value);
        const n = read(e.target.value);
        if (n === null || !Number.isNaN(n)) {
          setBad(false);
          onChange(n);
        } else setBad(true);
      }}
      onBlur={() => {
        focused.current = false;
        const n = read(text);
        if (n != null && !Number.isNaN(n)) setText(show(n));
      }}
    />
  );
}

export function EyeHead({ eye }: { eye: Eye }) {
  return <span className={`eye-badge ${eye}`}>{eye === 'RE' ? 'RE (right)' : 'LE (left)'}</span>;
}

/** "Anterior segment" -> "anterior segment", but keep "A-scan", "IOP" as written. */
function softLower(title: string): string {
  return /^[A-Z][A-Z-]/.test(title) ? title : title.charAt(0).toLowerCase() + title.slice(1);
}

/**
 * Add a finding to a row. The row's normal finding and an abnormal one exclude each other:
 * picking "Hyphaema" takes "Normal" away, picking "Normal" clears the abnormal ones.
 */
export function addFinding(picked: string[], code: string, normal?: string): string[] {
  if (!normal) return [...picked, code];
  if (code === normal) return [normal];
  return [...picked.filter((c) => c !== normal), code];
}
