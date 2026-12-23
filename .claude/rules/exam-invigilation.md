---
paths:
  - "src/app/*/exam-cell/invigilation/**"
  - "src/app/*/panel/invigilation/**"
  - "src/app/api/college/faculty-leisure/**"
  - "src/app/api/college/invigilation/my/**"
  - "src/components/invigilation/**"
  - "src/lib/attendance/tableExport*"
  - "src/lib/invigilation/assign*"
  - "src/lib/invigilation/eligibility*"
  - "src/lib/invigilation/invigilation*"
  - "src/lib/invigilation/rules*"
  - "src/lib/invigilation/server*"
  - "src/lib/invigilation/slots*"
---

# Exam invigilation (Exam Cell assigns, faculty acknowledge)

- **Schedule** (`invigilationSchedules/{id}`, Exam Cell > Exam Conduct > Invigilation, `/exam-cell/invigilation`): one per Mid exam = one or more Mid timetables (`midPlanIds`) + its rules (`rules`, cleaned by `cleanRules` in `lib/invigilation/rules.ts` - nothing fixed in code) + `publishedSessions`. Status ACTIVE / CLOSED (read only); deletable only while nothing was published.
- **Duty slots are derived, never stored** (`buildSlots`, `lib/invigilation/slots.ts`): every exam of the Mid timetables is a session (`date|from-to`); a room of a PAIRED seating plan built from them is in a session when a branch seated in it writes then -> INVIGILATOR slot needing `ceil(students / studentsPerInvigilator)` within min / max per room; per session one RELIEVER slot (`ceil(rooms / roomsPerReliever)`) and one SQUAD slot (`squadPerSession`). No seating plan = no room slots.
- **Eligibility** (`evaluate`, `lib/invigilation/eligibility.ts`, re-run inside the save transaction). Always refused (HARD, never overridable): another duty overlapping (with `bufferMinutes`), a class overlapping (with the buffer), approved leave, teaching a subject written there (current teaching assignments; past `isPast` ones when `excludePastSubjectFaculty`), an excluded department, a category turned off, the duty already full (`FULL` - raise the numbers instead). Configurable Block / Warn / Allow: designation limits per schedule / day / category (`limits`, matched by `designationKey`; a row with no designation = everyone else; only `countCategories` count), same room again, same room in the neighbouring session, no timetable at all (`missingTimetable`, default Warn - never assumed free). WARN = needs an override: a reason + the caller in `approverUids`; kept on the duty (`overrides`) and audit `INVIGILATION_OVERRIDE`.
- **Availability data** (`lib/invigilation/server.ts`): classes = the same reading as Free Faculty (published + draft periods of the live semester / academic year, substitutions, lab-only dates, "not teaching load" subjects left out) - read by `dayClasses`, with the whole timetable cached 2 min per college (`timetableBase`); classes of the course + year writing that day are left out when `suspendExamYearClasses` (default on). Leave = approved leave requests (half days block their half). `api/college/faculty-leisure` itself is untouched.
- **Writes** (`lib/invigilation/assign.ts`): each person in their own transaction on `invigilationFacultyLocks/{schedule}__{faculty}` (every duty they hold, with status - all counts and checks read it) + `invigilationSlotLocks/{schedule}__{slotKey}` (active duty ids). Duty docs `invigilationDuties/{id}` carry `history` (who / what / when) and `overrides`. Lifecycle DRAFT -> PUBLISHED (`publishedAt`) -> ACKNOWLEDGED (holder) -> COMPLETED (Exam Cell); CANCELLED; REASSIGNED (old duty kept, `replacedBy` / `replaces`, counted once). Workload = active statuses only.
- **Exam-wise publishing** (`schedules/[id]/publish`): the Exam Cell publishes one session at a time; faculty see a duty only once published (`/api/college/invigilation/my` lists `publishedAt` duties; the faculty menu "Invigilation Duties" `/panel/invigilation` is hidden until one exists). In a published session, a new / reassigned / cancelled duty notifies the person at once (`INVIGILATION_DUTY`).
- **Pages** (`components/invigilation/*`): Dashboard (needed / filled / unfilled per session and category, workload spread, designation and category counts, repeated rooms, overrides, available faculty per session on request), Assign (slot on the left; every faculty member judged on the right with reasons, workload, rooms so far; Auto-fill = fairest AVAILABLE first, `rankCandidates`), Free Faculty (per session), Duties & Publish (history per duty), Reports (faculty / session / room / department / designation / reliever / squad; Excel + PDF via `lib/attendance/tableExport`), Configuration.
- **Not covered:** semester-end exams (no schedule exists in the app - only Mid timetables); timetable versions over time (only the live semester's timetable and `isPast` teaching assignments are known).
- Tests: `lib/invigilation/invigilation.test.ts` (rules, slots, conflicts, limits, subject restriction, room rotation, reassignment, fairness), `assign.test.ts` (save path on an in-memory Firestore).
