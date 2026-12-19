import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';

const createdAt = () => timestamp('created_at', { withTimezone: true }).notNull().defaultNow();

/* ------------------------------------------------------------------ organisation */

/** Every record carries an organisation and a branch from day one, so multi-branch needs no rewrite. */
export const organisation = pgTable('organisation', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** Short code used in patient IDs, e.g. AVC in AVC-26-000123. */
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  /** Formal details, specialties offered and branch mode (Z1 step 1): see OrganisationRequest in shared/src/schedule.ts. */
  details: jsonb('details').$type<Record<string, unknown>>(),
  createdAt: createdAt(),
});

export const branch = pgTable('branch', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: uuid('organisation_id')
    .notNull()
    .references(() => organisation.id),
  name: text('name').notNull(),
  /** Short branch code (Z1 step 2), e.g. MUN; the first branch is MAIN until changed. */
  code: text('code'),
  /** Address, phone, email (Z1 step 2). */
  details: jsonb('details').$type<Record<string, unknown>>(),
  /** false = the main branch's timings; true = its own (Z1 step 6). */
  ownTimings: boolean('own_timings').notNull().default(false),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/* ------------------------------------------------------------------ users and access */

export const appUser = pgTable('app_user', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: uuid('organisation_id')
    .notNull()
    .references(() => organisation.id),
  branchId: uuid('branch_id')
    .notNull()
    .references(() => branch.id),
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  /** en, hi or gu: language of the staff screens for this user. */
  language: text('language').notNull().default('en'),
  /** This user's own F1 to F12 keys, { F1: 'appointment', ... }; null = the clinic defaults (CORE "Function keys"). */
  functionKeys: jsonb('function_keys').$type<Record<string, string>>(),
  /** Each user's own arrangement of the boxes on each screen (Dec 2026): { [screen code]: { cols: { w, boxes[] }[] } }. */
  layouts: jsonb('layouts').$type<Record<string, unknown>>(),
  /** Starred screens and actions shown in the top bar (RUL-072): ['/queue', 'action:new-patient', ...]. */
  favourites: jsonb('favourites').$type<string[]>(),
  /** PIN to approve a discount above the limit (RUL-083), hashed like a password; only users with Settings edit access. */
  approvePinHash: text('approve_pin_hash'),
  active: boolean('active').notNull().default(true),
  /** false = a person listed without a login (e.g. a visiting doctor who never signs in); Z1 doctors and staff. */
  loginEnabled: boolean('login_enabled').notNull().default(true),
  /** true = sees every branch and may switch between them (the owner); false = only their own branch (RUL-131). */
  allBranches: boolean('all_branches').notNull().default(false),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
});

/** One row per user and section (ACS-xx): the View and Edit tick boxes. */
export const userGrant = pgTable(
  'user_grant',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    section: text('section').notNull(),
    canView: boolean('can_view').notNull().default(false),
    canEdit: boolean('can_edit').notNull().default(false),
  },
  (t) => [primaryKey({ columns: [t.userId, t.section] })],
);

