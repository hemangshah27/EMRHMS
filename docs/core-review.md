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
