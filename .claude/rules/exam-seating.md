---
paths:
  - "src/app/*/exam-cell/seating/**"
  - "src/app/api/college/exam-seating/**"
  - "src/lib/exams/seatingPaired*"
  - "src/lib/exams/seatingTiming*"
  - "src/lib/pdf/examSeatingTemplate*"
---

# Exam Seating: paired plans from the Mid timetable

- **PAIRED mode** (`ExamSeatingPlan.mode`, beside QUICK / LAYERED which are unchanged; card `PairedPlanCard` on `/exam-cell/seating`, `GET/POST /api/college/exam-seating/paired`): ONE arrangement for every exam day of the Mid - pick the Mid timetable(s) (`midSources`; several = years seated together) -> their groups (`midGroups`: one per timetable branch + year; plan keeps `midPlanIds`, `examDays`, `examTime`, shown as a date range by `seatingWhen`) -> put each group in a seat position (Seat A / B / C, ordered) -> tick rooms in fill order -> build. `allocatePaired` (`lib/exams/seatingPaired.ts`): rooms in the order picked, bench by bench, each seat takes the next student of its stream; a finished stream leaves its seat empty (the rest go on one per bench); students in a group go section by section (A, B ...), each section in Regd. No order (`groupStudents`); leftovers -> `unplaced`. Each student carries `bench`, `layer` (seat) and `group`; `validatePairedRoom` (PATCH) = valid bench/seat, used once, no bench holds two of one group. Seats are fixed by the build (no Move; delete the draft and rebuild); publish needs nobody unplaced.
- **Timing check** (`seatingTimingCheck` in `seatingPairedServer.ts`, pure parts `lib/exams/seatingTiming.ts`, `GET /api/college/exam-seating/[id]/check`, card `SeatingTimingCheck`): a room is busy at every exam of every group seated in it (a branch's second exam at another time sits in the same seats). Flags room clashes with other paired plans (same room, same day, overlapping times) - Publish is refused while any exist - branches whose usual session changed since the build, and the plan's off-session exams.
- **PDFs** on the plan page (`lib/pdf/examSeatingTemplate.ts`): room door sheets (bench-wise, one page per 24-bench room), notice board (room -> section Regd. No ranges), signature sheets - one per exam day + subject x room x branch (`signatureSheetsHTML`; subjects from the plan's Mid timetables, electives "A / B"; plans without a timetable: one per room x branch) with only that branch's students in bench order.
- **Who sees it:** the Exam Cell (and Principal / VP through the API) only - there is no student or faculty seating view (another flow will cover that).