/** Server-side sessions. Only a SHA-256 of the cookie token is stored. */
export const session = pgTable(
  'session',
  {
    tokenHash: text('token_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => appUser.id, { onDelete: 'cascade' }),
    createdAt: createdAt(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    workstation: text('workstation'),
    ip: text('ip'),
    /** Branch picked by an all-branches user for this session (null = their own branch). */
    branchId: uuid('branch_id'),
  },
  (t) => [index('session_user_idx').on(t.userId)],
);

/* ------------------------------------------------------------------ activity log */

/**
 * Append-only, hash-chained. seq, at, prev_hash and hash are set by a database trigger
 * (see the custom migration), and UPDATE, DELETE and TRUNCATE are refused by triggers.
 */
export const activityLog = pgTable(
  'activity_log',
  {
    seq: bigint('seq', { mode: 'number' }).primaryKey().default(sql`0`),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    organisationId: uuid('organisation_id'),
    branchId: uuid('branch_id'),
    userId: uuid('user_id'),
    username: text('username'),
    workstation: text('workstation'),
    ip: text('ip'),
    /** e.g. login, login.failed, user.create, user.grants, masters.load, backup.run */
    action: text('action').notNull(),
    entity: text('entity').notNull(),
    entityId: text('entity_id'),
    /** Access section (ACS-xx) the action belongs to, when there is one. */
    section: text('section'),
    before: jsonb('before'),
    after: jsonb('after'),
    prevHash: text('prev_hash').notNull().default(''),
    hash: text('hash').notNull().default(''),
  },
  (t) => [index('activity_log_entity_idx').on(t.entity, t.entityId), index('activity_log_user_idx').on(t.userId)],
);

/* ------------------------------------------------------------------ settings */

export const appSetting = pgTable('app_setting', {
  key: text('key').primaryKey(),
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/* ------------------------------------------------------------------ masters */

/** Each master pack that was applied, newest marked current. */
export const masterPack = pgTable('master_pack', {
  version: text('version').primaryKey(),
  sourceHash: text('source_hash').notNull(),
  builtAt: timestamp('built_at', { withTimezone: true }).notNull(),
  loadedAt: timestamp('loaded_at', { withTimezone: true }).notNull().defaultNow(),
  loadedBy: uuid('loaded_by'),
  gatePassed: boolean('gate_passed').notNull(),
  gate: jsonb('gate').notNull(),
  changes: jsonb('changes').notNull(),
  counts: jsonb('counts').notNull(),
  isCurrent: boolean('is_current').notNull().default(false),
});

export const masterModule = pgTable('master_module', {
  code: text('code').primaryKey(),
  layer: text('layer').notNull(),
  name: text('name').notNull(),
  phase: text('phase').notNull(),
  file: text('file'),
  dependsOn: text('depends_on'),
  covers: text('covers'),
  prefixes: text('prefixes').array().notNull().default(sql`'{}'::text[]`),
  /** Switched on for this clinic (later: by licence). CORE is always on. */
  enabled: boolean('enabled').notNull().default(false),
});

export const masterPrefix = pgTable(
  'master_prefix',
  {
    prefix: text('prefix').notNull(),
    module: text('module').notNull(),
    sheet: text('sheet').notNull(),
    items: integer('items').notNull(),
  },
  (t) => [primaryKey({ columns: [t.prefix, t.module, t.sheet] })],
);

export const masterField = pgTable(
  'master_field',
  {
    fieldCode: text('field_code').primaryKey(),
    sectionCode: text('section_code').notNull(),
    section: text('section').notNull(),
    field: text('field').notNull(),
    howRecorded: text('how_recorded'),
    eye: text('eye'),
    ownerModule: text('owner_module').notNull(),
    notes: text('notes'),
    modules: text('modules').array().notNull(),
    inCurrentPack: boolean('in_current_pack').notNull().default(true),
  },
  (t) => [index('master_field_section_idx').on(t.sectionCode)],
);

export const masterOption = pgTable(
  'master_option',
  {
    optionCode: text('option_code').primaryKey(),
    fieldCode: text('field_code').notNull(),
    labelEn: text('label_en').notNull(),
    labelHi: text('label_hi'),
    labelGu: text('label_gu'),
    source: text('source'),
    subArea: text('sub_area'),
    /** Active or Retired. A retired option leaves pick lists but old records still read. */
    status: text('status').notNull(),
    module: text('module').notNull(),
    fieldOwner: text('field_owner').notNull(),
    /** Added by this clinic (own code prefix), not shipped in a master pack. */
    local: boolean('local').notNull().default(false),
    inCurrentPack: boolean('in_current_pack').notNull().default(true),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('master_option_field_idx').on(t.fieldCode), index('master_option_module_idx').on(t.module)],
);

/** Every row of every master sheet, as loaded from the pack. Typed tables above are derived from it. */
export const masterItem = pgTable(
  'master_item',
  {
    module: text('module').notNull(),
    sheet: text('sheet').notNull(),
    rowNo: integer('row_no').notNull(),
    code: text('code'),
    data: jsonb('data').notNull(),
  },
  (t) => [primaryKey({ columns: [t.module, t.sheet, t.rowNo] }), index('master_item_code_idx').on(t.code)],
);

export const masterSheet = pgTable(
  'master_sheet',
  {
    module: text('module').notNull(),
    sheet: text('sheet').notNull(),
    headers: text('headers').array().notNull(),
    codeColumn: text('code_column'),
    rows: integer('rows').notNull(),
  },
  (t) => [primaryKey({ columns: [t.module, t.sheet] })],
);

/** Old code -> new code, from module-index.xlsx "Code map". Used when moving old records. */
export const masterCodeMap = pgTable(
  'master_code_map',
  {
    id: integer('id').primaryKey().generatedAlwaysAsIdentity(),
    oldCode: text('old_code').notNull(),
    oldFile: text('old_file'),
    oldSheet: text('old_sheet'),
    module: text('module').notNull(),
    newFile: text('new_file').notNull(),
    newSheet: text('new_sheet').notNull(),
    newCode: text('new_code').notNull(),
    note: text('note'),
  },
  (t) => [index('master_code_map_old_idx').on(t.oldCode), index('master_code_map_new_idx').on(t.newCode)],
);

/* ------------------------------------------------------------------ backups */

export const backupRun = pgTable('backup_run', {
  id: uuid('id').primaryKey().defaultRandom(),
  /** daily, monthly or manual */
  kind: text('kind').notNull(),
  status: text('status').notNull(),
  startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
  fileName: text('file_name'),
  bytes: bigint('bytes', { mode: 'number' }),
  sha256: text('sha256'),
  manifest: jsonb('manifest'),
  copies: text('copies').array().notNull().default(sql`'{}'::text[]`),
  error: text('error'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  verifyOk: boolean('verify_ok'),
  verifyNote: text('verify_note'),
  startedBy: uuid('started_by'),
});

/* ================================================================== M1: core platform */

/** Running numbers per organisation, kind and year: patient IDs, bills, receipts. */
export const numberSequence = pgTable(
  'number_sequence',
  {
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisation.id),
    /** patient, bill, receipt */
    kind: text('kind').notNull(),
    /** Two-digit year, e.g. 26; 0 for sequences that never reset. */
    year: integer('year').notNull(),
    last: integer('last').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.organisationId, t.kind, t.year] })],
);

export const patient = pgTable(
  'patient',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id')
      .notNull()
      .references(() => organisation.id),
    branchId: uuid('branch_id')
      .notNull()
      .references(() => branch.id),
    /** e.g. AVC-26-000123 */
    patientNo: text('patient_no').notNull().unique(),
    /** Number in the old software (NetraClinix), so old files are still found. */
    oldId: text('old_id'),
    name: text('name').notNull(),
    /** Name as written in Hindi or Gujarati script, if given. */
    nameLocal: text('name_local'),
    /** M, F or O */
    sex: text('sex').notNull(),
    dob: text('dob'),
    /** true when only the age was known and dob was worked out from it */
    dobEstimated: boolean('dob_estimated').notNull().default(false),
    mobile: text('mobile'),
    altMobile: text('alt_mobile'),
    /** Country of each number (CORE "Country codes" CCD-xx); null = the clinic's default country (RUL-003). */
    mobileCc: text('mobile_cc'),
    altMobileCc: text('alt_mobile_cc'),
    /** For the visit PDF by email (follow-up box). */
    email: text('email'),
    address: text('address'),
    city: text('city'),
    bloodGroup: text('blood_group'),
    /** RFT-xx referral type */
    referralType: text('referral_type'),
    referredBy: text('referred_by'),
    /** PAY-xx payer type */
    payerType: text('payer_type'),
    /** Payer details (RUL-089): CORE "Payer details" field key -> value, e.g. { insurer, policyNo, validTill }. */
    payerDetails: jsonb('payer_details').$type<Record<string, string>>(),
    /** Occupations, comma separated: OCC-xx (CORE list), the clinic's own OCC-Lxx, OCV-xx for what a driver drives (M3) */
    occupation: text('occupation'),
    /** Who last set the occupation (reception, optometrist, doctor ...) and when. */
    occupationBy: uuid('occupation_by'),
    occupationAt: timestamp('occupation_at', { withTimezone: true }),
    allergies: text('allergies'),
    /** High-risk note shown in the red banner with the allergies (RUL-038), e.g. on blood thinners, one-eyed. */
    riskNote: text('risk_note'),
    /** General consent at registration (CF-GEN-01). */
    consentForm: text('consent_form'),
    consentAt: timestamp('consent_at', { withTimezone: true }),
    consentBy: uuid('consent_by'),
    /** Mobile checked by a WhatsApp confirmation (screen rule RUL-004): when, by whom, and which number. */
    mobileVerifiedAt: timestamp('mobile_verified_at', { withTimezone: true }),
    mobileVerifiedBy: uuid('mobile_verified_by'),
    mobileVerifiedNumber: text('mobile_verified_number'),
    /** Family linking (Dec 2026): the family this patient belongs to, and the relation to its main member (FRL code). */
    familyId: uuid('family_id'),
    familyRelation: text('family_relation'),
    /** Language the patient prefers for prints: en, hi or gu. */
    printLanguage: text('print_language').notNull().default('en'),
    createdAt: createdAt(),
    createdBy: uuid('created_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    /** Records are never deleted; a duplicate or mistaken record is marked cancelled with a reason. */
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
  },
  (t) => [
    index('patient_name_idx').on(t.name),
    index('patient_mobile_idx').on(t.mobile),
    index('patient_old_idx').on(t.oldId),
  ],
);

export const appointment = pgTable(
  'appointment',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    patientId: uuid('patient_id').references(() => patient.id),
    /** For a caller who is not registered yet. */
    name: text('name'),
    mobile: text('mobile'),
    doctorId: uuid('doctor_id').references(() => appUser.id),
    startAt: timestamp('start_at', { withTimezone: true }).notNull(),
    minutes: integer('minutes').notNull().default(10),
    /** VIS-01 reason code */
    reason: text('reason'),
    note: text('note'),
    /** APS-xx appointment status */
    status: text('status').notNull().default('APS-01'),
    visitId: uuid('visit_id'),
    createdAt: createdAt(),
    createdBy: uuid('created_by'),
  },
  (t) => [index('appointment_start_idx').on(t.startAt)],
);

