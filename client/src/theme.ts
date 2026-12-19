import { useSyncExternalStore } from 'react';
import { api } from './api';

/**
 * Colour ribbons and themes (Z8 My display, user request 18 Dec 2026).
 *
 *  - Every screen belongs to a page group with its own colour (the "page colour"): the top ribbon,
 *    the sub-page ribbon, the patient ribbon and the soft section tints all follow it, so a glance
 *    tells which part of the software is open.
 *  - A theme picks how those colours look (colour by page, softer, one colour, dark).
 *  - On a dark theme, a bright font colour can be put on all text, headings and labels only,
 *    the ribbons only, or the boxes (sections) only.
 *
 * Saved on this computer for each user (browser storage), so a shared desk PC keeps each person's choice.
 * Every part has its own on/off tick on Z8.
 */

export type GroupId = 'home' | 'desk' | 'clinic' | 'billing' | 'reports' | 'admin';

export type Group = { id: GroupId; name: string; hue: number; sat: number };

/** Page groups by screen code. Hues follow the naming guide colours where there is one (eye orange, CORE teal). */
export const GROUPS: Record<GroupId, Group> = {
  home: { id: 'home', name: 'Home', hue: 192, sat: 72 },
  desk: { id: 'desk', name: 'Front desk', hue: 214, sat: 70 },
  clinic: { id: 'clinic', name: 'Clinical', hue: 22, sat: 78 },
  billing: { id: 'billing', name: 'Billing', hue: 152, sat: 56 },
  reports: { id: 'reports', name: 'Reports', hue: 268, sat: 52 },
  admin: { id: 'admin', name: 'Admin and settings', hue: 222, sat: 22 },
};

const GROUP_OF_CODE: Record<string, GroupId> = {
  H1: 'home',
  R1: 'desk',
  R2: 'desk',
  R3: 'desk',
  R7: 'desk',
  O1: 'clinic',
  O7: 'clinic',
  B3: 'clinic',
  B1: 'billing',
  G2: 'reports',
  Z2: 'admin',
  Z3: 'admin',
  Z4: 'admin',
  Z5: 'admin',
  Z6: 'admin',
  Z7: 'admin',
  Z8: 'admin',
};

export function groupOf(code: string | undefined | null): Group {
  return GROUPS[GROUP_OF_CODE[code ?? ''] ?? 'home'];
}

export type ThemeId = 'classic' | 'soft' | 'teal' | 'blue' | 'green' | 'maroon' | 'cbsafe' | 'dark' | 'black' | 'nightot';

export type Theme = {
  id: ThemeId;
  name: string;
  note: string;
  dark: boolean;
  /** One hue for every page; empty = colour by page. */
  hue?: number;
  sat?: number;
  /** Multiplies the page saturation (softer themes). */
  satScale?: number;
  /** Own colour per page group (colour-blind safe set). */
  groups?: Partial<Record<GroupId, [number, number]>>;
};

// Okabe-Ito colours, told apart with the common kinds of colour blindness: blue, reddish purple,
// vermillion, bluish green, orange; admin grey.
const OKABE_ITO: Partial<Record<GroupId, [number, number]>> = {
  home: [202, 100],
  desk: [327, 42],
  clinic: [26, 100],
  billing: [164, 100],
  reports: [41, 100],
  admin: [210, 10],
};

export const THEMES: Theme[] = [
  { id: 'classic', name: 'Light', note: 'Colour by page: each part of the software has its own colour (default)', dark: false },
  { id: 'soft', name: 'Soft', note: 'Same page colours, calmer and lighter', dark: false, satScale: 0.55 },
  { id: 'cbsafe', name: 'Colour-blind safe', note: 'Page colours that stay apart with red-green colour blindness', dark: false, groups: OKABE_ITO },
  { id: 'teal', name: 'Teal', note: 'One colour on every page', dark: false, hue: 197, sat: 80 },
  { id: 'blue', name: 'Blue', note: 'One colour on every page', dark: false, hue: 218, sat: 72 },
  { id: 'green', name: 'Green', note: 'One colour on every page', dark: false, hue: 150, sat: 50 },
  { id: 'maroon', name: 'Maroon', note: 'One colour on every page', dark: false, hue: 345, sat: 55 },
  { id: 'dark', name: 'Dark', note: 'Dark screen, ribbons keep the page colours', dark: true },
  { id: 'black', name: 'High contrast', note: 'Black screen, white text, strong ribbons', dark: true, satScale: 0.9 },
  { id: 'nightot', name: 'Night OT', note: 'Very dim, warm red-amber: keeps eyes used to a dark theatre or dark room', dark: true, hue: 8, sat: 55 },
];

