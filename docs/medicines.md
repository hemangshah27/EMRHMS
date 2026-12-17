# Medicines line (O1, 17 Dec 2026)

The Medicines section of the case paper was rebuilt on the doctor's request: "eye drops are not for oral use; 111
means one drop 3 times; 010, 1111, 1hr, 2hr short forms should be understood by the box; preselected standard dose;
company names differ but contents make it clear; minimise errors".

| Part | What it does | Rule |
| --- | --- | --- |
| Form-aware line | Medicine, Eye (only for eye forms), Dose with the form's unit, How often, For, Food (only by mouth), Note. The line shows what it means in words. | RUL-095 |
| Short forms | How often: `111`, `1-0-1`, `0-0-1`, `½-0-½`, `1hr`, `2hr`, `30min`, `6x`, `od bd tds qid hs sos stat alt wk`, tapers `6>1/7d`, `6,4,2/5d`. For: `5d`, `2w`, `1m`, `c`, `tnv`. Each form has its ready values (wheel and pick list). | RUL-095 |
| Standard values | Picking a medicine fills its saved dose, how often, for how long and food timing; ★ standard keeps the line as the new standard. Kept per specialty. | RUL-096, RUL-103 |
| First use | A medicine without form or standard asks once: form, contents (generic names), standard. A new name gets the clinic's own code RX-01-Lnnnn. | RUL-097 |
| Checks | Same content or drug group twice, eye missing (stops saving), allergy note matches a content, eye steroid without taper or end, above the usual most times a day. | RUL-098 .. RUL-102 |
| Print | Contents under the name; how to use in English, Hindi or Gujarati. | RUL-104 |

Code: `shared/src/medicines.ts` (reading the line, sentence, checks), `server/src/routes/medicines.ts`,
`client/src/clinical/Medicines.tsx`. Masters (CORE): "Medicine forms" (MFM), "Dose short forms" (SHF),
"Medicine contents" (MCT, draft numbers for the doctor to check), RX-03-015..022 new forms, RUL-095..104.
Old visits keep reading and printing as before.
