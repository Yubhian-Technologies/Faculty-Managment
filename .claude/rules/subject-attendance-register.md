---
paths:
  - "src/lib/studentAttendance/subjectRegister*"
  - "src/lib/studentAttendance/periodRegister*"
  - "src/lib/pdf/subjectRegisterTemplate*"
  - "src/lib/pdf/downloadSubjectRegister*"
  - "src/app/api/college/class-work-records/register/**"
  - "src/components/attendance/FacultyPeriodRegisterTables*"
  - "src/components/attendance/FacultyAttendanceReportView*"
---

### Subject Attendance Register (the printed register book)

- **Where:** Faculty > Attendance Register > My Subjects > Register (period-wise) (`FacultyAttendanceReportView`, view `register`). Cells read **P / A** (default, like the college's register book) or **Count** (the older "Student Record :: Period Wise" sheet: A or the running number attended). Under every class: **No. of Abs.** / **No. Present**; "Only Students Absent at Least Once" filters the rows (the counts stay the whole class's).
- **Export > Register Book (PDF) / Print Register Book** (one section only; each subject shown is its own file / print window): A4 landscape sheets (`lib/pdf/subjectRegisterTemplate.ts`, pure; `downloadSubjectRegister.ts` = `renderMultiHtmlToPdf` one sheet a page, `fitOnePage`).
  - **ATTENDANCE sheets:** header = college logo + name (left), heading (centre), page x of y (right); Subject, Class, Semester, Academic Year, Faculty, Dates. A column per class held: date (DD/MM) over the period (`P2`); cells P / A (red) / OD (blue) / – (not on that class's list). Held, Att., % (whole, never rounded up; below 75% red). `COLUMNS_PER_PAGE` 20 classes, `ROWS_PER_PAGE` 30 students a sheet; the students repeat for the next classes; a short last sheet keeps its spare columns ruled and blank. No. of Abs. / No. Present under the last students; **Initials · Faculty / HOD rows are always EMPTY** (to sign by hand), on every sheet.
  - **ASSESSMENT sheet(s):** Classes Held / Attended / % Attn., the Exam Cell's active internal-marks components (name + max) and Total, then **Grade left blank** (results come after the semester). No components set = one blank "Internal Marks" column. Faculty / HOD / Principal signatures on the last.
- **Data:** `GET class-work-records/register?...&withExtras=1` adds per subject `meta` (faculty, course, year, `timetableSemester`, `assignmentAcademicYear` from the teaching assignment) and `assessment` (`loadRegisterExtras`, `lib/studentAttendance/subjectRegisterServer.ts`: `internalExamMarks/{assignmentId}` + `resolveExamConfigForBatch`; a mark shows only when the sheet is SUBMITTED, or for a component the Exam Cell locked - same rule as counselling). About 4 reads per subject, only when asked; without the flag the answer is unchanged. Still only the caller's OWN submitted classes.
- **Counting** = every report's (`counting.ts`): held = on the class's list, attended = Present or On Duty. `heldFromCells` (the on-screen Held) now counts On Duty as held too - it used to leave it out, so Held could fall below Attended.
- **Not yet:** the class in-charge's register of every subject of their class (only the faculty's own subjects); results' grades.
- Tests `subjectRegisterBook.test.ts`, `subjectRegisterServer.test.ts`, `subjectRegisterTemplate.test.ts`, `periodRegister.test.ts`.