export const DAY_NIGHT = [
  { id: 'off', name: 'Off', note: 'Always the theme picked above' },
  { id: 'clock', name: 'By the clock', note: 'Dark between the times below' },
  { id: 'windows', name: 'With Windows', note: 'Follows the Windows (or phone) light / dark setting' },
] as const;
export type DayNight = (typeof DAY_NIGHT)[number]['id'];

/** Desks: set per computer on Z8, so staff on a shared PC see where they are signed in. */
export const DESKS: { id: string; name: string; hue: number }[] = [
  { id: '', name: 'Not set', hue: -1 },
  { id: 'reception', name: 'Reception', hue: 205 },
  { id: 'optometry', name: 'Optometry', hue: 176 },
  { id: 'doctor', name: 'Doctor', hue: 22 },
  { id: 'billing', name: 'Billing and cash', hue: 145 },
  { id: 'pharmacy', name: 'Pharmacy', hue: 95 },
  { id: 'ot', name: 'OT and procedures', hue: 350 },
  { id: 'counselling', name: 'Counselling', hue: 285 },
  { id: 'optical', name: 'Optical shop', hue: 48 },
];

export type FontScope = 'off' | 'all' | 'partial' | 'ribbon' | 'boxes';

export const FONT_SCOPES: { id: FontScope; name: string; note: string }[] = [
  { id: 'off', name: 'Off', note: 'Normal light text' },
  { id: 'all', name: 'All', note: 'Every text on the screen' },
  { id: 'partial', name: 'Partial', note: 'Headings, labels and table heads only' },
  { id: 'ribbon', name: 'Ribbons only', note: 'Top ribbon, sub-page ribbon and patient ribbon' },
  { id: 'boxes', name: 'Boxes and sections', note: 'Text inside every box (section) on the screen' },
];

export const FONT_COLOURS: { id: string; name: string; hex: string }[] = [
  { id: 'white', name: 'Bright white', hex: '#ffffff' },
  { id: 'yellow', name: 'Yellow', hex: '#ffe066' },
  { id: 'cyan', name: 'Cyan', hex: '#7fe3ff' },
  { id: 'green', name: 'Light green', hex: '#a9f5a0' },
  { id: 'amber', name: 'Amber', hex: '#ffc078' },
  { id: 'pink', name: 'Pink', hex: '#ffb3d9' },
];

export type DisplayPrefs = {
  theme: ThemeId;
  /** Top ribbon and sub-page ribbon in the page colour (off = plain white bar as before). */
  ribbons: boolean;
  /** Fixed patient ribbon on patient screens. */
  patientRibbon: boolean;
  /** Soft, distinct background tint on each box (section) of a screen. */
  sectionTints: boolean;
  /** Dark themes: bright font colour and where it goes. */
  fontScope: FontScope;
  fontColour: string;
  /** Status tags on the patient ribbon (allergy, diabetic, dues, post-op). */
  statusTags: boolean;
  /** Dark theme by the clock or with Windows; Ctrl+Alt+N flips. */
  dayNight: DayNight;
  nightFrom: string;
  dayFrom: string;
  nightTheme: ThemeId;
  /** Screens pinned on the top ribbon (paths); empty = all screens. The rest go under "More". */
  pinned: string[];
  /** Small numbers on ribbon items: patients waiting, visits to bill and bills unpaid. */
  badges: boolean;
  /** Up to three patients kept open as tabs under the ribbon. */
  patientTabs: boolean;
  /** Patient ribbon shrinks to one thin line when the page scrolls. */
  compactScroll: boolean;
  /** Queue side box on patient screens; open or folded; only my patients. */
  queueBox: boolean;
  queueBoxOpen: boolean;
  queueMine: boolean;
};

export const DEFAULT_PREFS: DisplayPrefs = {
  theme: 'classic',
  ribbons: true,
  patientRibbon: true,
  sectionTints: true,
  fontScope: 'off',
  fontColour: 'yellow',
  statusTags: true,
  dayNight: 'off',
  nightFrom: '19:00',
  dayFrom: '07:00',
  nightTheme: 'dark',
  pinned: [],
  badges: true,
  patientTabs: true,
  compactScroll: true,
  queueBox: true,
  queueBoxOpen: true,
  queueMine: false,
};

// ------------------------------------------------------------------ store (per user, this computer)

let userId = '';
let prefs: DisplayPrefs = DEFAULT_PREFS;
const listeners = new Set<() => void>();
const keyOf = (id: string) => `avc.display.${id || 'anon'}`;

