# AVC EMR

One software for a clinic or hospital: EMR, hospital management (HMS) and HealthHR with payroll.
It runs on **one server PC inside the clinic**; every other PC opens it in Chrome or Edge over the
clinic's own LAN or Wi-Fi. No internet is needed for daily work.

The plan behind this code is the *AVC EMR technical plan* (milestones M0 to M6). This repository is
at **milestone M3: eye clinical assist** (M0 foundations, M1 core platform and M2 eye examination are below it).

## What M0 gives you

| Part | What it does |
| --- | --- |
| **Masters** | Reads `module-index.xlsx` and the 13 module workbooks in `masters/source/`, checks them, and loads every list into the database. Codes are stored exactly as written and never change. |
| **M0 gate** | Confirms that every one of the 25,949 codes in the module index's Code map is in its module file and sheet, that no module file has a code the index does not know, and that the database holds exactly what was checked. |
| **Users and tick-box access** | Each person has a login. An admin ticks View and Edit per section (registration, vision and refraction, billing, reports, settings ...). Templates (Receptionist, Optometrist, Doctor, Billing, Admin) fill the grid in one click. The server checks the tick boxes on every request. |
| **Activity log** | Every sign-in, failed sign-in, change and backup is recorded with who, when, which PC, and before/after values. The database itself refuses to edit or delete log entries, and each entry is chained to the previous one by a hash, so tampering is detectable ("Check the log has not been changed"). |
| **Encrypted backups** | Nightly backup (the first of each month is kept as the monthly archive), AES-256-GCM encrypted, copied to a USB drive folder when it is plugged in, old files pruned, and a monthly automatic "does it open" check. A recovery key is printed at setup; with it a backup opens on a new PC, and without it nobody can open one. |
| **First-run setup, sign-in, switch user, auto-lock** | Setup creates the clinic, the first admin and the backup key. "Switch user" keeps a shared PC usable by reception and the optometrist. Screens lock after 10 minutes without use. |

## What M1 adds

| Part | What it does |
| --- | --- |
| **Patient registration** | Patient IDs like `AVC-26-000123` (clinic code, year, running number). The NetraClinix number is kept as the old ID and is searchable. Consent (CF-GEN-01) must be ticked to register. Possible duplicates (same mobile and name or birth date, or same old ID) are shown before saving. Age can be typed instead of a birth date. |
| **Queue and appointments** | Today's queue with token numbers, Waiting / With doctor / Done. Appointments by day; an arrived appointment joins the queue. A new caller can be booked by name and mobile and registered on arrival. |
| **GP case paper** | Complaints, vitals, history, diagnosis, investigations, medicines, advice and procedures, all built from the CORE masters. Every value is saved as a coded observation, and each section shows who did it and when. A correction never deletes: the old value is kept as cancelled. |
| **Billing** | Bills from the clinic's price list (the BL-01 services of the switched-on modules), discounts with a reason, part payments with receipt numbers (`AVC/R/26/000001`), cancellation kept on record. Day summary report by payment method. |
| **Prints** | A4 case paper, A5 or A4 prescription, A4 or A5 bill with receipts, on the clinic letterhead set in Settings. |
| **Restore wizard** | Pick a backup (backup folder or USB drive), check it opens in a scratch copy, then restore with the printed recovery key and the word RESTORE. A safety backup of the current data is taken first. |
| **Hindi and Gujarati** | Screen text follows each user's language. The translations are first drafts and need a check by a native speaker. |

See [docs/m1-core-platform.md](docs/m1-core-platform.md) for details.

## What M2 adds

| Part | What it does |
| --- | --- |
| **Eye visit** | With OPH/OPT switched on, a visit shows a left rail and the eye sections: vision (chart used + LogMAR), refraction and glasses Rx, keratometry, IOP with Schiotz tables, anterior and posterior segment RE/LE side by side with "All normal" and "Same for LE". |
| **Diagrams** | Anterior segment and fundus drawings, mouse-first. Stamps also tick the coded finding. |
| **A-scan and IOL power** | SRK/T, Holladay 1, Hoffer Q, Haigis, SRK II with the IOL library (IOLCon) and clinic lens list; click a power to choose it. |
| **ICD-10** | Code suggested for each diagnosis, changeable. |
| **Prints** | Eye prescription (A4/A5), glasses Rx (A5), case paper with the eye sections and diagrams. |
| **Access** | New tick box ACS-14 for IOP, keratometry and A-scan. |

See [docs/m2-eye-examination.md](docs/m2-eye-examination.md) for details.

## What M3 adds