export const visit = pgTable(
  'visit',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patient.id),
    /** Clinic-local date of the visit, yyyy-mm-dd. */
    visitDate: text('visit_date').notNull(),
    /** Token / queue number for the day, per branch. */
    queueNo: integer('queue_no').notNull(),
    /** VIS-01 reason for visit (the first of `reasons`) */
    reason: text('reason'),
    /** All reasons for visit, comma-separated VIS-01 codes; one shared value for every screen (M3). */
    reasons: text('reasons'),
    reasonBy: uuid('reason_by'),
    reasonAt: timestamp('reason_at', { withTimezone: true }),
    /** VIS-10 visit mode */
    mode: text('mode').notNull().default('VIS-10-001'),
    /** VIS-11 visit status (queue) */
    status: text('status').notNull().default('VIS-11-002'),
    doctorId: uuid('doctor_id').references(() => appUser.id),
    appointmentId: uuid('appointment_id'),
    createdAt: createdAt(),
    createdBy: uuid('created_by'),
    calledAt: timestamp('called_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    cancelReason: text('cancel_reason'),
    /** Next visit (follow-up box, Dec 2026): yyyy-mm-dd, HH:MM, the ADV-04 interval picked, a note. */
    followUpDate: text('follow_up_date'),
    followUpTime: text('follow_up_time'),
    followUpCode: text('follow_up_code'),
    followUpNote: text('follow_up_note'),
    followUpBy: uuid('follow_up_by'),
    followUpAt: timestamp('follow_up_at', { withTimezone: true }),
    followUpAppointmentId: uuid('follow_up_appointment_id'),
    /** day = exact date; week / month = rough ("after 15 days", "after 1 month"), on that week or month of the calendar */
    followUpPrecision: text('follow_up_precision'),
    /** e.g. "2:6" = 2nd Saturday of the month */
    followUpPattern: text('follow_up_pattern'),
    /** CORE "Follow-up schedules" FUS code, and its later steps */
    followUpSchedule: text('follow_up_schedule'),
    followUpPlan: jsonb('follow_up_plan').$type<{ code: string; label: string; date: string; precision: 'day' | 'week' | 'month'; optional: boolean }[]>(),
    /** Queue priority mark (RUL-159): emergency, post-op, senior, child or other, with the reason. */
    priority: text('priority'),
    priorityNote: text('priority_note'),
    priorityBy: uuid('priority_by'),
    priorityAt: timestamp('priority_at', { withTimezone: true }),
    /** Called but not present (RUL-160): moved down the list, number kept. */
    notPresentAt: timestamp('not_present_at', { withTimezone: true }),
    notPresentCount: integer('not_present_count').notNull().default(0),
  },
  (t) => [index('visit_date_idx').on(t.branchId, t.visitDate), index('visit_patient_idx').on(t.patientId)],
);