function read(id: string): DisplayPrefs {
  try {
    const raw = localStorage.getItem(keyOf(id));
    return raw ? clean(JSON.parse(raw) as Partial<DisplayPrefs>) : DEFAULT_PREFS;
  } catch {
    return DEFAULT_PREFS;
  }
}

function clean(saved: Partial<DisplayPrefs>): DisplayPrefs {
  {
    const p = { ...DEFAULT_PREFS, ...saved };
    if (!THEMES.some((t) => t.id === p.theme)) p.theme = DEFAULT_PREFS.theme;
    if (!FONT_SCOPES.some((s) => s.id === p.fontScope)) p.fontScope = 'off';
    if (!FONT_COLOURS.some((c) => c.id === p.fontColour)) p.fontColour = DEFAULT_PREFS.fontColour;
    if (!DAY_NIGHT.some((d) => d.id === p.dayNight)) p.dayNight = 'off';
    if (!Array.isArray(p.pinned) || p.pinned.some((x) => typeof x !== 'string')) p.pinned = [];
    if (!THEMES.some((t) => t.id === p.nightTheme && t.dark)) p.nightTheme = 'dark';
    return p;
  }
}

/** Load the signed-in user's display choice (called by the shell). */
export function useDisplayUser(id: string) {
  if (id !== userId) {
    userId = id;
    prefs = read(id);
    flip = false;
    void loadDisplayFromServer(id);
  }
}

// ------------------------------------------------------------------ desk (per computer, not per user)

const DESK_KEY = 'avc.desk';
let desk = (() => {
  try {
    return localStorage.getItem(DESK_KEY) ?? '';
  } catch {
    return '';
  }
})();
export function setDesk(id: string) {
  desk = id;
  try {
    if (id) localStorage.setItem(DESK_KEY, id);
    else localStorage.removeItem(DESK_KEY);
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}
export function useDesk() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => desk,
  );
}

// ------------------------------------------------------------------ day and night

let flip = false;
/** Ctrl+Alt+N: day <-> night for now (until sign-out). */
export function flipDayNight() {
  flip = !flip;
  listeners.forEach((l) => l());
}
export function useFlip() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => flip,
  );
}

const minutes = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Is it night now by the user's day / night choice (before the flip key)? */
export function isNightNow(p: DisplayPrefs, now: Date, windowsDark: boolean): boolean {
  if (p.dayNight === 'windows') return windowsDark;
  if (p.dayNight !== 'clock') return false;
  const t = now.getHours() * 60 + now.getMinutes();
  const from = minutes(p.nightFrom);
  const to = minutes(p.dayFrom);
  return from <= to ? t >= from && t < to : t >= from || t < to;
}

/**
 * The display as it shows now: clinic rules applied (Settings > Rules) and the day / night choice and
 * flip key turned into a theme.
 */
export function effectiveDisplay(
  p: DisplayPrefs,
  rule: (code: string) => boolean,
  ctx: { now: Date; windowsDark: boolean; flip: boolean },
): DisplayPrefs {
  const own = rule('RUL-146');
  const base: DisplayPrefs = own ? p : { ...p, theme: 'classic', ribbons: true, sectionTints: true, fontScope: 'off', dayNight: 'off' };
  const baseDark = themeOf(base).dark;
  const autoNight = rule('RUL-147') && own && isNightNow(base, ctx.now, ctx.windowsDark);
  const night = (autoNight || baseDark) !== ctx.flip;
  const theme: ThemeId = night ? (baseDark ? base.theme : base.nightTheme) : baseDark ? 'classic' : base.theme;
  return {
    ...base,
    theme,
    ribbons: base.ribbons && rule('RUL-140'),
    patientRibbon: base.patientRibbon && rule('RUL-141'),
    statusTags: base.statusTags && rule('RUL-142'),
    sectionTints: base.sectionTints && rule('RUL-144'),
    pinned: rule('RUL-149') ? p.pinned : [],
    badges: p.badges && rule('RUL-150'),
    patientTabs: p.patientTabs && rule('RUL-151'),
    compactScroll: p.compactScroll && rule('RUL-152'),
    queueBox: p.queueBox && (rule('RUL-154') || rule('RUL-155')),
    queueBoxOpen: p.queueBoxOpen,
    queueMine: p.queueMine,
  };
}

