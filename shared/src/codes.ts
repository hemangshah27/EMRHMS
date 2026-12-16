/** Module codes as they appear in masters/source/module-index.xlsx (sheet "Modules"). */
export type Layer = 'L1 Core' | 'L2 Add-on' | 'L3 Specialty';

/**
 * A master code such as VIS-02-034, FAB-ROLE-07 or MED-0001. Codes are permanent:
 * once issued they never change meaning, and retired items keep their code.
 */
export const MASTER_CODE_PATTERN = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/;

export function isMasterCode(value: string): boolean {
  return MASTER_CODE_PATTERN.test(value);
}

/** Item status used across master sheets. Missing status means Active. */
export type MasterStatus = 'Active' | 'Retired' | string;
