# M3: eye clinical assist

The software watches what is recorded and offers clues; the doctor always decides. Nothing is
written to the record until a person presses a button.

## Where the rules come from

- Wording of every rule is in the masters: OPH "Smart assist" (SA-01..66) and "Rules and alerts"
  (FC-01..36 forced checks, red-flag rows). Change the words there; codes never change.
- When a rule fires is code in `shared/src/assist.ts` (`evaluateAssist`). It reads the visit's
  facts (`shared/src/facts.ts`: age, vision, refraction, K, IOP, CDR, complaints, history,
  diagnoses with grades, workup values).
- Red-flag rows are matched by words: every "+" part must be found in one recorded item; " / " and
  "or" give alternatives; "retinal/choroidal necrotizing lesions" means either word with the shared
  tail.
- Answers are kept in `assist_decision` (append-only, with who and when). A changed visit can
  bring a rule back if its clue changes.

## What holds a step

| Rule | Holds | Until |
| --- | --- | --- |
| SA-02 ADD at 40 or over | Glasses Rx print | ADD put in the Rx, or OK / Not needed |
| SA-31 diabetic without DR grade | Closing the visit | DR grade picked or answered |
| FC rules (e.g. FC-01 flashes/floaters) | Closing the visit | Confirmed or dismissed |
| SA-57 allergy | Closing the visit | Answered |

Only users with the diagnosis tick box (ACS-05 edit) can answer.

## Workups and grades

- `GET /api/lists/workups` serves the 36 workups and 54 grading scales from the masters.
- Workups are saved in section `E-DW` (field = workup code, value = item code, with number, unit
  and eye for result values). They print in the case paper.
- Grades are saved on the diagnosis line under the scale's field (GR-01 ...).

## Header strip and history

- `GET /api/patients/:id/history?visit=` builds the header from saved visits only: active
  diagnoses with grade and previous grade, latest values per eye with change and abnormal flag
  (trend parameters TRD-01..19), pending items, alerts.
- `POST /api/patients/:id/header-note` clears a flag with a note (kept with who and when).
- Page `/patients/:id/history`: visits, case papers side by side, trends with graph, grade change,
  treatment timeline; period filter (3 months to all, or from-to).

## Other changes in M3

- ICD-10 eye list moved into OPH masters; `makeIcd10()` in shared builds lookup and suggestions.
- CORE "Option groups" (OGR-001..004): complaint modifiers in groups, one or several.
- CORE "Value ranges": vitals usual range, normal start value and wheel step.
- Only one doctor in the clinic: picked by default for visits and appointments.
- Registration: compact form on one side (switchable), upcoming appointments beside it
  (next 30 days, or 7 if more than 50).