/**
 * Case paper templates (Dec 2026): a fully or partly filled case paper (or chosen sections) saved under a name,
 * e.g. for a disease, and applied to another patient. sections = { [section key]: [{ values }] } in the same
 * shape as a section save. owner_id null = shared with the whole clinic.
 */
export const caseTemplate = pgTable('case_template', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: uuid('organisation_id').notNull(),
  name: text('name').notNull(),
  sections: jsonb('sections').notNull(),
  ownerId: uuid('owner_id'),
  useCount: integer('use_count').notNull().default(0),
  createdAt: createdAt(),
  createdBy: uuid('created_by'),
  retiredAt: timestamp('retired_at', { withTimezone: true }),
});

/** A family (Dec 2026): patients who share a mobile number or are related. The main member's patient ID is the reference. */
export const family = pgTable('family', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: uuid('organisation_id').notNull(),
  headPatientId: uuid('head_patient_id').notNull(),
  createdAt: createdAt(),
  createdBy: uuid('created_by'),
});

/**
 * Patient timeline (Dec 2026): where the patient is during a visit. One row per stay at an area (CORE
 * "Patient areas", ARE codes): started and ended, with who did it. Arrival is visit.created_at; the time
 * between arrival (or the end of the last area) and the start of the next is waiting time. New modules
 * plug in by adding an area row to the masters; nothing here changes.
 */
export const visitArea = pgTable(
  'visit_area',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visit.id),
    /** ARE item code */
    area: text('area').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    startedBy: uuid('started_by'),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endedBy: uuid('ended_by'),
  },
  (t) => [index('visit_area_visit_idx').on(t.visitId, t.startedAt)],
);

/** Who filled each section of a visit, and when: the "performed by" line at the top of the section. */
export const visitSection = pgTable(
  'visit_section',
  {
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visit.id),
    /** Master section code, e.g. VIS, HX, DX, RX, ADV */
    section: text('section').notNull(),
    performedBy: uuid('performed_by').notNull(),
    performedByName: text('performed_by_name').notNull(),
    performedAt: timestamp('performed_at', { withTimezone: true }).notNull().defaultNow(),
    updatedBy: uuid('updated_by'),
    updatedAt: timestamp('updated_at', { withTimezone: true }),
    note: text('note'),
  },
  (t) => [primaryKey({ columns: [t.visitId, t.section] })],
);

