/**
 * Fewer clicks (user rule, 16 Dec 2026): point at a drop-down or a date / time box and it is ready;
 * the mouse wheel steps through the values; Enter (or Tab) confirms and moves to the next box.
 * Everything also works from the keyboard alone: Tab / Shift+Tab, arrow keys, Enter.
 */
let lastWheelAt = 0;
/** A value changed by the wheel in the last moment (screens that move on after a pick wait for Enter instead). */
export const changedByWheel = () => Date.now() - lastWheelAt < 600;

const WHEEL_TARGET = 'select:not([disabled]):not([multiple]), input[type=date]:not([disabled]):not([readonly])';
/** Pointing makes these ready too: grouped picks (Site, Since, Frequency, Severity) and small number boxes run their own wheel. */
const HOVER_TARGET = `${WHEEL_TARGET}, button.grouped-value:not([disabled]), input.since-num:not([disabled]), input.numbox.wheel:not([disabled])`;
const TYPING = 'input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=date]), textarea, [contenteditable=true]';
const TABBABLE = 'input:not([disabled]):not([type=hidden]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]):not([tabindex="-1"]), a[href]';

function setNative(el: HTMLInputElement | HTMLSelectElement, value: string, event: 'change' | 'input') {
  const proto = el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, value);
  el.dispatchEvent(new Event(event, { bubbles: true }));
}

function stepSelect(el: HTMLSelectElement, dir: number) {
  const opts = Array.from(el.options);
  let i = el.selectedIndex;
  for (let n = 0; n < opts.length; n++) {
    i += dir;
    if (i < 0 || i >= opts.length) return;
    if (!opts[i]!.disabled) break;
  }
  if (i === el.selectedIndex || i < 0 || i >= opts.length) return;
  setNative(el, opts[i]!.value, 'change');
}

/** Dates by part (RUL-088, user 17 Dec 2026): the wheel changes only the day, month or year under the pointer. */
let dateParts = true;
export function setDatePartsRule(on: boolean) {
  dateParts = on;
}

