import { useEffect, useRef, useState } from 'react';
import { labelOf, type Opt } from '../lists';

export type OptionGroup = { code: string; field: string; group: string; many: boolean; options: string[] };

/**
 * Options of one field shown in separate groups with a thin line between them (masters "Option
 * groups"): e.g. complaint severity = Severity (one) | Grade 1+ to 4+ (one) | Course (one) |
 * Location (several). Picking in a one-group replaces that group's earlier pick only.
 */
export function GroupedPick({ opts, groups, picked, onChange, disabled, single, hint }: { opts: Opt[]; groups: OptionGroup[]; picked: string[]; onChange: (codes: string[]) => void; disabled?: boolean; single?: boolean; hint?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const close = (e: MouseEvent) => box.current && !box.current.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const inGroup = new Set(groups.flatMap((g) => g.options));
  const rest = opts.filter((o) => !inGroup.has(o.code));
  const all: OptionGroup[] = [...groups.map((g) => ({ ...g, options: g.options.filter((c) => opts.some((o) => o.code === c) || picked.includes(c)) })), ...(rest.length ? [{ code: 'other', field: '', group: 'Other', many: false, options: rest.map((o) => o.code) }] : [])].filter((g) => g.options.length);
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
  return (
    <span className="grouped-pick" ref={box}>
      <button type="button" className="grouped-value" disabled={disabled} onClick={() => setOpen(!open)}>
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
                {g.options.map((c) => (
                  <button type="button" key={c} className={`chip ${picked.includes(c) ? 'on' : ''}`} onClick={() => toggle(g, c)}>
                    {labelOf(c)}
                  </button>
                ))}
              </span>
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
