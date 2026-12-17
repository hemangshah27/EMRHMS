import { useEffect, useRef, useState } from 'react';

export type ValueRange = { from: number; to: number; step: number; unit: string | null; usual: string | null; normal: number | null; name: string };

const decimals = (step: number) => (String(step).split('.')[1] ?? '').length;
const clamp = (n: number, r: ValueRange) => Math.min(r.to, Math.max(r.from, n));
const fmt = (n: number, r: ValueRange) => n.toFixed(decimals(r.step));

/** Next value one wheel notch up or down, starting from the normal value when the box is empty. */
export function wheelStep(current: string, r: ValueRange, up: boolean): string {
  const n = Number(current);
  // No start value known (e.g. weight with no age): the wheel waits for a typed value instead of jumping to a limit.
  if (current.trim() === '' || !Number.isFinite(n)) return r.normal != null ? fmt(r.normal, r) : current;
  return fmt(clamp(Math.round((n + (up ? r.step : -r.step)) / r.step) * r.step, r), r);
}

/**
 * A number box for vitals (masters CORE "Value ranges"): hovering shows the usual range and the
 * normal value; the mouse wheel moves the value in the allowed steps, starting from the normal
 * value. Nothing is filled in until the user types or scrolls, so an untouched box saves nothing.
 * Blood pressure has two ranges: wheel = systolic, Shift + wheel = diastolic.
 */
export function WheelInput({ value, onChange, ranges, disabled, warn, note }: { value: string; onChange: (v: string) => void; ranges: ValueRange[]; disabled?: boolean; /** outside the usual range for this patient (amber) */ warn?: boolean; /** extra hover line, e.g. the chart the range comes from */ note?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const [hover, setHover] = useState(false);
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    const el = ref.current;
    if (!el || disabled || !ranges.length) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const up = e.deltaY < 0;
      if (ranges.length === 2) {
        const [sys = '', dia = ''] = latest.current.split('/');
        const next = e.shiftKey ? `${sys || fmt(ranges[0]!.normal ?? ranges[0]!.from, ranges[0]!)}/${wheelStep(dia, ranges[1]!, up)}` : `${wheelStep(sys, ranges[0]!, up)}/${dia || fmt(ranges[1]!.normal ?? ranges[1]!.from, ranges[1]!)}`;
        onChange(next);
      } else onChange(wheelStep(latest.current, ranges[0]!, up));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [disabled, ranges, onChange]);
  const r = ranges[0];
  const hint = ranges.length
    ? ranges.map((x) => `${x.name}: usual ${x.usual ?? `${x.from} to ${x.to}`}${x.unit && /\d$/.test(x.usual ?? String(x.to)) ? ` ${x.unit}` : ''}${x.normal != null ? `, start ${x.normal}` : ''}`).join('\n') + (note ? `\n${note}` : '') + '\nScroll the mouse wheel to change in steps' + (ranges.length === 2 ? ' (Shift + wheel: diastolic)' : '')
    : '';
  const placeholder = ranges.length === 2 ? `${ranges[0]!.normal ?? ''}/${ranges[1]!.normal ?? ''}` : r?.normal != null ? String(r.normal) : '';
  const bad = (() => {
    if (!value.trim() || !ranges.length) return false;
    const parts = value.split('/');
    return ranges.some((x, i) => {
      const n = Number(parts[i]);
      return parts[i] != null && parts[i] !== '' && (!Number.isFinite(n) || n < x.from || n > x.to);
    });
  })();
  return (
    <span className="wheel-wrap" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <input ref={ref} className={`numbox wheel ${bad ? 'bad' : warn ? 'warn' : ''}`} disabled={disabled} aria-description={hint} placeholder={placeholder} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />
      {hover && hint && !disabled && (
        <span className="wheel-hint" role="tooltip">
          {hint.split('\n').map((l, i) => (
            <span key={i} className={i === hint.split('\n').length - 1 ? 'muted' : ''}>
              {l}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