/**
 * Clinical findings as coded observations: one row per value. A medicine line or one complaint
 * with its eye, duration and severity shares an entry id. Rows are never deleted: a corrected
 * value cancels the old row (cancelled_at) and adds a new one.
 */
export const observation = pgTable(
  'observation',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visit.id),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patient.id),
    section: text('section').notNull(),
    fieldCode: text('field_code').notNull(),
    /** Groups the values of one entry (one medicine line, one complaint). */
    entryId: uuid('entry_id').notNull(),
    /** Order of entries in the section. */
    position: integer('position').notNull().default(0),
    /** RE, LE, BE or null */
    eye: text('eye'),
    valueCode: text('value_code'),
    valueNum: text('value_num'),
    valueText: text('value_text'),
    unit: text('unit'),
    performedBy: uuid('performed_by').notNull(),
    performedAt: timestamp('performed_at', { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by'),
  },
  (t) => [index('observation_visit_idx').on(t.visitId, t.section), index('observation_patient_field_idx').on(t.patientId, t.fieldCode), index('observation_field_value_idx').on(t.fieldCode, t.valueCode)],
);

/** Clinic price list: rate per service code (BL-01 options). Seeded from the masters' Billing rates. */
export const chargeRate = pgTable('charge_rate', {
  code: text('code').primaryKey(),
  /** Rupees in paise to avoid rounding errors. Null = entered on each bill. */
  ratePaise: integer('rate_paise'),
  active: boolean('active').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  updatedBy: uuid('updated_by'),
});

export const bill = pgTable(
  'bill',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    /** e.g. AVC/26/000045 */
    billNo: text('bill_no').notNull().unique(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patient.id),
    visitId: uuid('visit_id').references(() => visit.id),
    billDate: text('bill_date').notNull(),
    /** PAY-xx */
    payerType: text('payer_type'),
    subtotalPaise: integer('subtotal_paise').notNull(),
    /** BL-03 discount type */
    discountType: text('discount_type'),
    discountValue: text('discount_value'),
    discountPaise: integer('discount_paise').notNull().default(0),
    discountReason: text('discount_reason'),
    totalPaise: integer('total_paise').notNull(),
    paidPaise: integer('paid_paise').notNull().default(0),
    /** BL-04 invoice status: Pending (due), Settled, Cancelled */
    status: text('status').notNull(),
    createdAt: createdAt(),
    createdBy: uuid('created_by'),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    cancelledBy: uuid('cancelled_by'),
    cancelReason: text('cancel_reason'),
    /** Package or scheme the bill was made from (RUL-082). */
    packageId: uuid('package_id'),
    /** Who approved a discount above the limit with their PIN (RUL-083). */
    discountApprovedBy: uuid('discount_approved_by'),
    /** SRV services, MED medicines given at the desk (RUL-105) */
    kind: text('kind').notNull().default('SRV'),
  },
  (t) => [index('bill_patient_idx').on(t.patientId), index('bill_date_idx').on(t.branchId, t.billDate)],
);

export const billItem = pgTable('bill_item', {
  id: uuid('id').primaryKey().defaultRandom(),
  billId: uuid('bill_id')
    .notNull()
    .references(() => bill.id),
  position: integer('position').notNull(),
  /** BL-01 service code */
  code: text('code').notNull(),
  description: text('description').notNull(),
  qty: integer('qty').notNull().default(1),
  ratePaise: integer('rate_paise').notNull(),
  amountPaise: integer('amount_paise').notNull(),
});

export const payment = pgTable(
  'payment',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    billId: uuid('bill_id')
      .notNull()
      .references(() => bill.id),
    /** e.g. R/26/000012 */
    receiptNo: text('receipt_no').notNull().unique(),
    /** BL-02 payment method */
    method: text('method').notNull(),
    amountPaise: integer('amount_paise').notNull(),
    reference: text('reference'),
    receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
    receivedBy: uuid('received_by'),
  },
  (t) => [index('payment_bill_idx').on(t.billId)],
);

/**
 * M3: the doctor's answer to a smart assist suggestion, forced check or red flag. Rows are only
 * added: the newest row for a (visit, key) is the answer in force. "confirmed" means the doctor
 * accepted the suggestion or did the check; "dismissed" means not needed, with an optional note.
 * Dismissals are kept so the rules can be tuned (SA-63).
 */
export const assistDecision = pgTable(
  'assist_decision',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visit.id),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patient.id),
    /** Suggestion key: rule code, or code:eye, or code:extra (SA-05:RE). */
    ruleKey: text('rule_key').notNull(),
    ruleCode: text('rule_code').notNull(),
    decision: text('decision').notNull(),
    note: text('note'),
    decidedBy: uuid('decided_by').notNull(),
    decidedByName: text('decided_by_name').notNull(),
    decidedAt: timestamp('decided_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('assist_decision_visit_idx').on(t.visitId), index('assist_decision_rule_idx').on(t.ruleCode)],
);

