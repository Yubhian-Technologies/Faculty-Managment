---
paths:
  - "src/lib/students/listOrder*"
  - "src/lib/studentAttendance/**"
  - "src/lib/dashboard/**"
  - "src/app/api/college/**"
  - "src/components/students/**"
---

# Student list order (one order everywhere)

- Every list of students reads like Principal > Students: **Year, Section, Regd. No** (no section / no Regd. No last). The comparisons live in `lib/students/listOrder.ts`; never sort students by `rollNumber.localeCompare` (it puts 12A0 before 1299 wrongly and mixes classes) or by name.
  - `compareStudentsBySectionThenRoll`: rows with `year` + `section`. `compareStudentsByClassThenRoll`: rows with one class label ("II-IT-A"). `compareStudentsForList`: one class only. `compareRollNumbers`: only the Regd. No at hand.
- A list that is cut to a limit may pick the most serious first, then is put in this order for display (`listed` in `studentAttendance/dashboardServer.ts`).
- Kept as rankings on purpose, because the screen says so: exam toppers and "most backlogs first", fee balances / overdue students, Frequent Students (gate pass). Ties there use `compareRollNumbers`. Section distribution keeps its surname order; hostel room lists keep block / room / bed.
