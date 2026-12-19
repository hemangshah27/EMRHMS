# Organisation setup (Z1)

User request 17 Dec 2026: the whole setup chain in Settings, for clinics and hospitals with several branches and
doctors who visit once or twice a month on fixed dates or fixed days.

Steps (screen Z1, `/organisation`, menu "Setup"):

1. **Organisation**: legal name, address, registration no., GSTIN, PAN, specialties offered, and how branch records
   are kept (CORE "Form lists" BRM: one central record, or separate branch servers with a daily report; the second is
   stored now and built with the branch-server work).
2. **Branches**: name, code, address, phone, own timings or the main branch's, and an optional branch admin login.
   A branch admin sees and changes only their own branch (RUL-131). The owner (first admin, `all_branches`) picks the
   branch for the session from the top bar.
3. **Departments**: name, code, specialty module, branches. Ready list CORE "Form lists" CDP.
4. **Doctors**: title, qualification, reg. no., council, specialty, department, branches, kind (DRK: full-time,
   part-time, visiting, on call, by appointment), fees, slot length, most patients a day, signature line, optional
   login. A doctor without a login is a user row with `login_enabled = false`, so appointments, visits and prints
   keep one id.
5. **Staff**: designation (STD; "Saved as" = the access template it starts with), department, branch, optional login.
6. **Timings**: branch opening hours and doctor sittings. Patterns (SCP): every week on days, these weeks of the
   month (2nd and 4th Saturday, last), fixed dates of the month (5th, 20th), one-off dates. Each row has times,
   session, slot minutes, most patients, valid from/until. Logic in `shared/src/schedule.ts`.

Appointments (R3): doctors sitting that day are listed first with their times (RUL-132); the picked doctor's free
slots are buttons (RUL-135); booking outside a sitting, on a closed day or over the most patients asks once
(RUL-133); a month calendar shows who sits when, visiting doctors in amber (RUL-134). Doctors with no sittings are
never checked, so a clinic that has not set timings books as before.

For the follow-up box: `doctorDays(db, { doctorId, branchId, from, to })` and `nextDoctorDates()` in
`server/src/core/schedule.ts`, or `GET /api/schedule/next?doctorId=&from=&n=` (RUL-137). Closed days come from the
`closed-days` setting kept by the follow-up box.

Not yet: the treating doctor's own name and reg. no. on prints, and medicine standards by the doctor's own
specialty (both read `doctor_profile` next).

## Print trail (user 18 Dec 2026)

Every print (case paper, prescriptions, eye prescription, glasses, estimate, bill) and every report printed from a
screen carries, in 5 pt type in the page margins, repeated on every page (RUL-138, `client/src/PrintTrail.tsx`,
`GET /api/print/trail`): top left organisation (legal name), head, branch and code, reg. no., GSTIN; top right who
printed it (name, username, designation from Z1 Staff / Doctor / Owner), PC name, date and time; bottom left what it
is (patient ID, visit date and number, bill no.) and the responsible doctor (name, qualification, reg. no., council,
department); bottom right "Page X of Y". Table header rows repeat on each page. The letterhead and signature show the
treating doctor's own details from Z1 Doctors (RUL-139) instead of the single letterhead doctor.