/**
 * M3: a header item (abnormal value or diagnosis) the doctor cleared with a note (HDR-04: "stays
 * until a normal value is entered or the doctor clears it with a note"). Cleared for the value
 * of that date; a newer value shows again.
 */
export const headerNote = pgTable(
  'header_note',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patient.id),
    /** "flag:TRD-05:RE:2026-12-12" or "dx:<words>:RE" */
    itemKey: text('item_key').notNull(),
    note: text('note').notNull(),
    clearedBy: uuid('cleared_by').notNull(),
    clearedByName: text('cleared_by_name').notNull(),
    clearedAt: timestamp('cleared_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('header_note_patient_idx').on(t.patientId)],
);

/* ------------------------------------------------------------------ attention flags (M3) */

/**
 * A patient to remember: first-time high refraction, proposed LASIK or cataract surgery, fever to
 * recall ... (masters CORE "Attention flags", ATN codes). Open until resolved; staff add follow-up
 * remarks with their name and date.
 */
export const patientFlag = pgTable(
  'patient_flag',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patient.id),
    visitId: uuid('visit_id').references(() => visit.id),
    flagCode: text('flag_code').notNull(),
    note: text('note'),
    /** open or resolved */
    status: text('status').notNull().default('open'),
    /** Date to call the patient back, yyyy-mm-dd. */
    dueDate: text('due_date'),
    raisedBy: uuid('raised_by').notNull(),
    raisedByName: text('raised_by_name').notNull(),
    raisedAt: timestamp('raised_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedBy: uuid('resolved_by'),
    resolvedByName: text('resolved_by_name'),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    resolution: text('resolution'),
  },
  (t) => [index('patient_flag_patient_idx').on(t.patientId), index('patient_flag_status_idx').on(t.status, t.flagCode)],
);

/** Follow-up remarks on a flag (called, no answer, booked ...), append-only. */
export const patientFlagNote = pgTable('patient_flag_note', {
  id: uuid('id').primaryKey().defaultRandom(),
  flagId: uuid('flag_id')
    .notNull()
    .references(() => patientFlag.id),
  /** FUP-xx outcome */
  outcome: text('outcome'),
  note: text('note'),
  byId: uuid('by_id').notNull(),
  byName: text('by_name').notNull(),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
});

/** Each print of a visit (a section, the case paper, the prescription, a surgery estimate), for the "printed" marks. */
export const printLog = pgTable(
  'print_log',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visit.id),
    /** section key (VIS, E-RF ...), or case, rx, estimate */
    what: text('what').notNull(),
    lang: text('lang').notNull().default('en'),
    /** what was printed when it is not in the visit's records (estimate lines) */
    data: jsonb('data'),
    byId: uuid('by_id').notNull(),
    byName: text('by_name').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('print_log_visit_idx').on(t.visitId, t.what)],
);

/** Procedures and services done during a visit, marked by the optometrist or doctor, waiting for the bill at reception. */
export const visitCharge = pgTable(
  'visit_charge',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visit.id),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patient.id),
    /** BL-01 service code */
    serviceCode: text('service_code').notNull(),
    qty: integer('qty').notNull().default(1),
    note: text('note'),
    addedBy: uuid('added_by').notNull(),
    addedByName: text('added_by_name').notNull(),
    addedAt: timestamp('added_at', { withTimezone: true }).notNull().defaultNow(),
    /** set when reception puts it on a bill */
    billId: uuid('bill_id'),
  },
  (t) => [index('visit_charge_visit_idx').on(t.visitId)],
);

/** Staff notes on a patient (RUL-036): shown on the queue, case paper and bill until marked done. */
export const patientNote = pgTable(
  'patient_note',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patient.id),
    note: text('note').notNull(),
    byId: uuid('by_id').notNull(),
    byName: text('by_name').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
    doneAt: timestamp('done_at', { withTimezone: true }),
    doneBy: uuid('done_by'),
  },
  (t) => [index('patient_note_patient_idx').on(t.patientId)],
);

/** Mobile number changes (RUL-037): field mobile or altMobile, the old and new number, who and when. */
export const patientMobileChange = pgTable(
  'patient_mobile_change',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => patient.id),
    field: text('field').notNull(),
    oldValue: text('old_value'),
    newValue: text('new_value'),
    byId: uuid('by_id').notNull(),
    byName: text('by_name').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('patient_mobile_change_patient_idx').on(t.patientId), index('patient_mobile_change_old_idx').on(t.oldValue)],
);

