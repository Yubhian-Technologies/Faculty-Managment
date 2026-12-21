---
paths:
  - "src/lib/studentAttendance/broughtForward*"
---

# Attendance brought forward (totals for a period with no daily marks)

- `colleges/{c}/attendanceBroughtForward/{studentId}__{from}__{to}` (`lib/studentAttendance/broughtForward.ts`): a student's held / attended per subject for a past period (`rows[]`: `subjectId` or null, `key` = subjectId or `bf:<NAME>` for a column that matches no app subject, name, code, held, attended) + totals, `sectionId`, `importId`. First use: VIT I Year 31/08/2026 - 18/11/2026 from the Excel totals (1,236 students, 12/2026; attended > held cells counted as held; the 38 app sessions dated inside the period moved to `studentAttendanceSetAside` with a backup).
- **Counted only when a figure's dates cover the WHOLE period** (`rangeCovers`: semester / till now / a range including it; never a month inside it, never day views): `assemble()` in `history.ts` (student pages, per-student reports, mentoring, semester sheet, profile; judged on the range as asked, before the joining-date clamp), `section-attendance-report` period + till-now (`mergeBfTallies`, extra columns for unmatched subjects), `attendance-percentage-report`, `dashboardServer` + WhatsApp low / monthly / Mid report (`withBfTotals`), HOD / Principal dashboard semester, students overview, class representative view. Read 60 s cached per student / section (`loadStudentBroughtForward`, `loadSectionBroughtForward`). Removing the documents takes it out everywhere. Tests `broughtForward.test.ts`.
