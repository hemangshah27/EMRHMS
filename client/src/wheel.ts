/**
 * Fewer clicks (user rule, 16 Dec 2026): point at a drop-down or a date / time box and it is ready;
 * the mouse wheel steps through the values; Enter (or Tab) confirms and moves to the next box.
 * Everything also works from the keyboard alone: Tab / Shift+Tab, arrow keys, Enter.
 */
let lastWheelAt = 0;
/** A value changed by the wheel in the last moment (screens that move on after a pick wait for Enter instead). */
export const changedByWheel = () => Date.now() - lastWheelAt < 600;

const WHEEL_TARGET = 'select:not([disabled]):not([multiple]), input[type=date]:not([disabled]):not([readonly])';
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

function stepDate(el: HTMLInputElement, dir: number) {
  const base = el.value ? new Date(`${el.value}T00:00:00`) : new Date();
  base.setDate(base.getDate() + dir);
  const iso = `${base.getFullYear()}-${String(base.getMonth() + 1).padStart(2, '0')}-${String(base.getDate()).padStart(2, '0')}`;
  if ((el.min && iso < el.min) || (el.max && iso > el.max)) return;
  setNative(el, iso, 'input');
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
      else stepDate(el, dir);
    },
    { passive: false },
  );

  // pointing at a drop-down or date box makes it ready, unless the person is typing somewhere
  // (only with a mouse: on a phone or tablet a touch must not jump the focus or open the keyboard)
  const mouse = window.matchMedia?.('(hover: hover) and (pointer: fine)');
  document.addEventListener('mouseover', (e) => {
    if (mouse && !mouse.matches) return;
    const el = (e.target as Element | null)?.closest?.(WHEEL_TARGET) as HTMLElement | null;
    if (!el || document.activeElement === el) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && active !== document.body && active.matches(TYPING) && (active as HTMLInputElement).value) return;
    el.focus({ preventScroll: true });
  });

  // Enter on a drop-down confirms it and moves on (screens with their own Enter handling go first).
  // In a form marked data-enter-next (the always-open forms) Enter in a text box or tick box also moves on
  // instead of sending the form; Enter on the form's button sends it.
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
