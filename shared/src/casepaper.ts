/**
 * Layout of the core (GP) case paper. Every field and option comes from the CORE masters
 * (Naming key + Master options); this file only says how they are grouped on screen.
 * Specialty modules (eye exam, M2) add their own layouts the same way.
 */
import type { AccessSectionCode } from './access.js';

export type FieldKind =
  /** pick one option */
  | 'one'
  /** pick several options */
  | 'many'
  /** search a long list (medicines, diagnoses, complaints) */
  | 'search'
  /** each option is a parameter with its own number (vitals) */
  | 'number-per-option'
  /** each option is a parameter with its own short text (lifestyle) */
  | 'text-per-option'
  /** a number and a unit picked from the field's options (duration) */
  | 'number-unit'
  /** free text */
  | 'text'
  /** WHO ICD-10 code from the masters' eye list (OPH "ICD-10 eye codes"), suggested from the diagnosis */
  | 'icd'
  /** grade on a scale (GR-xx field, GR-xx-nnn option) offered for the diagnosis, with criteria help (M3) */
  | 'grade';

export interface FieldUse {
  field: string;
  kind: FieldKind;
  /** Show RE / LE / BE next to the value (eye modules on). */
  eye?: boolean;
  /** Body site and side column (VIS-03): shown when the eye module is off (RUL-092), or also in eye clinics (RUL-093). */
  site?: boolean;
  label?: string;
  /** Faint help text inside the box, e.g. "how long, e.g. 3 days". */
  hint?: string;
}

export interface RepeatGroup {
  /** One row per entry, e.g. one complaint or one medicine line. */
  repeat: true;
  title: string;
  parts: FieldUse[];
  /**
   * 'family': a tick list of conditions, each ticked one opens relation chips (F, M, Bro ...) (M3).
   * 'medicines': the medicine line (medicines.ts): form-aware boxes, short forms, standard values, checks (RUL-095).
   */
  display?: 'family' | 'medicines';
  /**
   * Ready "bunch" of the clinic's most used options for the first field, ticked to add a line
   * (user request 16 Dec 2026). Each user can switch it off for a plain list.
   */
  bunch?: string;
}

export interface SectionLayout {
  /** Stored as visit_section.section and observation.section. */
  key: string;
  title: string;
  access: AccessSectionCode;
  items: (FieldUse | RepeatGroup)[];
}

