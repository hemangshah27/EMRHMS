/**
 * Tick-box access.
 *
 * Every user gets a grid of sections with a View and an Edit box. Templates fill the grid
 * in one click and can then be adjusted per user. Checks run on the server for every request.
 *
 * Section codes use the ACS prefix (owned by CORE). They are permanent like every master code and are listed in
 * CORE "Access sections" (ACS-01..14, registered in module-index.xlsx). Keep the two the same.
 */
export type AccessAction = 'view' | 'edit';

export interface AccessSection {
  code: string;
  name: string;
  /** Module that must be switched on for this section to appear. */
  module: string;
  /** Group shown as a heading in the tick-box grid. */
  group: 'Front desk' | 'Clinical' | 'Billing' | 'Administration';
}

export const ACCESS_SECTIONS = [
  { code: 'ACS-01', name: 'Patient registration', module: 'CORE', group: 'Front desk' },
  { code: 'ACS-02', name: 'Reception queue and appointments', module: 'CORE', group: 'Front desk' },
  { code: 'ACS-03', name: 'Vision and refraction', module: 'OPT', group: 'Clinical' },
  { code: 'ACS-04', name: 'Clinical examination (case paper)', module: 'CORE', group: 'Clinical' },
  { code: 'ACS-05', name: 'Diagnosis, prescription and advice', module: 'CORE', group: 'Clinical' },
  { code: 'ACS-06', name: 'Eye examination (anterior and posterior segment)', module: 'OPH', group: 'Clinical' },
  { code: 'ACS-07', name: 'Billing and payments', module: 'CORE', group: 'Billing' },
  { code: 'ACS-08', name: 'Reports', module: 'CORE', group: 'Administration' },
  { code: 'ACS-09', name: 'Masters (lists and options)', module: 'CORE', group: 'Administration' },
  { code: 'ACS-10', name: 'Users and access', module: 'CORE', group: 'Administration' },
  { code: 'ACS-11', name: 'Clinic settings', module: 'CORE', group: 'Administration' },
  { code: 'ACS-12', name: 'Activity log', module: 'CORE', group: 'Administration' },
  { code: 'ACS-13', name: 'Backups and restore', module: 'CORE', group: 'Administration' },
  { code: 'ACS-14', name: 'Eye tests: IOP, keratometry, A-scan and IOL power', module: 'OPH', group: 'Clinical' },
] as const satisfies readonly AccessSection[];

export type AccessSectionCode = (typeof ACCESS_SECTIONS)[number]['code'];

export const SECTION = {
  registration: 'ACS-01',
  queue: 'ACS-02',
  visionRefraction: 'ACS-03',
  examination: 'ACS-04',
  diagnosisRx: 'ACS-05',
  eyeExam: 'ACS-06',
  billing: 'ACS-07',
  reports: 'ACS-08',
  masters: 'ACS-09',
  users: 'ACS-10',
  settings: 'ACS-11',
  activityLog: 'ACS-12',
  backups: 'ACS-13',
  eyeTests: 'ACS-14',
} as const satisfies Record<string, AccessSectionCode>;

export interface Grant {
  section: AccessSectionCode;
  view: boolean;
  edit: boolean;
}

export interface RoleTemplate {
  /** Code from the CORE "Fabric catalogue" sheet (FAB-ROLE-xx). */
  code: string;
  name: string;
  view: AccessSectionCode[];
  edit: AccessSectionCode[];
}

const ALL = ACCESS_SECTIONS.map((s) => s.code);

/** Ready-made templates. Edit implies view. */
export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    code: 'FAB-ROLE-07',
    name: 'Receptionist / front desk',
    view: ['ACS-01', 'ACS-02', 'ACS-07'],
    edit: ['ACS-01', 'ACS-02', 'ACS-07'],
  },
  {
    code: 'FAB-ROLE-12',
    name: 'Optometrist',
    view: ['ACS-01', 'ACS-02', 'ACS-03', 'ACS-04', 'ACS-06', 'ACS-14'],
    edit: ['ACS-02', 'ACS-03', 'ACS-14'],
  },
  {
    code: 'FAB-ROLE-04',
    name: 'Doctor',
    view: ['ACS-01', 'ACS-02', 'ACS-03', 'ACS-04', 'ACS-05', 'ACS-06', 'ACS-07', 'ACS-08', 'ACS-09', 'ACS-14'],
    edit: ['ACS-02', 'ACS-03', 'ACS-04', 'ACS-05', 'ACS-06', 'ACS-14'],
  },
  {
    code: 'FAB-ROLE-15',
    name: 'Billing / cashier',
    view: ['ACS-01', 'ACS-02', 'ACS-07', 'ACS-08'],
    edit: ['ACS-07'],
  },
  {
    code: 'FAB-ROLE-03',
    name: 'Admin',
    view: ALL,
    edit: ALL,
  },
];

export function templateGrants(t: RoleTemplate): Grant[] {
  return ACCESS_SECTIONS.map((s) => ({
    section: s.code,
    view: t.view.includes(s.code) || t.edit.includes(s.code),
    edit: t.edit.includes(s.code),
  }));
}

export function isAccessSectionCode(code: string): code is AccessSectionCode {
  return ACCESS_SECTIONS.some((s) => s.code === code);
}
