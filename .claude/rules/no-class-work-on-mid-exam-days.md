---
paths:
  - "src/lib/midTimetable/examDays*"
  - "src/lib/studentAttendance/classDay*"
---

# No class work on Mid exam days

- A date with an exam in any **published** Mid timetable closes that **course + year** for the whole day - every branch, also one with no paper that day. Other years teach as usual; drafts close nothing. One rule: `lib/midTimetable/examDays.ts` (`writesMidOn`, reason "Mid Examinations"), loaded by the class calendar (`loadClassCalendar` -> `examDays`, `noClassReason` with `who.courseId`) and by `sectionsOffOn`, cached 60 s. So Mark Attendance, the write gate, late / offline posting, not-posted alerts, leave cover, class adjustments, CRT, held-period denominators and the student week view follow. Never re-read the Mid timetables for this elsewhere.
- A `who` without a `courseId`, or a college-wide question, is never closed. Faculty still check in (the day is a working day).
- Free Faculty (`faculty-leisure`) frees the writing years' faculty on the date; invigilation has its own switch (`suspendExamYearClasses`).
- Students see "No classes today - Mid Examinations" (`holidays/today` returns `classesOff`, not a holiday).
- It applies to past dates too: a published Mid's exam days stop counting as expected periods. Attendance already posted stays.