/** Report a problem (RUL-069): a picture of the screen, its code and the patient, for the admin to look at. */
export const problemReport = pgTable('problem_report', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: uuid('organisation_id').notNull(),
  byId: uuid('by_id').notNull(),
  byName: text('by_name').notNull(),
  pcName: text('pc_name'),
  screen: text('screen'),
  path: text('path').notNull(),
  patientId: uuid('patient_id'),
  visitId: uuid('visit_id'),
  note: text('note').notNull(),
  /** PNG data URL of the screen */
  picture: text('picture'),
  at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  closedAt: timestamp('closed_at', { withTimezone: true }),
  closedBy: uuid('closed_by'),
  reply: text('reply'),
});

/**
 * Price list with start dates (RUL-081): every rate change with the date it starts. A change whose date has
 * come is copied into charge_rate (applied_at set); a later change for the same service drops an unapplied one.
 */
export const chargeRateChange = pgTable(
  'charge_rate_change',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: text('code').notNull(),
    ratePaise: integer('rate_paise'),
    active: boolean('active').notNull().default(true),
    fromDate: text('from_date').notNull(),
    setBy: uuid('set_by'),
    setByName: text('set_by_name'),
    setAt: timestamp('set_at', { withTimezone: true }).notNull().defaultNow(),
    appliedAt: timestamp('applied_at', { withTimezone: true }),
    droppedAt: timestamp('dropped_at', { withTimezone: true }),
  },
  (t) => [index('charge_rate_change_code_idx').on(t.code, t.fromDate)],
);

