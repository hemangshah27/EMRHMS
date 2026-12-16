# M1: core platform

M1 is everything a general (GP) clinic needs for one visit, from registration to the bill.
Specialty screens (the eye examination) come in M2 and plug into the same visit.

## Visit flow

1. **Register** (Patients > New patient). Tick consent. Optionally add to today's queue with a reason and a doctor.
2. **Queue**. Reception sees the waiting list. The doctor presses *Call in*, then opens the *Case paper*.
3. **Case paper**. Each section has its own Save button and shows *Performed by* with the time.
   Lists come from the CORE masters; long lists (complaints, diagnoses, medicines) are searched by typing.
   If nothing matches, the typed words are kept as free text.
4. **Prints**. Case paper (A4) and prescription (A5 or A4) from the case paper screen.
5. **Bill**. From the queue or the case paper. Services and rates come from Settings > Price list.
   A payment can be taken at once or later, in parts; each payment gets a receipt number.
6. **Complete** the visit. Reports > Day summary shows patients seen, billed and collected by method.

## How data is kept

- `patient`, `appointment`, `visit`, `bill`, `bill_item`, `payment` are ordinary tables.
- Clinical values are rows in `observation`: visit, section, field code, entry (one complaint or one
  medicine line), eye, value (code, number or text), unit, performed by. Corrections mark the old
  row cancelled and add a new row, so the history of a case paper is never lost.
- `visit_section` records who first did each section and who changed it last.
- Running numbers (patient IDs, bill and receipt numbers, the daily token) come from `number_sequence`,
  which is safe when two PCs save at the same moment.
- Money is stored in paise (whole numbers), never as decimals.
- Every view of a patient or visit and every change is written to the activity log.

## Who can do what (tick-box sections)

| Section | Used for |
| --- | --- |
| ACS-01 Registration | Register and edit patients |
| ACS-02 Queue | Queue, appointments, arrivals |
| ACS-04 Examination | Complaints, vitals, history |
| ACS-05 Diagnosis and Rx | Diagnosis, investigations, medicines, advice, procedures |
| ACS-07 Billing | Bills and payments |
| ACS-08 Reports | Day summary |
| ACS-11 Settings | Letterhead and price list |
| ACS-13 Backups | Backups and the restore wizard (restore also needs the printed recovery key) |

## M1 gate

One full visit on the test PCs: register, queue, case paper, prescription print, bill with payment,
bill print. This was run in a browser on a fresh database before the pull request; the automated
tests cover the same steps on the server.

## Still to check at the clinic

- Hindi and Gujarati screen text (Claude's drafts) by a native speaker.
- The letterhead layout on the clinic's printer and paper.
- The default price list (taken from the masters' "Billing rates" sheets).
