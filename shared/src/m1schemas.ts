import { z } from 'zod';
import { LanguageSchema } from './schemas.js';

const code = z.string().trim().regex(/^[A-Z][A-Z0-9]*(-[A-Z0-9]+)*$/, 'Not a master code');
const optText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v ? v : null));

export const Mobile = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, ''))
  .refine((v) => v === '' || /^(\+?91)?[6-9]\d{9}$/.test(v) || /^\+?\d{6,15}$/.test(v), 'Mobile number looks wrong');

export const PatientInput = z
  .object({
    name: z.string().trim().min(2, 'Name is needed').max(200),
    nameLocal: optText(200),
    sex: z.enum(['M', 'F', 'O']),
    /** Give either a date of birth (yyyy-mm-dd) or an age in years. */
    dob: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .nullable(),
    ageYears: z.number().int().min(0).max(125).optional().nullable(),
    mobile: Mobile.optional().nullable(),
    altMobile: Mobile.optional().nullable(),
    /** Country of each number (CORE "Country codes" CCD-xx, RUL-087); empty = the clinic's default country. */
    mobileCc: code.optional().nullable(),
    altMobileCc: code.optional().nullable(),
    /** For the visit papers by email (follow-up box). */
    email: z.union([z.literal(''), z.string().trim().email('Check the email address').max(200)]).optional().nullable(),
    address: optText(500),
    city: optText(100),
    bloodGroup: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).optional().nullable(),
    referralType: code.optional().nullable(),
    referredBy: optText(200),
    payerType: code.optional().nullable(),
    /** Payer details (RUL-089): CORE "Payer details" field key -> value. */
    payerDetails: z.record(z.string().regex(/^[a-zA-Z]{2,30}$/), z.string().trim().max(200)).optional().nullable(),
    /** Occupations (OCC-xx, the clinic's own OCC-Lxx) and, for drivers, what they drive (OCV-xx); several allowed. */
    occupation: z.array(code).max(12).optional().nullable(),
    allergies: optText(500),
    /** High-risk note for the red banner (RUL-038), e.g. on blood thinners, one-eyed. */
    riskNote: optText(300),
    oldId: optText(50),
    printLanguage: LanguageSchema.default('en'),
  })
  .refine((p) => p.dob || p.ageYears != null, { message: 'Give the date of birth or the age', path: ['dob'] });
export type PatientInput = z.infer<typeof PatientInput>;

export const RegisterPatientRequest = z.object({
  patient: PatientInput,
  /** General consent at registration (CF-GEN-01) was explained and signed. */
  consent: z.boolean(),
  /** Also put the patient in today's queue. */
  startVisit: z
    .object({ reason: code.optional().nullable(), reasons: z.array(code).max(10).optional().nullable(), mode: code.optional().nullable(), doctorId: z.string().uuid().optional().nullable() })
    .optional()
    .nullable(),
  /** Save even though a patient with the same name and mobile exists. */
  allowDuplicate: z.boolean().default(false),
  /** Attach to the family of a patient on the same mobile number (FRL relation to the main member). */
  family: z.object({ withPatientId: z.string().uuid(), relation: z.string().regex(/^FRL-\d{2}$/) }).optional().nullable(),
});
export type RegisterPatientRequest = z.infer<typeof RegisterPatientRequest>;

export const CancelRequest = z.object({ reason: z.string().trim().min(3, 'Give a reason').max(500) });

export const CreateVisitRequest = z.object({
  patientId: z.string().uuid(),
  reason: code.optional().nullable(),
  reasons: z.array(code).max(10).optional().nullable(),
  mode: code.optional().nullable(),
  doctorId: z.string().uuid().optional().nullable(),
  appointmentId: z.string().uuid().optional().nullable(),
});

export const VisitStatusRequest = z.object({
  status: code,
  doctorId: z.string().uuid().optional().nullable(),
  reason: z.string().trim().max(500).optional().nullable(),
});

export const ObservationValue = z
  .object({
    field: code,
    eye: z.enum(['RE', 'LE', 'BE']).optional().nullable(),
    code: code.optional().nullable(),
    num: z
      .string()
      .trim()
      .regex(/^-?\d+(\.\d+)?(\/\d+(\.\d+)?)?$/, 'Not a number')
      .optional()
      .nullable(),
    text: z.string().trim().max(2000).optional().nullable(),
    unit: z.string().trim().max(40).optional().nullable(),
  })
  .refine((v) => v.code || v.num || v.text, 'Empty value');

