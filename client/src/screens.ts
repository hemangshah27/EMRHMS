/**
 * Screen codes from the printable "AVC EMR naming guide" (Level 2: Screens). The code shows in the top
 * bar of every screen, so an instruction like "R2: make Mobile required" points at one place.
 * Keep this list and the guide the same.
 */
export type Screen = { code: string; name: string };

const SCREENS: [RegExp, Screen][] = [
  [/^\/$/, { code: 'H1', name: 'Home' }],
  [/^\/queue/, { code: 'R1', name: 'Queue' }],
  [/^\/patients\/new/, { code: 'R2', name: 'Patients' }],
  [/^\/patients\/[^/]+\/history/, { code: 'O7', name: 'Visit history and trends' }],
  [/^\/patients\/[^/]+\/growth/, { code: 'O8', name: 'Growth chart' }],
  [/^\/patients\/[^/]+/, { code: 'R7', name: 'Patient page' }],
  [/^\/patients/, { code: 'R2', name: 'Patients' }],
  [/^\/appointments/, { code: 'R3', name: 'Appointments' }],
  [/^\/visits\/[^/]+\/estimate/, { code: 'B3', name: 'Surgery estimate' }],
  [/^\/visits\//, { code: 'O1', name: 'Case paper' }],
  [/^\/billing/, { code: 'B1', name: 'Billing' }],
  [/^\/print\//, { code: 'P1', name: 'Prints' }],
  [/^\/reports/, { code: 'G2', name: 'Reports' }],
  [/^\/settings/, { code: 'Z2', name: 'Settings' }],
  [/^\/organisation/, { code: 'Z1', name: 'Organisation setup' }],
  [/^\/masters/, { code: 'Z3', name: 'Masters' }],
  [/^\/users/, { code: 'Z4', name: 'Users and access' }],
  [/^\/activity/, { code: 'Z5', name: 'Activity log' }],
  [/^\/backups/, { code: 'Z6', name: 'Backups' }],
  [/^\/keys/, { code: 'Z7', name: 'My function keys' }],
  [/^\/display/, { code: 'Z8', name: 'My display and colours' }],
];

export function screenOf(path: string): Screen | null {
  return SCREENS.find(([re]) => re.test(path))?.[1] ?? null;
}

/** The code for a menu link. */
export function codeOf(path: string): string {
  return screenOf(path)?.code ?? '';
}

/** The screen name for a code (Z7 -> My function keys). */
export function nameOfCode(code: string): string {
  return SCREENS.find(([, s]) => s.code === code)?.[1].name ?? code;
}