export const CASE_PAPER: SectionLayout[] = [
  {
    key: 'VIS',
    title: 'Visit and complaints',
    access: 'ACS-04',
    items: [
      {
        repeat: true,
        title: 'Complaints',
        bunch: 'Common complaints',
        parts: [
          { field: 'VIS-02', kind: 'search', eye: true, hint: 'complaint, e.g. blurred vision' },
          { field: 'VIS-03', kind: 'one', label: 'Site', hint: 'where', site: true },
          { field: 'VIS-04', kind: 'number-unit', label: 'Since', hint: 'how long' },
          { field: 'VIS-05', kind: 'one', label: 'Frequency', hint: 'how often' },
          { field: 'VIS-06', kind: 'one', label: 'Severity', hint: 'how bad' },
        ],
      },
      { field: 'VIS-07', kind: 'many' },
      { field: 'VIS-08', kind: 'many' },
    ],
  },
  {
    key: 'VIS-09',
    title: 'Vitals',
    access: 'ACS-04',
    items: [{ field: 'VIS-09', kind: 'number-per-option' }],
  },
  {
    key: 'HX',
    title: 'History',
    access: 'ACS-04',
    items: [
      { field: 'HX-02', kind: 'many' },
      {
        repeat: true,
        title: 'Family history',
        display: 'family',
        parts: [
          { field: 'HX-03', kind: 'one', label: 'Family history' },
          { field: 'HX-04', kind: 'many', label: 'Who' },
        ],
      },
      { field: 'HX-05', kind: 'many' },
      { field: 'HX-08', kind: 'text-per-option' },
    ],
  },
  {
    key: 'DX',
    title: 'Diagnosis',
    access: 'ACS-05',
    items: [
      {
        repeat: true,
        title: 'Diagnoses',
        bunch: 'Common diagnoses',
        parts: [
          { field: 'DX-01', kind: 'search', eye: true, hint: 'diagnosis, e.g. cataract' },
          { field: 'ICD-10', kind: 'icd', label: 'ICD-10' },
          { field: 'GR', kind: 'grade', label: 'Grade' },
          { field: 'DX-02', kind: 'one', label: 'Status', hint: 'provisional / final' },
        ],
      },
    ],
  },
  {
    key: 'INV',
    title: 'Investigations advised',
    access: 'ACS-05',
    items: [{ field: 'INV-01', kind: 'many' }],
  },
  {
    key: 'RX',
    title: 'Medicines',
    access: 'ACS-05',
    items: [
      {
        repeat: true,
        title: 'Prescription',
        bunch: 'Common medicines',
        display: 'medicines',
        parts: [
          { field: 'RX-01', kind: 'search', eye: true, hint: 'medicine name' },
          { field: 'RX-03', kind: 'one', label: 'Form', hint: 'form' },
          { field: 'RX-02', kind: 'search', label: 'Dose', hint: 'dose, e.g. 1 drop' },
          { field: 'RX-09', kind: 'one', label: 'Frequency', hint: 'how often' },
          { field: 'RX-05', kind: 'number-unit', label: 'For' },
          { field: 'RX-04', kind: 'one', label: 'Applied to', hint: 'where' },
          { field: 'RX-07', kind: 'many', label: 'Instructions' },
        ],
      },
    ],
  },
  {
    key: 'ADV',
    title: 'Advice and follow-up',
    access: 'ACS-05',
    items: [
      { field: 'ADV-01', kind: 'many' },
      { field: 'ADV-06', kind: 'many' },
      { field: 'ADV-02', kind: 'many' },
      { field: 'ADV-03', kind: 'one' },
      { field: 'ADV-04', kind: 'one' },
      { field: 'ADV-05', kind: 'one' },
      { field: 'ADV-07', kind: 'text' },
    ],
  },
  {
    key: 'SX',
    title: 'Surgery and procedures',
    access: 'ACS-05',
    items: [
      { field: 'SX-01', kind: 'one', eye: true },
      { field: 'SX-02', kind: 'many', eye: true },
      { field: 'SX-03', kind: 'one' },
    ],
  },
];

export function isRepeat(i: FieldUse | RepeatGroup): i is RepeatGroup {
  return 'repeat' in i;
}

export function sectionFields(s: SectionLayout): FieldUse[] {
  return s.items.flatMap((i) => (isRepeat(i) ? i.parts : [i]));
}

/** Fields whose options are sent with the form; 'search' fields are looked up as the user types. */
export function prefetchFields(): string[] {
  return [...new Set(CASE_PAPER.flatMap(sectionFields).filter((f) => f.kind !== 'search' && f.kind !== 'text' && f.kind !== 'icd' && f.kind !== 'grade').map((f) => f.field))];
}

export const EYES = ['RE', 'LE', 'BE'] as const;
export type Eye = (typeof EYES)[number];

/** Visit status codes (VIS-11) used by the queue. */
export const VISIT_STATUS = {
  booked: 'VIS-11-001',
  waiting: 'VIS-11-002',
  engaged: 'VIS-11-003',
  completed: 'VIS-11-004',
  cancelled: 'VIS-11-005',
  noShow: 'VIS-11-006',
} as const;

/** Appointment status codes (APS). */
export const APPOINTMENT_STATUS = {
  booked: 'APS-01',
  waiting: 'APS-02',
  engaged: 'APS-03',
  done: 'APS-04',
  cancelled: 'APS-05',
  noShow: 'APS-06',
} as const;

/** Invoice status codes (BL-04). */
export const BILL_STATUS = {
  pending: 'BL-04-002',
  settled: 'BL-04-003',
  cancelled: 'BL-04-004',
} as const;

/** Discount type codes (BL-03). */
export const DISCOUNT = { none: 'BL-03-001', fixed: 'BL-03-002', percent: 'BL-03-003' } as const;
