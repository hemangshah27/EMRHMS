import { sql } from 'drizzle-orm';
import {
  bigint,
  boolean,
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
  createdAt: createdAt(),
});

export const branch = pgTable('branch', {
  id: uuid('id').primaryKey().defaultRandom(),
  organisationId: uuid('organisation_id')
    .notNull()
    .references(() => organisation.id),
  name: text('name').notNull(),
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
  active: boolean('active').notNull().default(true),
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
