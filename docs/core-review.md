# Core review (December 2026)

The doctor paused new eye (OPH/OPT) work so the CORE platform could be checked against the clinic's
standing rules first:

- as few clicks as possible: forms that are always needed stay open; point and turn the mouse wheel to
  choose; a click or Enter saves; Tab and the arrow keys work everything without a mouse;
- one shared value shown the same at every desk; the clinic's only doctor picked by default;
- every list kept in the master workbooks, with codes.

## Gaps found and what was done

| # | Screen | Gap | Fix |
|---|---|---|---|
| 1 | B1 Billing, B3 Estimate, O1 Case paper | Turning the mouse wheel over a "+ add…" list added one item per turn of the wheel | `AddSelect`: the wheel and arrows only move through the list; a click or Enter adds |
| 2 | R1 Queue, B1 Bill | Cancelling opened a browser pop-up for the reason (blocks the screen, no list) | Inline cancel box: one click on a reason from the masters (VCX visit, BCX bill), note if needed, Esc closes |
| 3 | R2 New patient, R3 Book | Enter in a text box sent the form, though the hint says "Enter next box" | Forms marked `data-enter-next`: Enter moves to the next box; Enter on the button saves |
| 4 | R2, R3 | Sex, blood group and appointment length were written in the code | CORE "Form lists" sheet: SEX-01..03, BLG-01..08, APM-01..05 (+ VCX-01..06, BCX-01..05). "Saved as" keeps what records store (M, A+, 10) |
| 5 | B1 | "New bill" sent the user to the Patients screen | New bill opens a patient search: type, ↓, Enter |
| 6 | R3 | Patient search results could only be clicked; time always started at 10:00 | Same keyboard search; time starts at the next 5-minute slot |
| 7 | R1 | Rows could not be reached by keyboard; "Mine only" reset on every visit | Tab to a row, ↑ ↓ move, Enter opens the case paper; "Mine only" remembered on the PC |
| 8 | H1 Home | Still said "milestone M0, patient screens arrive in M1" | Today's work: waiting / with doctor / done, appointments today, money received, one tap to each desk; status cards for admins only |
| 9 | All | No way to name a screen in an instruction | Screen code from the naming guide in the top bar and the menu (H1, R1, R2, R3, R7, O1, O7, B1, B3, P1, G2, Z2..Z6) |
| 10 | All (phone) | Menu filled half the screen, tables ran off the edge, case paper wider than the phone | Phone layout: bottom bar (Queue, Patients, Appointments, Billing) + Menu, queue rows as cards, one-column case paper, 16 px boxes (no zoom on tap) |
| 11 | All (phone) | No home-screen app | Web app manifest, icons, service worker (screens only, never patient data) |
| 12 | All (touch) | Hover-to-focus could jump the focus on a touch screen | Hover focus only with a real mouse |

Not changed (waiting for the doctor): a separate *Sort order* column for lists, so the order shown does
not depend on the codes. Proposed, not yet approved.

## Phone: home-screen app on the clinic Wi-Fi

1. Phone on the clinic Wi-Fi. Open Chrome (Android) or Safari (iPhone) at `http://<server-ip>:8080`.
2. Android: menu ⋮ → *Add to Home screen*. iPhone: Share → *Add to Home Screen*.
3. Sign in once; the icon opens the software like an app.

Browsers allow a full installed app (own window, works with the server briefly out of reach) only on
`https://` addresses. Until the installer sets up HTTPS on the LAN (M5), the home-screen icon opens the
software in a browser tab; everything works the same. No patient data is kept on the phone either way.
A store app (Play Store / App Store) can come later.

## Function keys and Alt keys (added after the review, doctor's request)

**F1 to F12.** Each user picks what each key does on *Z7 My function keys* (top bar: Keys, or Alt + Y);
the choice is saved on the server, so it follows the user to any PC. The actions and the clinic defaults
are in CORE "Function keys" (FNK-01..12). Defaults:

| Key | Action |
|---|---|
| F1 | Book or change an appointment (opens booking with the selected patient filled in) |
| F2 | New patient form |
| F3 | New bill for the selected patient (and their visit) |
| F4 | Add medicines / services to the bill (opens the "+ Add" list) |
| F5 | Bill paid: take the whole amount, save the bill, open WhatsApp with the follow-up date message |
| F6 | Queue · F7 Case paper of the selected patient · F8 Find a patient |
| F9–F12 | Free (WhatsApp message, print, home, switch user can be put on them) |

