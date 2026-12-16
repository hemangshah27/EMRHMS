import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, errorText } from '../api';
import { labelOf, useRules } from '../lists';
import { say } from '../keys';
import type { Obs, Val } from '../pages/Visit';
import { PatientFinder } from './PatientFinder';

/**
 * Section toolbar (Dec 2026, CORE "Section toolbar" STB-01..07): the same buttons on every case paper section.
 * Copy from a past visit (STB-01), copy from another patient (STB-02), apply a template (STB-03), save as a
 * template (STB-04). Each is switched in Settings > Rules (RUL-014..017). Keys work while in the section:
 * Ctrl+Shift+L / O / T / S. Loading only fills the form: nothing is saved until Save is pressed.
 */
export type ToolEntry = { values: Val[] };
export type LoadMode = 'replace' | 'add';
type Handle = { title: string; get: () => ToolEntry[]; load: (entries: ToolEntry[], mode: LoadMode) => void };
type Bus = { visitId: string; patientId: string; handles: Map<string, Handle> };

export const CaseToolsContext = createContext<Bus | null>(null);

/** One per case paper: knows every section on screen, so a template can fill them all at once. */
export function useCaseToolsBus(visitId: string, patientId: string): Bus {
  const ref = useRef<Bus | null>(null);
  if (!ref.current || ref.current.visitId !== visitId) ref.current = { visitId, patientId, handles: new Map() };
  ref.current.patientId = patientId; // known once the visit has loaded
  return ref.current;
}

/** Obs-like rows from template / copied entries, so each editor can read them as it reads saved values. */
export function entriesToObs(section: string, entries: ToolEntry[]): Obs[] {
  return entries.flatMap((e, i) =>
    e.values.map((v, j) => ({
      id: `t${i}-${j}`,
      section,
      fieldCode: v.field,
      entryId: `t${i}`,
      position: i,
      eye: v.eye ?? null,
      valueCode: v.code ?? null,
      valueNum: v.num ?? null,
      valueText: v.text ?? null,
      unit: v.unit ?? null,
      performedAt: '',
    })),
  );
}

export function obsToEntries(obs: Obs[]): ToolEntry[] {
  const by = new Map<string, Obs[]>();
  for (const o of [...obs].sort((a, b) => a.position - b.position)) by.set(o.entryId, [...(by.get(o.entryId) ?? []), o]);
  return [...by.values()].map((rows) => ({ values: rows.map((o) => ({ field: o.fieldCode, eye: o.eye, code: o.valueCode, num: o.valueNum, text: o.valueText, unit: o.unit })) }));
}

const valKey = (v: Val) => `${v.field}|${v.eye ?? ''}`;

/** "Add" for single-entry cards: fill only the fields (and eyes) that are still empty; extra entries are added. */
export function mergeEntries<E extends { values: Val[] }>(current: E[], incoming: ToolEntry[], make: (values: Val[]) => E): E[] {
  const out = current.map((e) => ({ ...e }));
  incoming.forEach((inc, i) => {
    const cur = out[i];
    if (!cur) return void out.push(make(inc.values));
    const have = new Set(cur.values.map(valKey));
    cur.values = [...cur.values, ...inc.values.filter((v) => !have.has(valKey(v)))];
  });
  return out;
}

/** A short line saying what is in some entries, e.g. "Cataract, Glaucoma suspect, 2 more". */
function summary(entries: ToolEntry[]) {
  const words = entries
    .flatMap((e) =>
      e.values.map((v) => {
        const name = v.code ? labelOf(v.code).replace(/\s*\(.*\)$/, '') : '';
        const val = v.num ?? v.text ?? '';
        return [v.eye, name, val].filter(Boolean).join(' ');
      }),
    )
    .filter(Boolean);
  const uniq = [...new Set(words)];
  return uniq.slice(0, 4).join(', ') + (uniq.length > 4 ? `, ${uniq.length - 4} more` : '');
}

type Past = { visitId: string; visitDate: string; by: string | null; observations: Obs[] };
type Template = { id: string; name: string; sections: Record<string, ToolEntry[]>; shared: boolean; mine: boolean; by: string | null; useCount: number };

