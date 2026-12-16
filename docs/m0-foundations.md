# M0 foundations: what is built and how M1 follows

## Gate for M0

From the plan: *all masters load and every code matches the module index.* It is checked twice.

1. **On the files** (`masters/src/gate.ts`, `npm run masters:check`):
   - every module file named in the index's *Modules* sheet exists and has sheets;
   - every row of the index's *Code map* (25,434 codes) is found in the module, file and sheet it names;
   - every coded row in a module data sheet is in the Code map (review sheets such as *Clean-up log* and
     *Check these* quote other codes and are exempt);
   - no data sheet has the same code twice with different content (A-constants, Naming key and Value
     ranges legitimately repeat a code per machine / per module);
   - every option's *Module* and *Field owner* tag names a listed module;
   - a specialty's Naming key that lists a core field it adds options to must match a field in the
     owner's Naming key;
   - warning only: a code whose prefix is not in the *Prefix register* for its module.
2. **On the database** (`/api/masters/status`, `npm run masters:load`): row, coded-row, option, field,
   module and code-map counts in PostgreSQL equal those of the checked pack.

## Data model so far

- `organisation`, `branch`: every user (and every clinical record from M1) carries both, so the
  multi-branch choices in the plan need no rewrite.
- `app_user`, `user_grant` (user x ACS section x view/edit), `session`.
- `activity_log`: append-only, hash-chained (`drizzle/0001_activity_log_append_only.sql`).
- Masters: `master_pack` (each pack applied, gate result, what changed), `master_module` (with the
  clinic's on/off switch), `master_prefix`, `master_field`, `master_option`, `master_sheet`,
  `master_item` (every row of every sheet as JSON, so nothing in the workbooks is lost before it has a
  typed table), `master_code_map`.
- `backup_run`, `app_setting`.

## Access sections

Sections use a new prefix **ACS** (owned by CORE), defined in `shared/src/access.ts`. Role templates
reuse the CORE fabric catalogue codes (FAB-ROLE-03, -04, -07, -12, -15). **To do:** register ACS in
the module index *Prefix register* the next time the masters are regenerated.

## Not in M0 (by design)

- Hourly point-in-time backups (PostgreSQL WAL archiving): configured by the installer, M5.
- Full restore wizard and restore into a scratch database for the monthly drill: M1 (the M0 drill
  decrypts, checks the checksum and reads the dump's table of contents).
- HTTPS certificate, Windows service, installer, licence: M5.
- Hindi and Gujarati screen text: the columns exist (`label_hi`, `label_gu`); translation files come with M1 screens.

## How M1 builds on this

M1 (core platform) adds, on these foundations: patient registration with IDs like `AVC-26-000123`
(old NetraClinix number kept), consent at registration, reception queue and appointments, the GP case
paper generated from the CORE master fields (VIS, HX, DX, INV, RX, ADV ...), coded observations with
*performed by* on every section, billing and receipts from the charge heads, A4/A5 prints on the
clinic letterhead, the restore wizard, and Hindi/Gujarati screen text. The gate for M1 is one full
visit from registration to bill on the test PCs.