| Part | What it does |
| --- | --- |
| **Clinical assist panel** | Beside the visit: smart assist (SA), forced checks (FC) and red flags from the masters. The doctor answers each with an action button, OK or Not needed (with a note). Some hold a step: SA-02 (ADD at 40+) holds the glasses Rx, SA-31 / FC / allergy hold closing the visit. |
| **Diagnosis workups** | Picking a diagnosis opens its workup (DW-01..36): symptoms, signs, tests and result values with units and usual ranges (red when outside). The doctor can add own items. |
| **Grades** | Each diagnosis line has a Grade column with the scales that fit (GR, 54 scales) and the criteria table one click away. |
| **Header strip** | Active diagnoses with grade, abnormal values in red with date and change, pending items and alerts, carried from earlier visits; "+N more" opens the full list; a flag can be cleared with a note. |
| **History and trends** | Visit list, two case papers side by side, trend table and graph (normal band), grade change over a chosen period with myopia D/year, treatment timeline. |
| **Masters** | ICD-10 eye list now in OPH masters (ICD-, ICDW- codes); option groups (OGR) and vitals value ranges in CORE. |
| **History** | Past history as a short grouped tick list (CORE "Quick picks", QPK), the rest searched, "+ add to tick list" pins an item for the clinic. Family history: tick a condition, then who has it (F, M, Bro, Sis, Sib, S, D). |
| **Family check-up advice** | SA-67 (inherited eye diagnosis), SA-68 (diabetes / BP), SA-69 (close relative has an eye disease): one click adds the advice line. |
| **Occupation** | Several allowed (CORE list OCC, clinic's own OCC-Lxx); Driver opens what they drive (OCV: bike, car, bus, train, aircraft, ship). Same value at reception and on every visit screen, with who set it. Report "Patients by occupation" with period, diagnosis filter and CSV export. |
| **Smaller fixes** | Sole doctor picked by default; compact registration form with upcoming appointments; grouped modifiers (severity / grade / course / location); vitals hover range and mouse-wheel steps. |

See [docs/m3-eye-clinical-assist.md](docs/m3-eye-clinical-assist.md) for details.

## Core review (after M3)

Eye additions paused while the CORE screens were checked against the clinic's fewer-clicks rules:
mouse-wheel "+ add" lists that no longer add on every turn, inline cancel reasons in place of pop-ups,
Enter moves to the next box, keyboard patient search on New bill and Book, queue by keyboard, a Home
screen with today's work, screen codes from the naming guide in the top bar, small form lists moved into
the CORE masters (SEX, BLG, APM, VCX, BCX), and a phone layout with a home-screen app (PWA).
See [docs/core-review.md](docs/core-review.md).

## Folders

```
shared/    types and rules used by both server and screens (access sections, templates, request checks)
masters/   source/ = the coded master workbooks; src/ = reader, master pack builder and the M0 gate
server/    Node.js + Fastify + Drizzle + PostgreSQL: API, migrations, activity log, backups
client/    React + Vite browser app
installer/ Windows installer (M5)          portal/  registration, licence and update portal (M5)
docs/      notes for developers and IT
```

## Running it on a PC (developer or IT)

You need **Node.js 22 LTS** and **PostgreSQL 16** (on Windows, the EDB installer; tick "Command Line Tools").

1. Create a database and a user (in psql or pgAdmin):
   ```sql
   CREATE ROLE avc LOGIN PASSWORD 'choose-a-password';
   CREATE DATABASE avc OWNER avc;
   ```
2. In this folder:
   ```bash
   npm install
   copy .env.example server\.env      # Windows   (cp .env.example server/.env on Linux/macOS)
   ```
   Edit `server/.env`: set `DATABASE_URL` to the database above, and `AVC_PG_BIN` to PostgreSQL's `bin` folder.
3. Check the masters, then build and start:
   ```bash
   npm run masters:check      # prints "GATE PASSED: 25949 codes match the module index."
   npm run build              # builds the browser app
   npm start                  # creates the tables, loads the masters, serves on port 8080
   ```
4. Open `http://localhost:8080` on the server PC, or `http://<server-ip>:8080` from another PC
   (set `HOST=0.0.0.0` in `server/.env` to allow other PCs). The first screen is the one-time setup.
   **Print the recovery key it shows.**

For development with live reload, run `npm run dev:server` and `npm run dev:client` in two
terminals and open `http://localhost:5173`.

### Useful commands

| Command | What it does |
| --- | --- |
| `npm run masters:check` | Read the master files and run the M0 gate, without touching the database |
| `npm run masters:load` | Load the masters into the database and run the gate again on what was stored |
| `npm run backup:now` | Take a backup now and check that it opens |
| `npm test` | All automated tests (needs a PostgreSQL database `avc_test`; see below) |
| `npm run typecheck` | Type-check every package |

Tests use `postgres://avc:avc@localhost:5432/avc_test` unless `TEST_DATABASE_URL` is set. The test
database is wiped on every run, so never point it at real data.

## Changing the masters

The workbooks in `masters/source/` are generated by the project's master builders
(`masters/tools/split_modules.py` in the project files) and are copied here unchanged. To change a
list, change the builder, regenerate, copy the new files into `masters/source/`, run
`npm run masters:check`, and commit. On the next start the server loads the new pack: new codes are
added, renamed labels and retirements are applied, and nothing is ever deleted. Each load is
written to the activity log with what changed.

## Security notes

- Passwords: Argon2id. Sessions: server-side, cookie is HTTP-only, sign-in is rate-limited.
- Every protected request checks the user's tick boxes on the server, not only in the screen.
- The activity log is append-only in the database (triggers refuse UPDATE, DELETE and TRUNCATE) and
  hash-chained. See `docs/database-roles.sql` for the separate runtime role the installer will use.
- Backups are encrypted; the data key lives in `AVC_DATA_DIR/keys` on the server PC and is wrapped
  by the owner's recovery key inside each backup. Turn on BitLocker on the server PC.
- HTTPS on the LAN with a clinic certificate comes with the installer (M5).
