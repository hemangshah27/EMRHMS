# M2: eye examination

M2 adds the eye examination to the same visit screen. When the ophthalmology (OPH) or optometry (OPT)
module is switched on in Masters, a visit opens as an **eye visit**: a left rail with every section
and a green dot when it is saved, then complaints and history, the eye tests, and then diagnosis,
investigations, medicines, advice and procedures from M1.

Every eye section has its own Save button and shows **Performed by** (name, role, time) above the test.
A section a user cannot edit shows "view only".

## Sections

| Section | Tick box | What it records |
| --- | --- | --- |
| Vision | ACS-03 | Unaided, pinhole, best corrected and near vision per eye, with the chart used for each row (VA-05). Snellen, decimal, LogMAR, near N and others; every value is stored with its LogMAR so later trends compare like with like. Fixation (VA-07). |
| Refraction and glasses | ACS-03 | Rows by method (auto-refraction, retinoscopy, subjective, final prescription ...) with sphere, cylinder, axis, add, prism and vision per eye. Copy RE to LE, "use as glasses Rx", spherical equivalent and plus-cylinder form shown. Lens type, use of glasses, recommendation. Values are checked: sphere -25 to +25 in 0.25 D steps, cylinder up to 10 D, axis 1 to 180 and needed with a cylinder, add 0.75 to 4. |
| Keratometry | ACS-14 | K1 and K2 with axis per eye, instrument; mm radius, mean K, corneal cylinder and the K band (flat / normal / steep / keratoconus suspect) shown. |
| IOP and pachymetry | ACS-14 | Readings with tonometer and time. Schiotz: pick weight and scale reading, mmHg is filled from the 1955 Friedenwald table. CCT. IOP 0 to 80 and CCT 300 to 800 µm are enforced. |
| Anterior segment | ACS-06 | RE, structure, LE rows (lids to lens, LOCS III). "All normal" per eye fills only empty rows; "Same for LE" and per-row "same". Diagram tab: stamps (hyphaema, staining, ulcer, pterygium ...) plus pen, arrow, circle, text, remove. A stamp also ticks its finding in the form and takes away "Normal / Clear" for that row. |
| Posterior segment | ACS-06 | Vitreous, disc, CDR, vessels, macula, periphery. Fundus diagram with its own stamps (haemorrhages, exudates, CWS, drusen, NVD/NVE, laser, breaks, RD, lattice). Drawn as a fundus photograph (not inverted). |
| A-scan and IOL power | ACS-14 | Biometry machine, eye status, AL, ACD, K1/K2 (or "use K from keratometry"), target refraction. Lens from the clinic list (A-constant per machine from the masters) or from the IOL library (761 IOLCon lenses + Aurolab). SRK/T, Holladay 1, Hoffer Q, Haigis and SRK II side by side; click a power to choose it. Alerts for unusual AL, K or eye-to-eye difference. |

ACS-14 ("Eye tests: IOP, keratometry, A-scan and IOL power") is new. Existing users who already had
vision/refraction or anterior/posterior segment access get it automatically; Optometrist and Doctor
templates include it.

## Diagnosis with ICD-10

Each diagnosis line has an ICD-10 column. When a diagnosis is picked, the code is suggested from its
words (for example "Immature senile cataract" gives H25.0); the doctor can change or search it.
The list holds about 400 WHO ICD-10 eye codes (H00 to H59 and related codes). Since M3 it
lives in the OPH masters (sheets "ICD-10 eye codes" and "ICD-10 suggestions").

Diagnosis, complaint and medicine search now matches every typed word in any order
("immature cat" finds "Cataract Immature").

## Prints

- **Eye prescription** (A4, or A5 with `?size=A5`): vision, last IOP, diagnosis with ICD-10,
  medicines, glasses, investigations, advice, procedures, signature.
- **Glasses Rx** (A5): the final prescription in large type, lens type and use, a PD line.
- **Case paper** (A4): now includes every eye section with the diagrams.

## How data is kept

Same as M1: every value is one coded observation (field code, eye, option code or number, unit).
Diagram marks are stored as small JSON records on AS-13 / PS-07. IOL formulas live in
`shared/src/iol.ts` and are tested against a LibreOffice recalculation of the masters' A-scan sheet.

## Left for M3

Smart assist, diagnosis workups, header strip and trends, copy from last visit.
