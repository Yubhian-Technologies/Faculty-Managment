---
paths:
  - "src/app/*/exam-cell/mid-marks/sheets/**"
  - "src/app/*/panel/cea/**"
  - "src/app/*/panel/mid-marks/**"
  - "src/app/api/college/mid-marks-sheets/**"
  - "src/lib/midMarks/cie*"
  - "src/lib/midMarks/server*"
  - "src/lib/midMarks/sheet*"
  - "src/types/midMarks*"
---

# Faculty > Mid Marks page (per college switch; VIT)

- `examSettings/mid.midMarksPage` (Exam Cell > Mid Configuration > Marks Entry > "Faculty Mid Marks Page"; missing = off). Faculty enter each section's Mid marks question by question against the paper the Exam Cell PRINTED for that subject + branch (`questionSheetsFor` probe, source CHOSEN only; CIE part excluded), out of the paper's own marks - never scaled. No internal-marks setup needed.
- `colleges/{c}/midMarksSheets/{assignmentId}__m{mid}` (`types/midMarks.ts`): sheet snapshot (columns frozen at first open), entries `{q: {key: mark | "NA" (-, not attempted) | null}, absent?, total}`, DRAFT -> SUBMITTED, rev (stale 409), history. Pure rules `lib/midMarks/sheet.ts` (complete = every box filled or AB; total via `paperTotal`, OR pairs / any k), server `lib/midMarks/server.ts`.
- Who / when: only the assignment's own faculty (current, with a section); writable while the Exam Cell opened the subject (`midMarksOpen`, after its exam), Marks Entry = By Subject Faculty, and today <= the last date (`midMarksEntry/{courseKey}__m{mid}.lastDate`, set on the same card; `PUT mid-marks-entry {lastDate}`) unless `editGrant` (reopened by the Exam Cell). Nothing is written while closed.
- Flow: DRAFT -> SUBMIT (every student complete; Exam Cell notified) -> SUBMITTED (faculty may WITHDRAW) -> FREEZE by the Exam Cell (single, or `POST mid-marks-sheets/freeze`) -> FROZEN (final). A change after submit / freeze = faculty REQUEST_CHANGE {reason} -> Exam Cell DECIDE approve (back to DRAFT + editGrant) / reject (remarks); the Exam Cell may also REOPEN directly. The with-Mid CIE unit is entered on Faculty > CIE Marks like any unit (own submit); the Mid sheet only SHOWS it read-only (`cie` on the sheet GET / open POST, `cieForMidSheet` in `lib/midMarks/cie.ts`) with a card linking to `/panel/cea?assignment=&unit=` while not complete. Mid submit / reopen never touch the CIE sheet.
- Routes: `GET/POST /api/college/mid-marks-sheets` (my classes / open), `GET/PATCH .../[sheetId]` (read: faculty, HOD of the department, Exam Cell, Principal / VP; PATCH save / SUBMIT / REOPEN). Pages `/panel/mid-marks`, `/panel/mid-marks/[assignmentId]/[mid]`, Exam Cell `/exam-cell/mid-marks/sheets/[sheetId]` (View link on Exam Cell > Mid Marks progress; `midProgress` reads these sheets first, so progress and Remind cover them).
