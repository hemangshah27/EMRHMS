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
| Given at the desk | Each line works out its quantity (dose x how often x days; tapers summed; half tablets give a whole one) and price from the medicine's pack: strip of 10 at Rs 20 sold loose = Rs 2 a tablet, else whole strips; syrup by 100 ml bottles (teaspoon = 5 ml); powder by grams (21 g tin, 3 g dose); drops and tubes one pack, a second bottle when a long course in both eyes needs it. Qty and Rs are editable. A **given** tick per line: unticked (bought outside) leaves the bill and stock. Rx cost, **Medicine bill** with receipt in one click (bill kind MED, in day money). Stock-out rows are written with the bill and leave stock only when it is paid in full; a cancelled bill voids them or returns them. Off for clinics with a separate pharmacy. | RUL-105 |

Code: `shared/src/medicines.ts` (reading the line, sentence, checks), `server/src/routes/medicines.ts`,
`client/src/clinical/Medicines.tsx`. Masters (CORE): "Medicine forms" (MFM), "Dose short forms" (SHF),
"Medicine contents" (MCT, draft numbers for the doctor to check), RX-03-015..022 new forms, RUL-095..104.
Old visits keep reading and printing as before.

Desk dispensing: `shared/src/dispense.ts` (pack kinds piece / ml / gram / whole, `rxQty`), `server/src/routes/dispense.ts`
(medicine bill, stock-out rows `medicine_dispense`, billed -> out when paid, void / returned on cancel), pack and
price per medicine in `medicine_info` (PUT `/api/medicines/:code/pack`), migration 0019. Masters: CORE "Pack kinds"
(PKK-01..04), RUL-105. The pharmacy module (PHA) will read the same stock-out rows and fill the batch (first
expiry, first out).