type Part = 'day' | 'month' | 'year';
type Piece = { part: Part | 'sep'; text: string };
const iso = (y: number, m: number, d: number) => `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const daysIn = (y: number, m: number) => new Date(y, m, 0).getDate();
const todayIso = () => {
  const t = new Date();
  return iso(t.getFullYear(), t.getMonth() + 1, t.getDate());
};

/** The browser shows a date box in its own order (dd/mm/yyyy in India, mm/dd/yyyy in the US): find the order. */
let order: Piece[] | null = null;
function dateOrder(): Piece[] {
  if (order) return order;
  try {
    const parts = new Intl.DateTimeFormat(navigator.language || 'en-IN', { day: '2-digit', month: '2-digit', year: 'numeric' }).formatToParts(new Date(2026, 10, 22));
    order = parts.map((p) => (p.type === 'day' || p.type === 'month' ? { part: p.type, text: '00' } : p.type === 'year' ? { part: 'year', text: '0000' } : { part: 'sep', text: p.value }));
  } catch {
    order = [
      { part: 'day', text: '00' },
      { part: 'sep', text: '/' },
      { part: 'month', text: '00' },
      { part: 'sep', text: '/' },
      { part: 'year', text: '0000' },
    ];
  }
  return order;
}

let measure: CanvasRenderingContext2D | null = null;
/** Which part of the date box the pointer is over, from the text widths in the box's own font. */
export function datePartAt(el: HTMLInputElement, clientX: number): Part {
  const cs = getComputedStyle(el);
  const box = el.getBoundingClientRect();
  let x = clientX - box.left - parseFloat(cs.borderLeftWidth || '0') - parseFloat(cs.paddingLeft || '0');
  const pieces = dateOrder();
  measure ??= document.createElement('canvas').getContext('2d');
  let last: Part = 'day';
  if (!measure) return last;
  measure.font = cs.font || `${cs.fontSize} ${cs.fontFamily}`;
  for (const p of pieces) {
    // the browser leaves a little room on each side of a part
    const w = measure.measureText(p.text).width + (p.part === 'sep' ? 0 : 4);
    if (p.part !== 'sep') last = p.part;
    if (x < w) return last;
    x -= w;
  }
  return last;
}

/** Steps one part of a date, the way the browser's own up / down keys do: the other parts stay as they are. */
export function stepDatePart(value: string, part: Part | 'whole', dir: number): string {
  const [y0, m0, d0] = (value || todayIso()).split('-').map(Number) as [number, number, number];
  let y = y0, m = m0, d = d0;
  if (part === 'whole') {
    const t = new Date(y, m - 1, d + dir);
    return iso(t.getFullYear(), t.getMonth() + 1, t.getDate());
  }
  if (part === 'day') d = ((d - 1 + dir + daysIn(y, m)) % daysIn(y, m)) + 1;
  else if (part === 'month') m = ((m - 1 + dir + 12) % 12) + 1;
  else y = Math.max(1, y + dir);
  d = Math.min(d, daysIn(y, m));
  return iso(y, m, d);
}

function stepDate(el: HTMLInputElement, dir: number, clientX: number) {
  const next = el.value ? stepDatePart(el.value, dateParts ? datePartAt(el, clientX) : 'whole', dir) : todayIso();
  if ((el.min && next < el.min) || (el.max && next > el.max)) return;
  setNative(el, next, 'input');
}

function nextTabbable(from: HTMLElement, back = false) {
  const all = Array.from(document.querySelectorAll<HTMLElement>(TABBABLE)).filter((e) => e.offsetParent !== null);
  const i = all.indexOf(from);
  return all[i + (back ? -1 : 1)];
}

export function installFewerClicks() {
  if ((window as unknown as { __avcWheel?: boolean }).__avcWheel) return;
  (window as unknown as { __avcWheel?: boolean }).__avcWheel = true;

  document.addEventListener(
    'wheel',
    (e) => {
      const el = (e.target as Element | null)?.closest?.(WHEEL_TARGET) as HTMLSelectElement | HTMLInputElement | null;
      if (!el || e.deltaY === 0) return;
      e.preventDefault();
      if (document.activeElement !== el) el.focus({ preventScroll: true });
      lastWheelAt = Date.now();
      const dir = e.deltaY > 0 ? 1 : -1;
      if (el instanceof HTMLSelectElement) stepSelect(el, dir);
      else stepDate(el, dir, e.clientX);
    },
    { passive: false },
  );

  // pointing at a drop-down or date box makes it ready, unless the person is typing somewhere
  // (only with a mouse: on a phone or tablet a touch must not jump the focus or open the keyboard)
  const mouse = window.matchMedia?.('(hover: hover) and (pointer: fine)');
  document.addEventListener('mouseover', (e) => {
    if (mouse && !mouse.matches) return;
    const el = (e.target as Element | null)?.closest?.(HOVER_TARGET) as HTMLElement | null;
    if (!el || document.activeElement === el) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && active.matches(TYPING) && (active as HTMLInputElement).value) return;
    el.focus({ preventScroll: true });
  });

  // Enter on a drop-down confirms it and moves on (screens with their own Enter handling go first).
  // In a form marked data-enter-next (the always-open forms) Enter in a text box or tick box also moves on
  // instead of sending the form; Enter on the form's button sends it.
  // Up / down in a date box: the browser changes only the part with the cursor (day, month or year).
  // An empty box would get only that part, so it starts from today instead. With RUL-088 off the whole date moves a day.
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || e.altKey || e.ctrlKey) return;
    const el = e.target as HTMLElement;
    if (!(el instanceof HTMLInputElement) || el.type !== 'date' || el.readOnly || el.disabled) return;
    if (el.value && dateParts) return;
    e.preventDefault();
    const next = el.value ? stepDatePart(el.value, 'whole', e.key === 'ArrowUp' ? 1 : -1) : todayIso();
    if ((el.min && next < el.min) || (el.max && next > el.max)) return;
    setNative(el, next, 'input');
  });

  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.key !== 'Enter' || e.altKey || e.ctrlKey) return;
    const el = e.target as HTMLElement;
    if (el instanceof HTMLInputElement && el.type !== 'date' && el.closest('[data-enter-next]') && !el.closest('[data-own-enter]')) {
      const next = nextTabbable(el, e.shiftKey);
      e.preventDefault();
      next?.focus();
      return;
    }
    if (!(el instanceof HTMLSelectElement) && !(el instanceof HTMLInputElement && el.type === 'date')) return;
    const next = nextTabbable(el, e.shiftKey);
    if (next) {
      e.preventDefault();
      next.focus();
    }
  });
}
