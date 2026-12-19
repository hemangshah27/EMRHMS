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

const outside = (v: string, r: ValueRange) => {
  if (!v.trim()) return false;
  const n = Number(v);
  return !Number.isFinite(n) || n < r.from || n > r.to;
};

/** One number box: the mouse wheel and the Up / Down keys move it in the range's steps. */
function OneBox({ value, onChange, range, disabled, warn, hint, label }: { value: string; onChange: (v: string) => void; range: ValueRange; disabled?: boolean; warn?: boolean; hint: string; label?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  const latest = useRef(value);
  latest.current = value;
  useEffect(() => {
    const el = ref.current;
    if (!el || disabled) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      onChange(wheelStep(latest.current, range, e.deltaY < 0));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [disabled, range, onChange]);
  return (
    <input
      ref={ref}
      className={`numbox wheel ${outside(value, range) ? 'bad' : warn ? 'warn' : ''}`}
      disabled={disabled}
      aria-label={label}
      aria-description={hint}
      placeholder={range.normal != null ? String(range.normal) : ''}
      inputMode="decimal"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        e.stopPropagation();
        onChange(wheelStep(latest.current, range, e.key === 'ArrowUp'));
      }}
    />
  );
}

/**
 * A number box for vitals (masters CORE "Value ranges"): hovering shows the usual range and the
 * start value; the mouse wheel or the Up / Down keys move the value in the allowed steps, starting
 * from the start value. Nothing is filled in until the user types, scrolls or presses a key, so an
 * untouched box saves nothing. Blood pressure has two ranges and shows two boxes, systolic / diastolic,
 * each changed on its own (user 17 Dec 2026); the value is still saved as "120/80".
 */
export function WheelInput({
  value,
  onChange,
  ranges,
  disabled,
  warn,
  note,
}: {
  value: string;
  onChange: (v: string) => void;
  ranges: ValueRange[];
  disabled?: boolean;
  /** outside the usual range for this patient (amber); one flag per box for blood pressure */
  warn?: boolean | boolean[];
  /** extra hover line, e.g. the chart the range comes from */
  note?: string;
}) {
  const [hover, setHover] = useState(false);
  if (!ranges.length) return <input className="numbox" disabled={disabled} inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} />;
  const hint =
    ranges.map((x) => `${x.name}: usual ${x.usual ?? `${x.from} to ${x.to}`}${x.unit && /\d$/.test(x.usual ?? String(x.to)) ? ` ${x.unit}` : ''}${x.normal != null ? `, start ${x.normal}` : ''}`).join('\n') +
    (note ? `\n${note}` : '') +
    '\nMouse wheel or Up / Down keys change it in steps';
  const warnAt = (i: number) => (Array.isArray(warn) ? !!warn[i] : !!warn);
  const parts = value.split('/');
  const two = ranges.length === 2;
  const setPart = (i: number, v: string) => {
    const next = [parts[0] ?? '', parts[1] ?? ''];
    next[i] = v.replace('/', '');
    // systolic alone saves as a plain number; diastolic alone waits for the systolic
    onChange(next[1] ? `${next[0]}/${next[1]}` : (next[0] ?? ''));
  };
  return (
    <span className="wheel-wrap" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      {two ? (
        <span className="wheel-pair">
          <OneBox value={parts[0] ?? ''} onChange={(v) => setPart(0, v)} range={ranges[0]!} disabled={disabled} warn={warnAt(0)} hint={hint} label={ranges[0]!.name} />
          <span className="slash">/</span>
          <OneBox value={parts[1] ?? ''} onChange={(v) => setPart(1, v)} range={ranges[1]!} disabled={disabled} warn={warnAt(1)} hint={hint} label={ranges[1]!.name} />
        </span>
      ) : (
        <OneBox value={value} onChange={onChange} range={ranges[0]!} disabled={disabled} warn={warnAt(0)} hint={hint} />
      )}
      {hover && !disabled && (
        <span className="wheel-hint" role="tooltip">
          {hint.split('\n').map((l, i, all) => (
            <span key={i} className={i === all.length - 1 ? 'muted' : ''}>
              {l}
            </span>
          ))}
        </span>
      )}
    </span>
  );
}
