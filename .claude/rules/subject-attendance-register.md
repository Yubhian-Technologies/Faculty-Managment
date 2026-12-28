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
  - **ATTENDANCE sheets:** header = college logo + name (left), heading (centre), page x of y (right); Subject, Class, Semester, Academic Year, Faculty, Dates. A column per class held: date (DD/MM) over the period (`P2`); cells P / A (red) / OD (blue) / – (not on that class's list). Held, Att., % (whole, never rounded up; below 75% red). `COLUMNS_PER_PAGE` 20 classes, `ROWS_PER_PAGE` 30 LINES of students a sheet (names wrap, never cut: a name over `NAME_CHARS_PER_LINE` 38 characters takes 2 lines, `rowSheets`); the students repeat for the next classes; a short last sheet keeps its spare columns ruled and blank. No. of Abs. / No. Present under the last students; **Initials · Faculty / HOD rows are always EMPTY** (to sign by hand), on every sheet.
  - **ASSESSMENT sheet(s):** Classes Held / Attended / % Attn., the Exam Cell's active internal-marks components (name + max) and Total, then **Grade left blank** (results come after the semester). No components set = one blank "Internal Marks" column. Faculty / HOD / Principal signatures on the last.
- **Data:** `GET class-work-records/register?...&withExtras=1` adds per subject `meta`: faculty, `classLine` ("II B.Tech. CSE - A" = `receiptClassLine` year + short degree + department code, the fee receipts' form, + " - " + section), `semesterLabel` ("II Year · I Semester") and `academicYear` - from the teaching assignment (`timetableSemester`, `assignmentAcademicYear`), else the course-year's Semester Dates for the From date (`semesterForDates`: the semester holding it, else the working one; its `academicYear`) and `assessment` (`loadRegisterExtras`, `lib/studentAttendance/subjectRegisterServer.ts`: `internalExamMarks/{assignmentId}` + `resolveExamConfigForBatch`; a mark shows only when the sheet is SUBMITTED, or for a component the Exam Cell locked - same rule as counselling). About 4 reads per subject, only when asked; without the flag the answer is unchanged. Still only the caller's OWN submitted classes.
- **Counting** = every report's (`counting.ts`): held = on the class's list, attended = Present or On Duty. `heldFromCells` (the on-screen Held) now counts On Duty as held too - it used to leave it out, so Held could fall below Attended.
- **Previous semesters:** the page offers only classes and Register subjects of semesters whose Semester End has not passed (`semesterIsOver`, `lib/teaching/assignmentSemester.ts`; still offered through posting only; untagged ones always). Both routes (`class-work-records/sections`, `register?optionsOnly`) return the finished ones with `previous: true`; the "Include Previous Semesters" checkbox shows them.
- **Not yet:** the class in-charge's register of every subject of their class (only the faculty's own subjects); results' grades.
- Tests `subjectRegisterBook.test.ts`, `subjectRegisterServer.test.ts`, `subjectRegisterTemplate.test.ts`, `periodRegister.test.ts`.

## Brought-forward totals laid out as dated classes (default)
- The college's Excel totals (`attendanceBroughtForward`, e.g. IT Workshop 24 of 27, 31/08 - 18/11) are laid out on the teaching assignment's own timetable periods on the section's class days of that period (holidays, Sundays, breaks and Mid exam days left out): `lib/studentAttendance/bfSpread.ts` (pure) + `loadBfSpread` (subjectRegisterServer.ts).
- Whole days are kept, spread evenly (a 3-period lab stays together); a student held fewer is "-" on the first ones; absences are whole days where they fit, the rest single periods, spread evenly and shifted per student. Every student keeps exactly their held / attended. Deterministic (same input, same register).
- The real dates were never recorded: those columns carry `rebuilt: true` (grey header on screen and in the PDF, "*" in Excel) and the subject `rebuiltFrom`; the key says they are laid out from the Excel totals. Nothing is stored.
- Only the laid-out classes inside the register's dates are shown, so a Mid 1 sheet shows them even if the dates start inside the period. A subject with Excel totals but no app class yet is still listed (its assignment = the faculty's own for that subject in the section).
- When the timetable can't hold that many classes, the older B/F column below is the fallback.

## Brought-forward totals (B/F column, fallback)
- When the register's dates cover the WHOLE period of a student's `attendanceBroughtForward` record (the college's Excel for classes before the app; `rangeCovers`, the same rule as every report), the route adds that subject's totals as the student's `bf` {held, attended} and the subject's `broughtForward` {from, to} (one cached read per section, `loadSectionBroughtForward`).
- `held` / `attended` / % include them (`buildBook` adds `bf`, `Book.hasBf`); the running count in Count mode goes on from `bf.attended` (`registerCells(..., start)`). The dated P/A columns and the No. of Abs. / No. Present counts are only the app's classes.
- Shown as a "B/F" column ("24/27" = attended / held, `bfText`) on screen, in the Excel export and on the printed ATTENDANCE sheet (4% taken from the class columns); the ASSESSMENT sheet's Classes Held / Attended / % Attn. include it.
- A range starting after the B/F period's start (e.g. one month) leaves it out, as in every report.
- The class line drops a section name that repeats the branch code ("I B.Tech. CSBS", not "... CSBS - CSBS").