export const SaveSectionRequest = z.object({
  entries: z
    .array(
      z.object({
        entryId: z.string().uuid().optional().nullable(),
        values: z.array(ObservationValue).max(50),
      }),
    )
    .max(200),
  /** Why a locked visit is changed (Settings > Rules RUL-020). */
  reason: z.string().trim().min(3, 'Give a reason').max(500).optional().nullable(),
});
export type SaveSectionRequest = z.infer<typeof SaveSectionRequest>;

export const AppointmentRequest = z
  .object({
    patientId: z.string().uuid().optional().nullable(),
    name: optText(200),
    mobile: Mobile.optional().nullable(),
    doctorId: z.string().uuid().optional().nullable(),
    startAt: z.string().datetime({ offset: true }),
    minutes: z.number().int().min(5).max(240).default(10),
    reason: code.optional().nullable(),
    note: optText(500),
    /** Book even though it is outside the doctor's sitting or over their most patients (RUL-133 asks once). */
    outside: z.boolean().optional(),
  })
  .refine((a) => a.patientId || a.name, { message: 'Pick a patient or type a name', path: ['name'] });

export const AppointmentStatusRequest = z.object({ status: code });

const rupees = z.number().min(0).max(10_000_000);

export const CreateBillRequest = z.object({
  patientId: z.string().uuid(),
  visitId: z.string().uuid().optional().nullable(),
  payerType: code.optional().nullable(),
  items: z
    .array(
      z.object({
        code,
        description: optText(200),
        qty: z.number().int().min(1).max(1000).default(1),
        rate: rupees,
      }),
    )
    .min(1, 'Add at least one service'),
  discount: z
    .object({ type: code, value: z.number().min(0), reason: optText(200), approvalPin: z.string().regex(/^\d{4,8}$/).optional().nullable() })
    .optional()
    .nullable(),
  /** Package or scheme the lines came from (RUL-082). */
  packageId: z.string().uuid().optional().nullable(),
  payment: z
    .object({ method: code, amount: rupees, reference: optText(100) })
    .optional()
    .nullable(),
});
export type CreateBillRequest = z.infer<typeof CreateBillRequest>;

export const PaymentRequest = z.object({ method: code, amount: rupees.refine((v) => v > 0, 'Amount must be more than 0'), reference: optText(100) });

export const LetterheadSettings = z.object({
  clinicName: z.string().trim().min(2).max(200),
  tagline: optText(200),
  address: optText(500),
  phone: optText(100),
  email: optText(200),
  registrationNo: optText(100),
  gstin: optText(30),
  footer: optText(500),
  doctorName: optText(200),
  doctorQualification: optText(200),
  doctorRegNo: optText(100),
});
export type LetterheadSettings = z.infer<typeof LetterheadSettings>;

export const RatesRequest = z.object({
  rates: z.array(z.object({ code, rate: rupees.nullable(), active: z.boolean() })).max(2000),
  /** Date the new rates start (RUL-081); blank = today. Bills before it keep the old rates. */
  fromDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable(),
});

/** Turn an age in years into an estimated date of birth (1 July of that year), like paper registers do. */
export function dobFromAge(ageYears: number, today = new Date()): string {
  return `${today.getFullYear() - ageYears}-07-01`;
}

export function ageFrom(dob: string, today = new Date()): number {
  const [y, m, d] = dob.split('-').map(Number) as [number, number, number];
  let age = today.getFullYear() - y;
  if (today.getMonth() + 1 < m || (today.getMonth() + 1 === m && today.getDate() < d)) age--;
  return Math.max(0, age);
}

export function paiseToRupees(p: number): string {
  return (p / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Reasons for visit (VIS-01 codes), shared by every desk. */
export const VisitReasonsRequest = z.object({ reasons: z.array(code).max(10) });

/** Attention flag on a patient (ATN codes): raised, followed up, resolved. */
export const RaiseFlagRequest = z.object({
  code,
  note: z.string().trim().max(1000).optional().nullable(),
  visitId: z.string().uuid().optional().nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
});
export const FlagNoteRequest = z.object({
  outcome: code.optional().nullable(),
  note: z.string().trim().max(1000).optional().nullable(),
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
}).refine((v) => !!(v.outcome || v.note), { message: 'Pick what was done or write a remark' });
export const ResolveFlagRequest = z.object({ resolution: z.string().trim().min(2, 'Write how it was resolved').max(1000) });

export const FamilyLinkRequest = z.object({ withPatientId: z.string().uuid(), relation: z.string().regex(/^FRL-\d{2}$/) });