/** Packages and schemes (RUL-082): a named set of services at set rates, added to a bill in one pick. */
export const billPackage = pgTable('bill_package', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: uuid('organisation_id').notNull(),
  name: text('name').notNull(),
  /** [{ code: BL-01 service, qty, ratePaise }] */
  items: jsonb('items').$type<{ code: string; qty: number; ratePaise: number }[]>().notNull(),
  active: boolean('active').notNull().default(true),
  createdBy: uuid('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Day close-out (RUL-085): what the receipts say per payment method, what was counted, the difference. */
export const dayClose = pgTable(
  'day_close',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    branchId: uuid('branch_id').notNull(),
    closeDate: text('close_date').notNull(),
    /** { [BL-02 method]: paise } from the receipts */
    expected: jsonb('expected').$type<Record<string, number>>().notNull(),
    /** { [BL-02 method]: paise } counted or checked by staff */
    counted: jsonb('counted').$type<Record<string, number>>().notNull(),
    differencePaise: integer('difference_paise').notNull(),
    note: text('note'),
    byId: uuid('by_id').notNull(),
    byName: text('by_name').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('day_close_date_idx').on(t.branchId, t.closeDate)],
);

/* ------------------------------------------------------------------ medicines (17 Dec 2026) */

/**
 * What a medicine is (one row per RX-01 option, shipped or the clinic's own RX-01-Lnnnn): its form (RX-03)
 * and contents (CORE "Medicine contents" MCT codes, plus typed words for anything not in that list).
 * Brand names differ; the contents say what it is, so search, doubles and allergy checks go by them.
 */
export const medicineInfo = pgTable('medicine_info', {
  medCode: text('med_code').primaryKey(),
  form: text('form'),
  contents: text('contents').array().notNull().default(sql`'{}'::text[]`),
  contentsText: text('contents_text'),
  /** Pack (RUL-105, see shared/src/dispense.ts): piece / ml / gram / whole, what one pack holds, its name and price */
  packKind: text('pack_kind'),
  packSize: doublePrecision('pack_size'),
  packName: text('pack_name'),
  pricePaise: integer('price_paise'),
  /** may a pack be opened and sold by the piece / gram */
  sellLoose: boolean('sell_loose'),
  /** ml in one teaspoon / grams in one dose of powder */
  doseAmount: doublePrecision('dose_amount'),
  updatedBy: uuid('updated_by'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * A medicine's standard values (RUL-096): filled in when it is picked, so most lines are one pick. Kept per
 * specialty (RUL-103; '' = the whole clinic): the same drug is given differently by an eye doctor and a GP.
 */
export const medicineStandard = pgTable(
  'medicine_standard',
  {
    medCode: text('med_code').notNull(),
    specialty: text('specialty').notNull().default(''),
    dose: text('dose'),
    often: text('often'),
    durNum: text('dur_num'),
    durCode: text('dur_code'),
    eye: text('eye'),
    /** RX-07 instruction codes (food timing ...) */
    notes: text('notes').array().notNull().default(sql`'{}'::text[]`),
    updatedBy: uuid('updated_by'),
    updatedByName: text('updated_by_name'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.medCode, t.specialty] })],
);

/**
 * Medicines given at the desk (RUL-105): one row per ticked prescription line on a medicine bill. 'billed'
 * until the bill is paid in full, then 'out' (taken from stock). A cancelled bill makes its rows 'void'
 * (not yet out) or 'returned' (back into stock). The pharmacy module (PHA) reads these as stock-out and
 * fills batch_id (first expiry, first out).
 */
export const medicineDispense = pgTable(
  'medicine_dispense',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    visitId: uuid('visit_id').references(() => visit.id),
    billId: uuid('bill_id').references(() => bill.id),
    entryId: text('entry_id'),
    medCode: text('med_code').notNull(),
    qty: doublePrecision('qty').notNull(),
    unit: text('unit').notNull(),
    packs: doublePrecision('packs'),
    pieces: doublePrecision('pieces'),
    amountPaise: integer('amount_paise').notNull(),
    status: text('status').notNull(),
    batchId: uuid('batch_id'),
    outAt: timestamp('out_at', { withTimezone: true }),
    createdBy: uuid('created_by'),
    createdAt: createdAt(),
  },
  (t) => [index('medicine_dispense_visit_idx').on(t.visitId), index('medicine_dispense_med_idx').on(t.medCode, t.status)],
);

/** What was sent to the patient after a visit (follow-up box): WhatsApp or email, which sections, how. */
export const visitSend = pgTable(
  'visit_send',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    visitId: uuid('visit_id')
      .notNull()
      .references(() => visit.id),
    /** whatsapp | email */
    channel: text('channel').notNull(),
    sentTo: text('sent_to'),
    /** comma-separated SND codes */
    sections: text('sections'),
    /** server (clinic mail account) | manual (staff sent it from WhatsApp / their mail app) | failed */
    how: text('how').notNull(),
    error: text('error'),
    sentBy: uuid('sent_by'),
    sentAt: timestamp('sent_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('visit_send_visit_idx').on(t.visitId)],
);

/* ------------------------------------------------------------------ organisation setup (Z1, Dec 2026) */

/**
 * Doctor details (Z1 step 4): one row per doctor, keyed by their user row. A doctor without a login is a user row
 * with login_enabled false, so appointments, visits and prints point at one id either way.
 */
export const doctorProfile = pgTable('doctor_profile', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => appUser.id, { onDelete: 'cascade' }),
  organisationId: uuid('organisation_id').notNull(),
  title: text('title'),
  qualification: text('qualification'),
  registrationNo: text('registration_no'),
  council: text('council'),
  /** Module code of the doctor's own specialty (OPH, OPT, AYU, PAE; CORE = general): sets their defaults. */
  specialty: text('specialty').notNull().default('CORE'),
  departmentId: uuid('department_id'),
  /** CORE "Form lists" DRK: full-time, part-time, visiting, on call, by appointment */
  kind: text('kind').notNull().default('DRK-01'),
  branchIds: jsonb('branch_ids').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  phone: text('phone'),
  email: text('email'),
  feePaise: integer('fee_paise'),
  followUpFeePaise: integer('follow_up_fee_paise'),
  slotMinutes: integer('slot_minutes'),
  maxPerDay: integer('max_per_day'),
  signatureLine: text('signature_line'),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Staff details (Z1 step 5), keyed by their user row like doctors. */
export const staffProfile = pgTable('staff_profile', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => appUser.id, { onDelete: 'cascade' }),
  organisationId: uuid('organisation_id').notNull(),
  /** CORE "Form lists" STD */
  designation: text('designation').notNull(),
  departmentId: uuid('department_id'),
  phone: text('phone'),
  email: text('email'),
  joinedOn: text('joined_on'),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** Departments (Z1 step 3): each runs one specialty in some branches. */
export const department = pgTable('department', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: uuid('organisation_id').notNull(),
  code: text('code').notNull(),
  name: text('name').notNull(),
  specialty: text('specialty').notNull().default('CORE'),
  branchIds: jsonb('branch_ids').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
  active: boolean('active').notNull().default(true),
  createdAt: createdAt(),
});

/** Timings (Z1 step 6): branch hours (doctor_id null) and doctor sittings; see shared/src/schedule.ts. */
export const sitting = pgTable(
  'sitting',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    organisationId: uuid('organisation_id').notNull(),
    branchId: uuid('branch_id'),
    doctorId: uuid('doctor_id').references(() => appUser.id, { onDelete: 'cascade' }),
    pattern: text('pattern').notNull(),
    weekdays: jsonb('weekdays').$type<number[]>().notNull().default(sql`'[]'::jsonb`),
    weeks: jsonb('weeks').$type<number[]>().notNull().default(sql`'[]'::jsonb`),
    monthDays: jsonb('month_days').$type<number[]>().notNull().default(sql`'[]'::jsonb`),
    dates: jsonb('dates').$type<string[]>().notNull().default(sql`'[]'::jsonb`),
    fromTime: text('from_time').notNull(),
    toTime: text('to_time').notNull(),
    session: text('session'),
    slotMinutes: integer('slot_minutes'),
    maxPatients: integer('max_patients'),
    validFrom: text('valid_from'),
    validTo: text('valid_to'),
    note: text('note'),
    rowNo: integer('row_no').notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index('sitting_doctor_idx').on(t.doctorId), index('sitting_branch_idx').on(t.branchId)],
);