let saveTimer = 0;
/** Save the choice with the user on the server too, so it follows them to every PC. */
function saveToServer() {
  window.clearTimeout(saveTimer);
  const id = userId;
  const value = prefs === DEFAULT_PREFS ? null : prefs;
  saveTimer = window.setTimeout(() => {
    if (id !== userId) return;
    void api('/api/me/display', { method: 'PUT', body: { display: value } }).catch(() => {});
  }, 600);
}

/** The server copy wins over this computer's copy (it is the user's latest choice on any PC). */
export async function loadDisplayFromServer(id: string) {
  try {
    const r = await api<{ display: Partial<DisplayPrefs> | null }>('/api/me/display');
    if (id !== userId || !r.display) return;
    prefs = clean(r.display);
    localStorage.setItem(keyOf(id), JSON.stringify(prefs));
    listeners.forEach((l) => l());
  } catch {
    /* offline or older server: keep this computer's copy */
  }
}

export function setDisplay(change: Partial<DisplayPrefs> | null) {
  prefs = change ? { ...prefs, ...change } : DEFAULT_PREFS;
  saveToServer();
  try {
    if (change) localStorage.setItem(keyOf(userId), JSON.stringify(prefs));
    else localStorage.removeItem(keyOf(userId));
  } catch {
    /* private mode: keep for this session only */
  }
  listeners.forEach((l) => l());
}

export function useDisplay(): DisplayPrefs {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => prefs,
  );
}

export function themeOf(p: DisplayPrefs): Theme {
  return THEMES.find((t) => t.id === p.theme) ?? THEMES[0]!;
}

/** The CSS variables for a page: page hue and saturation after the theme, plus the bright font colour. */
export function pageVars(p: DisplayPrefs, code: string | null | undefined): Record<string, string> {
  const th = themeOf(p);
  const g = groupOf(code);
  const own = th.groups?.[g.id];
  const hue = th.hue ?? own?.[0] ?? g.hue;
  const sat = Math.round((th.sat ?? own?.[1] ?? g.sat) * (th.satScale ?? 1));
  const fx = FONT_COLOURS.find((c) => c.id === p.fontColour)?.hex ?? '#ffe066';
  return { '--hue': String(hue), '--sat': `${sat}%`, '--fx': fx };
}

/** Classes on the shell for the chosen display. */
export function shellClasses(p: DisplayPrefs): string {
  const th = themeOf(p);
  return [
    th.dark ? 'theme-dark' : 'theme-light',
    th.id === 'black' || th.id === 'nightot' ? 'theme-black' : '',
    `theme-${th.id}`,
    p.ribbons ? 'ribbons-on' : 'ribbons-off',
    p.sectionTints ? 'tints-on' : '',
    th.dark && p.fontScope !== 'off' ? `fx-${p.fontScope}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

// ------------------------------------------------------------------ practice mode preview (Z8, this tab only)

let practicePreview = false;
export function setPracticePreview(on: boolean) {
  practicePreview = on;
  listeners.forEach((l) => l());
}
export function usePracticePreview() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => practicePreview,
  );
}

// ------------------------------------------------------------------ focus mode (RUL-153) and open patient tabs (RUL-151)

let focus = false;
export function toggleFocus(on?: boolean) {
  focus = on ?? !focus;
  listeners.forEach((l) => l());
}
export function useFocus() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => focus,
  );
}

export type PatientTab = { patientId: string; name: string; path: string };
const TABS_KEY = 'avc.patientTabs';
let tabs: PatientTab[] = (() => {
  try {
    return JSON.parse(sessionStorage.getItem(TABS_KEY) ?? '[]') as PatientTab[];
  } catch {
    return [];
  }
})();
function saveTabs(next: PatientTab[]) {
  tabs = next;
  try {
    sessionStorage.setItem(TABS_KEY, JSON.stringify(tabs));
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l());
}
/** Remember the patient on screen (and where), newest first, at most three. */
export function notePatientTab(t: PatientTab) {
  const old = tabs.find((x) => x.patientId === t.patientId);
  if (old && old.path === t.path && old.name === t.name) return;
  const rest = tabs.filter((x) => x.patientId !== t.patientId);
  saveTabs(old ? tabs.map((x) => (x.patientId === t.patientId ? t : x)) : [t, ...rest].slice(0, 3));
}
export function closePatientTab(patientId: string) {
  saveTabs(tabs.filter((x) => x.patientId !== patientId));
}
export function clearPatientTabs() {
  saveTabs([]);
}
export function usePatientTabs() {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => tabs,
  );
}
/** A steady colour for a patient tab, from the patient's id. */
export function tabHue(patientId: string) {
  let h = 0;
  for (const c of patientId) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}
