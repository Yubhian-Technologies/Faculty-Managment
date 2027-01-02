---
paths:
  - "src/lib/studentAttendance/classWatch*"
  - "src/lib/studentAttendance/classStudent*"
  - "src/app/api/college/student-attendance/class-watch/**"
  - "src/app/api/college/student-attendance/class-student/**"
  - "src/components/dashboard/ClassShortageCard*"
  - "src/components/attendance/ClassStudentAttendanceDialog*"
---

# Subject faculty: My Classes Below 75%, and one student's attendance in all subjects

- **Card** (`ClassShortageCard`, `GET student-attendance/class-watch`, `lib/studentAttendance/classWatch.ts`): per class taught, the students below 75% in that subject, each with their counsellor (`mentorName`) and Mobile No, read for the listed students only (the shared roster copy keeps neither). The Mobile No follows Student Data Visibility for the caller's role (hidden = not sent).
- **All subjects** (`ClassStudentAttendanceDialog`, `GET student-attendance/class-student?sectionId&subjectId&studentId`, `classStudent.ts`): opened from a student in the card or in Faculty > Attendance Register > Register (period-wise). This Subject on top, then Other Subjects and Overall totals, then each other subject. Figures are `loadMenteeAttendance` (current semester, brought-forward and joining date included; department totals reused for 3 minutes).
- **Access:** PANEL_MEMBER / HOD, only for a subject they teach in that section this semester (`myClasses`, the card's own rule) and a student on that class's list (lab batch / counselees only where the class is one). Otherwise 403, with no hint whether the student exists. A class of an earlier semester in the register therefore shows the message, not figures. Only name, Regd. No and attendance are sent.
