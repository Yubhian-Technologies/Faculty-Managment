---
paths:
  - "src/lib/studentAttendance/dayRegister*"
  - "src/lib/studentAttendance/sectionReportExport*"
---

# Staff Student Attendance report: detail + exports

- `StudentAttendanceReportView` (HOD / College Office / Principal-VP Attendance Reports > Students, class in-charge Monthly Records) shows **Subject-wise** (per subject attended/held + %, footer Classes Held / Class Average / Below 75% per subject) or **Summary**; Total, Days Absent, Overall, "To 75%" (`classesNeeded`), Batch; tiles incl. Classes Held and Most Shortage In. A student's name opens `StudentDetailDialog` (subject-wise + every period's mark over the report's range).
- **Export** menu (`StudentReportExtras.tsx`, builders pure in `lib/studentAttendance/sectionReportExport.ts`, built in the browser from the rows on screen): Detailed Report Excel (sheet per section, subject Held/Att/% columns, footer, signature line Class In-charge / HOD / Principal, + All Sections) or Print / PDF (A4 landscape, letterhead); Shortage List (Excel / Print, subjects short in + classes needed); Subject-wise Sheets; Date-wise Register (dialog, <= 62 days); CSV with every column.
- Server: `section-attendance-report` range / till-now mode returns `college` (letterhead) and, with `detail=days`, the date-wise register (`lib/studentAttendance/dayRegister.ts`: per date held / present / on duty; a whole section <= `MAX_REGISTER_DAYS`, one `studentId` uncapped + `periods`). Same counting rules (roster, DOJ, on duty) as every report. Shortage line fixed at 75%.

- **One semester only:** with a semester picked, a class, or a brought-forward period, that has no semester tag is placed by its date (`semesterOnDate`); an untagged assignment whose classes are all in another semester is not a column (`section-attendance-report/semester.test.ts`).
- **Permission count** (beside Held / Attended / %, here and on the faculty Attendance Register: My Subjects range table, period-wise register, their exports): periods on a permission = `isPermissionEntry` / `permissionsBySubject` (`lib/studentAttendance/counting.ts`: On Duty, or a Present from a verified permission). Already counted inside Attended; brought-forward totals add none. The printed Register Book and date-wise register do not show it.
