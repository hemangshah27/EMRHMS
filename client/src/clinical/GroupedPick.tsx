import { useEffect, useRef, useState } from 'react';
import { labelOf, type Opt } from '../lists';

export type OptionGroup = { code: string; field: string; group: string; many: boolean; options: string[] };

/**
 * Options of one field shown in separate groups with a thin line between them (masters "Option
 * groups"): e.g. complaint severity = Severity (one) | Grade 1+ to 4+ (one) | Course (one) |
 * Location (several). Picking in a one-group replaces that group's earlier pick only.
 * Fewer clicks (user rule): point at the box and turn the mouse wheel: the list opens and the wheel
 * moves a highlight through the options; a click on the box or Enter picks the highlighted one.
 * Keyboard: Enter / ↓ opens, ↑ ↓ move, Enter picks, Esc closes.
 */
export function GroupedPick({ opts, groups, picked, onChange, disabled, single, hint }: { opts: Opt[]; groups: OptionGroup[]; picked: string[]; onChange: (codes: string[]) => void; disabled?: boolean; single?: boolean; hint?: string }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(-1);
  const box = useRef<HTMLSpanElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const inGroup = new Set(groups.flatMap((g) => g.options));
  const rest = opts.filter((o) => !inGroup.has(o.code));
  const all: OptionGroup[] = [...groups.map((g) => ({ ...g, options: g.options.filter((c) => opts.some((o) => o.code === c) || picked.includes(c)) })), ...(rest.length ? [{ code: 'other', field: '', group: 'Other', many: false, options: rest.map((o) => o.code) }] : [])].filter((g) => g.options.length);
  // every chip in screen order, for the wheel and the arrow keys
  const flat = all.flatMap((g) => g.options.map((c) => ({ g, c })));
  const toggle = (shown: OptionGroup, c: string) => {
    if (picked.includes(c)) return onChange(picked.filter((x) => x !== c));
    // a "Common in ..." group on top (specialty defaults) repeats options: pick by the option's own group rule
    const g = shown.code.startsWith('first-') ? (all.find((x) => !x.code.startsWith('first-') && x.options.includes(c)) ?? shown) : shown;
    if (single) {
      setOpen(false);
      return onChange([c]);
    }
    onChange(g.many ? [...picked, c] : [...picked.filter((x) => !g.options.includes(x)), c]);
  };
  const move = (dir: number) => {
    if (!flat.length) return;
    setOpen(true);
    setHi((h) => {
      // start from the picked value when there is one
      const from = h < 0 ? flat.findIndex((x) => picked.includes(x.c)) : h;
      return from < 0 ? (dir > 0 ? 0 : flat.length - 1) : Math.min(flat.length - 1, Math.max(0, from + dir));
    });
  };
  const live = useRef({ move, disabled });
  live.current = { move, disabled };
  useEffect(() => {
    const el = btn.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (live.current.disabled || e.deltaY === 0) return;
      e.preventDefault();
      if (document.activeElement !== el) el.focus({ preventScroll: true });
      live.current.move(e.deltaY > 0 ? 1 : -1);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  useEffect(() => {
    if (open && hi >= 0) box.current?.querySelector('.chip.hi')?.scrollIntoView({ block: 'nearest' });
  }, [open, hi]);
  useEffect(() => {
    if (!open) setHi(-1);
  }, [open]);
  const pickHi = () => {
    const x = flat[hi];
    if (x) toggle(x.g, x.c);
  };
  return (
    <span
      className="grouped-pick"
      ref={box}
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget as Node | null)) setOpen(false);
      }}
    >
      <button
        type="button"
        ref={btn}
        className="grouped-value"
        disabled={disabled}
        onClick={() => (open && hi >= 0 ? pickHi() : setOpen(!open))}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && open) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(false);
          } else if (open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault();
            e.stopPropagation();
            move(e.key === 'ArrowDown' ? 1 : -1);
          } else if (e.key === 'Enter' && open && hi >= 0) {
            e.preventDefault();
            e.stopPropagation();
            pickHi();
          } else if (e.key === 'Enter' && !open && !picked.length) {
            e.preventDefault();
            e.stopPropagation();
            setOpen(true);
          }
        }}
      >
        {picked.length ? picked.map((c) => labelOf(c)).join(', ') : <span className="muted">{hint ?? 'pick…'}</span>}
      </button>
      {open && !disabled && (
        <span className="grouped-pop">
          {all.map((g) => (
            <span key={g.code} className="grouped-group">
              <span className="grouped-label">
                {g.group} {!single && <span className="muted">({g.many ? 'one or more' : 'one'})</span>}
              </span>
              <span className="chips">
                {g.options.map((c) => {
                  const i = flat.findIndex((x) => x.g === g && x.c === c);
                  return (
                    <button type="button" tabIndex={-1} key={c} className={`chip ${picked.includes(c) ? 'on' : ''} ${i === hi ? 'hi' : ''}`} onMouseEnter={() => setHi(i)} onClick={() => toggle(g, c)}>
                      {labelOf(c)}
                    </button>
                  );
                })}
              </span>
            </span>
          ))}
          <span className="grouped-help muted small">Wheel or ↑ ↓ to move · click or Enter to pick · Esc to close</span>
        </span>
      )}
    </span>
  );
}