The *selected patient* is the one clicked or tabbed to in the queue or patient list, or the one whose page,
case paper or bill is open; the name shows in the key line at the bottom of the screen. A key with an
action stops the browser's own use of it (F5 no longer reloads); a key left blank keeps its usual use.

**Follow-up message.** CORE "Message templates": MSG-01 (with date) and MSG-02 (no date). The date is the
visit date plus the follow-up chosen in Advice (ADV-04, e.g. 2 weeks). Phase 1 is offline, so the server
sends nothing: the key opens `wa.me` on that PC with the patient's number and the message typed in, and
staff press Send. This needs WhatsApp (desktop app or web) and internet on that PC only. The text is also
copied, so it can be pasted into SMS if there is no WhatsApp.

**Alt keys.** Alt + the underlined letter in the top bar opens that screen (CORE "Alt keys", ALT-01..12):
H Home, Q Queue, P Patients, A Appointments, B Billing, R Reports, S Settings, U Users, M Masters,
L Activity log, K Backups, Y My function keys. D, E and F are left to the browser. On the case paper,
Alt + 1 to 9 jumps to a section (the number shows beside it in the section list), and the GP case paper
now has the section list too.

## Screen rules, patient timeline, family linking (16 Dec)

**Screen rules (Z2 Settings > Rules).** CORE "Screen rules" RUL-001..013. Each rule belongs to a screen code,
section and field, and is switched On / Off or given a number. Every new feature gets a rule, and any extra
input it asks for applies only when its rule is on.

**Patient timeline.** Arrival is when the patient joins the queue. Each area (CORE "Patient areas" ARE-01..10)
has a start and end; an area shows only when its module is switched on, so pharmacy, optical and HMS plug in
by a masters row. Call in starts Doctor, Complete ends it, opening the bill starts Billing and saving it ends
it; other areas are picked in "Now at" (queue and case paper). Reports: RPT-24 each area and the bottleneck,
RPT-32 live waiting badge (amber / red after RUL-011 / RUL-012 minutes), RPT-33 per staff member, RPT-34 peak
hours, RPT-35 expected wait at reception (RUL-013), RPT-36 total visit time (CSV).

**Family linking.** A mobile number already on file is a family, not a duplicate: registration lists the
patients on it and one click on a relation (Form list FRL-01..14, relation to the main member) attaches the
new patient and copies the address. The patient page shows the family, main member first, with "check-up due"
for members not seen in a year.

## Approved backlog (16 Dec) and PR plan

PR 7 holds everything above. The rest goes in later PRs, in this order. Every item gets an on/off rule (RUL) in the related Settings section; extra inputs show only when it is on.

| PR | Items | Status |
|---|---|---|
| A. Case paper toolbar | One shared section toolbar: copy from a past visit, copy from another patient, apply template, save as template (disease templates, full or partial), edit, print; keyboard shortcuts; 10-second Undo; autosave drafts; visit lock after 24 h with a logged reason | Built |
| A2. Full width | Full-width screens, boxes each user can arrange and lock (RUL-021), two-line case paper header, eye status ticks | Built |
| B. Front desk | Quick re-visit, doctor's day planner, Hindi / Gujarati names, staff notes on a patient, "who referred you" source, Ctrl+K command bar, per-user favourites, one-box search across names, mobiles, bills and diagnoses (with Ctrl+K), mobile number change history, allergy / high-risk red banner on every screen and print, Report a problem button (screenshot + screen code + patient). Large text / high contrast moved to the display plan (Z8). QR token moved to the token plan | Built (PR 10) |
| C. Money | Package and scheme billing, discount approval by PIN, revenue per patient and service, daily cash / UPI / card close-out, pending dues flag at the next visit, price list with effective dates (old bills keep old rates) | Built (PR 12) |
| D. Follow-up and reports | Missed follow-up list with WhatsApp reminder, no-shows by patient and weekday, birthday and age-based recalls, daily tasks list assigned to staff, staff activity report, owner day summary + WhatsApp closing text, 1 to 5 feedback at billing by staff and area, doctor leave / holiday calendar that blocks and moves bookings, patient visit summary in their language (print / WhatsApp) | To do |
| E. Desk and safety | Print queue per desk (printer, A4 / A5) and reprint from history, shift handover note at sign-in, offline safety warnings, documents from the phone camera, practice mode with dummy patients, on-screen signature for consent and registration, full record PDF export for the patient, opening / closing daily checklist | To do |
| Token plan | QR, printed and simple tokens, displays, camera attendance: planned first in its own thread, sized to the setup | Planning |