function ReplaceAdd({ onPick }: { onPick: (m: LoadMode) => void }) {
  return (
    <span className="row tight">
      <button type="button" onClick={() => onPick('replace')} title="Take this instead of what is in the section now">
        Replace
      </button>
      <button type="button" onClick={() => onPick('add')} title="Keep what is here and add the rest">
        Add
      </button>
    </span>
  );
}

function PastList({ patientId, sectionKey, except, onLoad }: { patientId: string; sectionKey: string; except: string; onLoad: (e: ToolEntry[], m: LoadMode) => void }) {
  const q = useQuery({
    queryKey: ['section-past', patientId, sectionKey, except],
    queryFn: () => api<{ visits: Past[] }>(`/api/patients/${patientId}/sections/${sectionKey}/past?except=${except}`),
  });
  if (q.isLoading) return <div className="muted small">Loading…</div>;
  if (!q.data?.visits.length) return <div className="muted small">No earlier visit has this section filled.</div>;
  return (
    <ul className="tool-list">
      {q.data.visits.map((v) => {
        const entries = obsToEntries(v.observations);
        return (
          <li key={v.visitId}>
            <div>
              <strong>{new Date(`${v.visitDate}T00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</strong> <span className="muted small">{v.by}</span>
              <div className="small">{summary(entries)}</div>
            </div>
            <ReplaceAdd onPick={(m) => onLoad(entries, m)} />
          </li>
        );
      })}
    </ul>
  );
}

/** The toolbar itself, in the section's heading. */
export function SectionToolbar({ sectionKey, title, editable, get, load }: { sectionKey: string; title: string; editable: boolean } & Pick<Handle, 'get' | 'load'>) {
  const bus = useContext(CaseToolsContext);
  const rules = useRules();
  const qc = useQueryClient();
  const [open, setOpen] = useState<null | 'past' | 'patient' | 'template' | 'save'>(null);
  const [other, setOther] = useState<{ id: string; name: string } | null>(null);
  const [name, setName] = useState('');
  const [onlyMe, setOnlyMe] = useState(false);
  const [ticks, setTicks] = useState<Set<string>>(new Set([sectionKey]));
  const [err, setErr] = useState('');
  const ref = useRef<HTMLSpanElement>(null);
  const handle = useRef<Handle>({ title, get, load });
  handle.current = { title, get, load };

  // register with the case paper, so "apply to every section" and "save ticked sections" can reach this one
  useEffect(() => {
    if (!bus) return;
    const h: Handle = { title, get: () => handle.current.get(), load: (e, m) => handle.current.load(e, m) };
    bus.handles.set(sectionKey, h);
    return () => {
      if (bus.handles.get(sectionKey) === h) bus.handles.delete(sectionKey);
    };
  }, [bus, sectionKey, title]);

  const onPast = rules.on('RUL-014', true);
  const onOther = rules.on('RUL-015', true);
  const onTpl = rules.on('RUL-016', true);
  const toggle = (k: typeof open) => (setErr(''), setOpen(open === k ? null : k));

  // keys while the cursor is in this section (STB keys)
  useEffect(() => {
    const host = ref.current?.closest('section, .card.section') as HTMLElement | null;
    if (!host || !editable) return;
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.shiftKey || e.altKey) return;
      const k = e.key.toLowerCase();
      const map: Record<string, typeof open> = { l: onPast ? 'past' : null, o: onOther ? 'patient' : null, t: onTpl ? 'template' : null, s: onTpl ? 'save' : null };
      if (!(k in map) || !map[k]) return;
      e.preventDefault();
      setOpen(map[k]);
    };
    host.addEventListener('keydown', onKey);
    return () => host.removeEventListener('keydown', onKey);
  }, [editable, onPast, onOther, onTpl]);

  const templates = useQuery({
    queryKey: ['templates', sectionKey],
    enabled: open === 'template',
    queryFn: () => api<{ templates: Template[] }>(`/api/templates?section=${encodeURIComponent(sectionKey)}`),
  });

  if (!bus || !editable || (!onPast && !onOther && !onTpl)) return null;

  const loadHere = (entries: ToolEntry[], mode: LoadMode, what: string) => {
    load(entries, mode);
    setOpen(null);
    setOther(null);
    say(`${title}: ${what} ${mode === 'add' ? 'added' : 'filled in'}. Check and press Save.`);
  };
  const applyTemplate = (tpl: Template, all: boolean, mode: LoadMode) => {
    const keys = all ? Object.keys(tpl.sections) : [sectionKey];
    let n = 0;
    for (const k of keys) {
      const hd: Handle | undefined = bus.handles.get(k);
      if (hd && tpl.sections[k]) (hd.load(tpl.sections[k]!, mode), n++);
    }
    void api(`/api/templates/${tpl.id}/used`, { method: 'POST' }).catch(() => undefined);
    setOpen(null);
    say(`Template "${tpl.name}" ${mode === 'add' ? 'added to' : 'filled'} ${n} section${n === 1 ? '' : 's'}. Check and press Save in each.`);
  };
  const filled = [...bus.handles.entries()].filter(([, h]) => h.get().some((e) => e.values.length));
  const saveTemplate = async () => {
    setErr('');
    const sections: Record<string, ToolEntry[]> = {};
    for (const k of ticks) {
      const h = bus.handles.get(k);
      const entries = h?.get().filter((e) => e.values.length) ?? [];
      if (entries.length) sections[k] = entries;
    }
    try {
      await api('/api/templates', { body: { name: name.trim(), sections, shared: !onlyMe } });
      void qc.invalidateQueries({ queryKey: ['templates'] });
      setOpen(null);
      setName('');
      say(`Saved as template "${name.trim()}" (${Object.keys(sections).length} section${Object.keys(sections).length === 1 ? '' : 's'}).`);
    } catch (e) {
      setErr(errorText(e));
    }
  };

  return (
    <span className="section-tools" ref={ref}>
      <span className="row tight">
        {onPast && (
          <button type="button" className={`tool ${open === 'past' ? 'on' : ''}`} title="Copy from a past visit (Ctrl+Shift+L)" onClick={() => toggle('past')}>
            ⟲ Past visit
          </button>
        )}
        {onOther && (
          <button type="button" className={`tool ${open === 'patient' ? 'on' : ''}`} title="Copy from another patient (Ctrl+Shift+O)" onClick={() => toggle('patient')}>
            ⇆ Other patient
          </button>
        )}
        {onTpl && (
          <>
            <button type="button" className={`tool ${open === 'template' ? 'on' : ''}`} title="Apply a template (Ctrl+Shift+T)" onClick={() => toggle('template')}>
              ▤ Template
            </button>
            <button type="button" className={`tool ${open === 'save' ? 'on' : ''}`} title="Save as template (Ctrl+Shift+S)" onClick={() => toggle('save')}>
              ＋ Save as template
            </button>
          </>
        )}
      </span>
      {open && (
        <div className="tool-pop" onKeyDown={(e) => e.key === 'Escape' && setOpen(null)}>
          <div className="row between">
            <strong>
              {open === 'past' && `Copy ${title.toLowerCase()} from a past visit`}
              {open === 'patient' && `Copy ${title.toLowerCase()} from another patient`}
              {open === 'template' && 'Apply a template'}
              {open === 'save' && 'Save as template'}
            </strong>
            <button type="button" className="link" onClick={() => setOpen(null)}>
              Close (Esc)
            </button>
          </div>
          {open === 'past' && <PastList patientId={bus.patientId} sectionKey={sectionKey} except={bus.visitId} onLoad={(e, m) => loadHere(e, m, 'past visit')} />}
          {open === 'patient' &&
            (other ? (
              <>
                <div className="small">
                  From <strong>{other.name}</strong>{' '}
                  <button type="button" className="link" onClick={() => setOther(null)}>
                    change
                  </button>
                </div>
                <PastList patientId={other.id} sectionKey={sectionKey} except={bus.visitId} onLoad={(e, m) => loadHere(e, m, `${other.name}'s`)} />
              </>
            ) : (
              <PatientFinder autoFocus placeholder="Find the patient: name, mobile or patient ID" onPick={(p) => setOther({ id: p.id, name: p.name })} />
            ))}
          {open === 'template' &&
            (templates.isLoading ? (
              <div className="muted small">Loading…</div>
            ) : !templates.data?.templates.length ? (
              <div className="muted small">No template fills this section yet. Fill a case paper, then "Save as template".</div>
            ) : (
              <ul className="tool-list">
                {templates.data.templates.map((tpl) => {
                  const others = Object.keys(tpl.sections).filter((k) => k !== sectionKey);
                  return (
                    <li key={tpl.id}>
                      <div>
                        <strong>{tpl.name}</strong> <span className="muted small">{tpl.shared ? 'clinic' : 'mine'} · used {tpl.useCount}</span>
                        <div className="small">{summary(tpl.sections[sectionKey] ?? [])}</div>
                        {others.length > 0 && <div className="muted small">Also fills: {others.map((k) => bus.handles.get(k)?.title ?? k).join(', ')}</div>}
                      </div>
                      <span className="col tight">
                        <span className="row tight">
                          <span className="small muted">This section</span>
                          <ReplaceAdd onPick={(m) => applyTemplate(tpl, false, m)} />
                        </span>
                        {others.length > 0 && (
                          <span className="row tight">
                            <span className="small muted">All {others.length + 1} sections</span>
                            <ReplaceAdd onPick={(m) => applyTemplate(tpl, true, m)} />
                          </span>
                        )}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ))}
          {open === 'save' && (
            <div className="col">
              <label>
                Template name (e.g. the disease)
                <input autoFocus value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && name.trim().length > 1 && void saveTemplate()} />
              </label>
              <div className="small">Sections to keep in it (what is on screen now, saved or not):</div>
              <div className="chips">
                {filled.map(([k, h]) => (
                  <label key={k} className={`chip ${ticks.has(k) ? 'on' : ''}`}>
                    <input
                      type="checkbox"
                      checked={ticks.has(k)}
                      onChange={(e) => {
                        const next = new Set(ticks);
                        if (e.target.checked) next.add(k);
                        else next.delete(k);
                        setTicks(next);
                      }}
                    />
                    {h.title}
                  </label>
                ))}
                {!filled.length && <span className="muted small">Nothing filled yet.</span>}
              </div>
              {rules.on('RUL-017', true) && (
                <label className="check small">
                  <input type="checkbox" checked={onlyMe} onChange={(e) => setOnlyMe(e.target.checked)} /> Only for me (not shared with the clinic)
                </label>
              )}
              <button type="button" className="primary" disabled={name.trim().length < 2 || ![...ticks].some((k) => filled.some(([f]) => f === k))} onClick={() => void saveTemplate()}>
                Save template
              </button>
            </div>
          )}
          {err && <p className="error">{err}</p>}
        </div>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------ visit lock (STB-05, RUL-020) */

/** Lock of the open visit: after RUL-020 hours a change needs a reason, given once with "Edit" and sent with each save. */
export type Lock = { locked: boolean; lockHours: number; reason: string | null; setReason: (r: string | null) => void };
export const LockContext = createContext<Lock>({ locked: false, lockHours: 0, reason: null, setReason: () => undefined });

/** Banner on a locked visit with the Edit button (asks for the reason once). */
export function LockBar() {
  const lock = useContext(LockContext);
  const [asking, setAsking] = useState(false);
  const [text, setText] = useState('');
  useEffect(() => {
    if (!lock.locked) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'e') (e.preventDefault(), setAsking(true));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lock.locked]);
  if (!lock.locked) return null;
  if (lock.reason)
    return (
      <div className="lock-bar open">
        Editing a locked visit. Reason: <em>{lock.reason}</em> (kept in the activity log with every change){' '}
        <button className="link" onClick={() => lock.setReason(null)}>
          Lock again
        </button>
      </div>
    );
  return (
    <div className="lock-bar">
      🔒 This visit was completed more than {lock.lockHours} hours ago and is locked.{' '}
      {asking ? (
        <span className="row tight">
          <input autoFocus placeholder="Why is it being changed?" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && text.trim().length >= 3 && lock.setReason(text.trim())} />
          <button className="primary" disabled={text.trim().length < 3} onClick={() => lock.setReason(text.trim())}>
            Edit
          </button>
          <button className="link" onClick={() => setAsking(false)}>
            Cancel
          </button>
        </span>
      ) : (
        <button onClick={() => setAsking(true)} title="Ctrl+Shift+E">
          ✎ Edit with a reason
        </button>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ undo (STB-07, RUL-018) */

type UndoOffer = { label: string; run: () => Promise<void>; until: number } | null;
let undoOffer: UndoOffer = null;
const undoListeners = new Set<() => void>();
const emitUndo = () => undoListeners.forEach((l) => l());

/** After a save, delete or cancel: offer Undo for 10 seconds (when RUL-018 is on; the caller checks). */
export function offerUndo(label: string, run: () => Promise<void>) {
  undoOffer = { label, run, until: Date.now() + 10_000 };
  emitUndo();
  setTimeout(() => {
    if (undoOffer && undoOffer.until <= Date.now()) (undoOffer = null), emitUndo();
  }, 10_100);
}

/** The Undo bar (bottom of the screen). Ctrl+Shift+Z also undoes. */
export function UndoToast() {
  const [, force] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const l = () => force((n) => n + 1);
    undoListeners.add(l);
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'z' && undoOffer) {
        e.preventDefault();
        void run();
      }
    };
    window.addEventListener('keydown', onKey);
    const tick = setInterval(() => undoOffer && force((n) => n + 1), 1000);
    return () => {
      undoListeners.delete(l);
      window.removeEventListener('keydown', onKey);
      clearInterval(tick);
    };
  }, []);
  const run = async () => {
    const o = undoOffer;
    if (!o) return;
    setBusy(true);
    try {
      await o.run();
      say(`Undone: ${o.label}`);
    } catch (e) {
      say(`Could not undo: ${errorText(e)}`);
    } finally {
      undoOffer = null;
      setBusy(false);
      emitUndo();
    }
  };
  if (!undoOffer) return null;
  const left = Math.max(0, Math.ceil((undoOffer.until - Date.now()) / 1000));
  return (
    <div className="undo-toast" role="status">
      {undoOffer.label}{' '}
      <button className="primary" disabled={busy} onClick={() => void run()}>
        Undo ({left})
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ drafts (RUL-019) */

const draftKey = (visitId: string, key: string) => `avc.draft.${visitId}.${key}`;

/**
 * Unsaved changes of a section kept on this PC while typing, and offered back when the case paper is opened again
 * (after a power cut, a closed tab or moving to another screen). Cleared on save or discard.
 */
export function useDraft<E extends { values: Val[] }>(visitId: string, key: string, entries: E[], dirty: boolean, restore: (entries: E[]) => void) {
  const rules = useRules();
  const on = rules.on('RUL-019', true);
  const [found, setFound] = useState<{ at: number; entries: E[] } | null>(null);
  const checked = useRef(false);
  useEffect(() => {
    if (!on || checked.current) return;
    checked.current = true;
    try {
      const raw = localStorage.getItem(draftKey(visitId, key));
      if (raw) setFound(JSON.parse(raw));
    } catch {
      /* a broken draft is ignored */
    }
  }, [on, visitId, key]);
  useEffect(() => {
    if (!on || !dirty) return;
    const t = setTimeout(() => localStorage.setItem(draftKey(visitId, key), JSON.stringify({ at: Date.now(), entries })), 600);
    return () => clearTimeout(t);
  }, [on, dirty, entries, visitId, key]);
  const clear = () => {
    localStorage.removeItem(draftKey(visitId, key));
    setFound(null);
  };
  return {
    found: on ? found : null,
    restore: () => {
      if (found) restore(found.entries);
      setFound(null);
    },
    clear,
  };
}

export function DraftBar({ draft }: { draft: { found: { at: number } | null; restore: () => void; clear: () => void } }) {
  if (!draft.found) return null;
  return (
    <div className="draft-bar">
      Unsaved changes from {new Date(draft.found.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} were kept on this PC.{' '}
      <button className="primary" onClick={draft.restore}>
        Bring back
      </button>{' '}
      <button className="link" onClick={draft.clear}>
        Discard
      </button>
    </div>
  );
}