## Section toolbar, Undo, drafts, visit lock (PR A)

Every case paper section and eye card has the same buttons (CORE "Section toolbar" STB-01..07). The keys work
while the cursor is in that section:

| Button | Sub-options | Keys | Rule |
|---|---|---|---|
| ⟲ Past visit | this patient's earlier visits with the section filled; Replace or Add | Ctrl+Shift+L | RUL-014 |
| ⇆ Other patient | find the patient, pick a visit; Replace or Add (the look is logged) | Ctrl+Shift+O | RUL-015 |
| ▤ Template | this section, or all sections the template fills; Replace or Add | Ctrl+Shift+T | RUL-016 |
| ＋ Save as template | name it (e.g. the disease), tick the sections on screen, clinic or only me | Ctrl+Shift+S | RUL-016, RUL-017 |
| ✎ Edit | a locked visit opens with a reason, kept in the activity log with each change | Ctrl+Shift+E | RUL-020 (hours, 0 = never) |
| Print | the section print button, as before | | |
| Undo | 10 seconds after a section save or a visit cancel | Ctrl+Shift+Z | RUL-018 |

Copying or applying only fills the form; nothing is saved until Save. "Add" keeps what is there and fills the
rest (repeat lines are added). Unsaved changes are kept on the PC while typing and offered back when the case
paper is opened again (RUL-019). Templates live in table case_template and are retired, never deleted.

## Full width and arranged boxes (17 Dec)

Screens now use the whole width; the new patient form spreads into 4 or 6 columns as its box gets wider, so on a
1920-wide screen R2 needs no scrolling. Each user can press **🔓 Arrange boxes** (top right of R2 Patients and
G2 Reports), drag a box by its blue bar into another column or place (or use ◀ ▲ ▼ ▶), pick 1 to 4 columns and
widen or narrow each (− +), then **🔒 Lock**. The arrangement is saved on the server for that user and follows
them to any PC; **Default** puts the screen back. Switched by RUL-021. More screens get boxes as they are built.

## Front desk (PR B, 17 Dec)

Every item has its tick in Settings > Rules (Z2). Rule codes RUL-036..039 and RUL-069..074 (RUL-032..035 belong to the vitals work, 022..031 to the display plan, 040..068 to the token plan; module-index "Reserved codes").

| Item | Where | Rule |
|---|---|---|
| Red banner: allergies and a new "High-risk note" (e.g. on blood thinners, one-eyed) | R7 patient page, O1 case paper header, B1 new bill, ⚠ mark on R1 queue rows, every print (boxed) | RUL-038 |
| Staff notes on a patient: add on the patient page; open notes show as yellow lines on the case paper and bill, 📝 on the queue row, "Done" clears | R7, O1, B1, R1 | RUL-036 |
| Mobile number history: old number, new number, who, when; search finds a patient by an old number | R7 (under the mobile), Ctrl+K | RUL-037 |
| One search box, Ctrl+K or 🔍 in the top bar: names (also Hindi / Gujarati), mobiles, patient IDs, old IDs, bill numbers, diagnoses (name, ICD-10 or written), plus every screen and F-key action. ↑ ↓ Enter, Esc | every screen | RUL-039 |
| Favourites: ☆ on a screen or action in the search box; starred ones show in the top bar, per user | top bar | RUL-072 |
| ⚑ Problem: takes a picture of the screen, then asks what went wrong; sends screen code, PC name and the selected patient to the admin. Admin sees, opens the picture, replies and closes | Z5 Activity log, "Problems reported" | RUL-069 |
| ↻ Re-visit: one click adds a returning patient to today's queue with the last doctor and reasons | R2 patient list rows, R7 | RUL-070 |
| Doctor's day planner: hour by hour, booked patients, walk-ins, minutes still free; click a free hour to fill the booking time | R3 Appointments | RUL-071 |
| Name in Hindi / Gujarati box (already searched by every search) | R2 | RUL-073 |
| "Who referred" source and name at registration; report RPT-37 "Referral sources" by month, with CSV | R2, G2 Reports | RUL-074 |

Database: migration 0015_front_desk (patient.risk_note, app_user.favourites, tables patient_note, patient_mobile_change, problem_report).

## Money (PR C, 17 Dec)

Every item has its tick in Settings > Rules (Z2): RUL-081..086. Reports RPT-38 and RPT-39.

| Item | Where | Rule |
|---|---|---|
| Price list with start dates: "New rates start on" a date; a later date waits (shown as "Next rate"), bills already made keep their own rates; each change is kept with who set it | Z2 Settings, price list | RUL-081 |
| Packages and schemes: a named set of services at set rates; "+ Add a package…" on a new bill brings all its lines; the bill remembers the package | Z2 (make), B1 (use) | RUL-082 |
| Discount approval: above the limit (% of the bill) the bill needs the PIN of a user with Settings edit access; that user sets the PIN on Z7 My function keys; the approver is kept on the bill | B1, Z7 | RUL-083 (off at start), RUL-084 (limit, 10%) |
| Day close-out: receipts per payment method beside what was counted (cash) or checked (UPI, card); a difference needs a note; closing again keeps the earlier close | B1 Billing, "Close the day"; G2 "Day close-out" (RPT-39) | RUL-085 |
| Pending dues: unpaid bills with links on the patient page, case paper header, the next bill and the bill page; ₹ mark on queue rows | R7, O1, B1, R1 | RUL-086 |
| Revenue by service and by patient for a period, with discount, paid and due, CSV | G2 Reports (RPT-38) | |

Database: migration 0016_money (charge_rate_change, bill_package, day_close; bill.package_id, bill.discount_approved_by; app_user.approve_pin_hash).

## New patient form: country codes, dates by part, payer details (17 Dec)

The doctor's notes on the R2 screenshot. Each has a switch in Settings > Rules.

- **Country code (RUL-087).** A small box before the mobile and the other phone picks the country (CORE "Country codes" CCD-01..21: dial code, fewest and most digits, WhatsApp yes/no). Empty = the clinic's default country. The record keeps the CCD code beside the number (migration 0017: `patient.mobile_cc`, `alt_mobile_cc`). The WhatsApp message uses each number's own country and skips a landline (CCD-02) for the other number. Settings > Rules RUL-003 now picks the default country by name and sets its digits in RUL-002.
- **Dates by part (RUL-088).** The mouse wheel changes only the day, month or year under the pointer; the other parts stay (day 31 → 1 stays in the month, 29 Feb → 28 Feb in the next year). Up / down keys do the same on the part with the cursor (the browser's own); in an empty date box they start from today. Off = the whole date moves a day, as before. Works in every date box (client `wheel.ts`).
- **Payer details (RUL-089, RUL-090).** When the payer is not Self pay, boxes from CORE "Payer details" (PYD-01..14) show for that payer: insurance company (INS list), TPA (TPA list), policy no., member / card ID, policy holder and relation (PHR), valid till, sum insured; company and employee ID for corporate; scheme (GVS: PM-JAY, MA card, CGHS, ECHS, ESIC, NPCBVI ...) and card no. for government schemes; sponsor for charity. Pick or type. Saved in `patient.payer_details`; shown on the patient page. RUL-090 (off) makes the Required boxes compulsory. Claim, pre-authorisation and approved amount belong to an admission or bill and come with HMS.
- BP systolic / diastolic wheel goes with the vitals work (PR 11).

## Complaint lines and specialty defaults (17 Dec)

- **Since (RUL-091).** A number box first (type it or turn the wheel), then the unit picked from two groups: "With a number" Minutes, Hours, Days, Weeks, Months, Years, and "Without a number" Just now, Today, Since birth, Since childhood (that group clears and greys the number). Saved as the unit code with the number (VIS-04 + value_num). New VIS-04-018/019; Hour, Day, Week, Month, Year renamed to plurals (Clean-up log). The old ready phrases (1 week, 2-3 days ...) stay for old records and for RUL-091 Off.
- **Frequency.** Grouped like Severity: Pattern (one) Constant, Intermittent, Occasional; How often (one) Several times a day, Daily, Weekly, Monthly; When (one or more) On waking up, In the morning, In evening, At night, On reading / near work, On screen use, In bright light / sun, After meals, On exertion / walking (VIS-05-008..016).
- **Site (RUL-092, RUL-093).** A Site column on each complaint line (VIS-03): Side (Right / Left / Both sides), Eye (eye module only), Head and neck, Chest belly and back, Arms and legs, Whole body (VIS-03-007..035). Shown when the eye module is off; eye clinics keep RE / LE / BE and can add the column with RUL-093. The RE / LE / BE box now shows only when the eye modules are on.
- **Specialty defaults.** CORE sheet "Specialty defaults" (SPD-001..): specialty module x field -> options shown first, in order. Every option stays offered; when the module is on, its options come first ("Common in Ophthalmology / Optometry" group on top, or top of a plain list). Nothing is filled in by itself. Rows for OPH, OPT, PAE, AYU now, and for planned ENT, AUD, DER, DEN, GYN, PHY, SUR, so the chart is ready to review; add a row for any section.

## Since clean-up, wheel on grouped picks, new version notice (17 Dec)

- Old Since phrases (1 day, 2-3 days, 1 week, 2 weeks, 1 month, 3 months, 6 months, 1 year, More than 1 year: VIS-04-005..013) are retired; Since is a number + unit only. Old records still read them.
- Grouped picks (Site, Since unit, Frequency, Severity): point at the box and turn the wheel; the list opens and the wheel moves a highlight; a click on the box or Enter picks it. Keyboard: Enter / ↑ ↓ / Enter / Esc. Pointing also makes these boxes and the small number boxes ready (wheel.ts HOVER_TARGET).
- New version notice (RUL-094): an open screen checks /index.html every 3 minutes and on focus; after the clinic PC is updated it shows "New version of the software is ready. Reload now". The clinic PC kept showing the old Since list because the screen had not been reloaded after the update.

## Follow-up box: close every visit with a follow-up (17 Dec 2026)

User request: one key to fix the next follow-up date, time and notes, send WhatsApp or email the visit papers
as a PDF, at the end of OPD (and later IPD discharge); the government rule is to always give a follow-up.

- **F9** (CORE "Function keys" FNK-13, each user can move it), the green/red Follow-up button in the visit
  header, and **Complete** (RUL-108) open the follow-up box. Queue Complete opens the visit with the box.
- After how long: quick buttons from ADV-04 (new 15 days, 2 months, 2 years), nearest first. **Rough** (RUL-116):
  "after 15 days" is kept as that week, "after 1 month" as that month; or **Exact date**; or a pattern such as
  the **2nd Saturday** (Form lists FPN, WKD). Time (RUL-110), Book appointment for exact days (RUL-111).
- **After-surgery schedules** (CORE "Follow-up schedules" FUS-01..03, RUL-120): next day, 3 days, 1 week,
  15 days, 1 month; 2, 3, 6 months if required (tick). Each step shows on the calendar.
- **Closed days** (Settings > Closed days: weekly off + holidays): an exact day moves to the next open day,
  or the day before with RUL-117 off. The box shows how many are booked that day.
- Diagnosis hint (RUL-119): the usual follow-up from Diagnosis workups.
- **Bill print waits** for the follow-up (RUL-114): a date, a rough interval, or None / SOS.
- **Must give** (RUL-109, off by default): a visit closes only with a follow-up; None needs a reason.
- **Follow-up calendar** on R3 (RUL-115): Month (years ahead), Remind (next RUL-118 = 2 days), Missed (60 days),
  with mobile, email, WhatsApp, Email and Book buttons; Came / Booked / Due / Missed.
- **Visit papers PDF** (RUL-112): ticks from CORE "Send sections" SND-01..07 (IPD rows wait for HMS). Each print
  page draws itself (?pdf=) and the pages become one A4 PDF. Email from the clinic mail account
  (Settings > Email, RUL-113 on) or save the PDF and open the mail app (RUL-113 off). "Save PDF only" too.
- Messages: MSG-04 (date and time), MSG-05 (email), MSG-06 (rough week / month); every send is logged (visit_send).
- Case paper and prescriptions print "Next visit: ..." with the schedule steps and the note.
- Migration 0020_follow_up_close; patient.email on the patient form. Rules RUL-107..120 (next free RUL-121).
