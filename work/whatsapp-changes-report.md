# WhatsApp changes - consolidated report

Branch: hod-dashboard-and-ui-wording (merged with main). Items 43, 48 and 49 are edited on disk but NOT yet committed or pushed. Typecheck clean. Not checked in a browser.

## A. Done (49 items)

### Student pages
| # | Page | What changed | File |
|---|------|--------------|------|
| 1 | Permission form | Same-day short-notice banner wording | components/studentPermissions/RequestForm.tsx |
| 2 | Student Permission Requests | New title and description; card heading "Submit a Permission Request" + attendance-record text | student/permissions/page.tsx, RequestForm.tsx |
| 3 | Student Mentoring | New title and description | student/mentoring/page.tsx |
| 4 | Fee Details | New title, description, empty state | student/fees/page.tsx |
| 5 | Mid-Examination Marks | New title and description | student/mid-marks/page.tsx |
| 6 | CIE Marks (student) | New title and description | components/cea/StudentCea.tsx |
| 7 | My Attendance | New description | student/attendance/page.tsx |
| 8 | Holidays | New description | student/holidays/page.tsx |

### Faculty pages
| # | Page | What changed | File |
|---|------|--------------|------|
| 9 | My Timetable | New subtitle (longer of two variants) | panel/teaching/page.tsx |
| 10 | CIE Marks (faculty) | New description | components/cea/CeaMarks.tsx |
| 11 | My Payslips | New description | components/payroll/MyPayslips.tsx |
| 12 | Work Adjustments | Page description + "Adjust or Swap a Class" card text | leave/adjustments/page.tsx, ClassAdjustmentsPanel.tsx |
| 13 | Labs in the Same Period | New description | components/students/LabPeriodBatches.tsx |
| 14 | Labs of This Section | New heading and description | components/students/SectionLabBatchModes.tsx |
| 15 | Lab Batches | New description | panel/students/batches/page.tsx |
| 16 | Mentoring | New description | panel/mentoring/page.tsx |
| 17 | Students | New description | panel/students/page.tsx |
| 18 | Student Permissions | New description | panel/student-permissions/page.tsx |
| 19 | My Class Attendance | New subtitle | components/attendance/StudentAttendanceReportView.tsx |
| 20 | Attendance Report | New description | components/attendance/FacultyAttendanceReportView.tsx |
| 21 | Mark Attendance | New description | panel/mark-attendance/page.tsx |
| 22 | Mid Timetable | New description | panel/mid-timetable/page.tsx |
| 23 | Mid Question Papers | New description (papers variant) | panel/mid-bank/page.tsx |
| 24 | Mid Marks | New description | panel/mid-marks/page.tsx |

### HOD pages
| # | Page | What changed | File |
|---|------|--------------|------|
| 25 | Candidate Management | New title and description | hod/candidates/page.tsx |
| 26 | Hiring Pipeline | Active-tab description | hod/pipeline/page.tsx |
| 27 | Department Office Management | Title, description, "Responsibilities and Access" / "Restricted Actions" card | hod/settings/department-office/page.tsx |
| 28 | Section Management | New title and description | hod/sections/page.tsx |
| 29 | Result Analysis | New description | hod/results-analysis/page.tsx |
| 30 | Mid-Examination Question Banks | New title (HOD view only) and description | components/midBank/QuestionBankOverview.tsx |
| 31 | Internal Examination Marks | New title and description | hod/internal-exam/page.tsx |
| 32 | Timetable Management | New title, description, filter-card text | hod/timetable/page.tsx |
| 33 | Faculty Subject Allocation | New title, description, "Unassigned Subjects" card + empty text | hod/teaching-assignments/page.tsx |
| 34 | Department Subjects | New title and description | hod/subjects/page.tsx |
| 35 | Leave Balance Management | New title and description | hod/leave/profiles/page.tsx, LeaveProfilesRoster.tsx |
| 36 | Leave Register | New description | hod/leave-history/page.tsx |
| 37 | Faculty Attendance Report | New title, description, correction-period message | hod/faculty-attendance/page.tsx, lib/attendance/attendanceWindow.ts |
| 38 | Staff Profile Completion Report | New title and description | components/faculty/FacultyProfileCompletionView.tsx |
| 39 | Staff Profiles | New description | hod/faculty/page.tsx |
| 40 | Certificate Requests | Both empty states | components/certifications/DepartmentOverview.tsx, Inbox.tsx |
| 41 | Student Permissions | New description | hod/student-permissions/page.tsx |
| 42 | Mentoring | New description + note under filters | hod/mentoring/page.tsx |
| 43 | Import Previous Student Attendance | Title, description, step heading, file-format label, five rules | college-office/student-attendance-import/page.tsx |
| 44 | Edit Attendance | New description | hod/attendance-reports/page.tsx |
| 45 | Pending Faculty Attendance Reports | New title and description | components/attendance/FacultyNotPostedView.tsx |
| 46 | Sections Compared | New subtitle | components/attendance/StudentAttendanceDashboard.tsx |
| 47 | Student Attendance | New description (HOD) | components/attendance/StudentAttendanceDashboard.tsx |
| 48 | Student Strength Report | New heading + scoped note | components/students/StudentStrengthDashboard.tsx |
| 49 | Strength view | "Only students belonging to your assigned department are accessible." chip; "Counts always reflect..." line removed | components/students/StudentStrengthDashboard.tsx |

## B. Needs your confirmation
1. Short-notice banner, future-date case: no wording was supplied; I wrote "Requests are recommended at least N hours in advance. Please note that this request will be flagged as a short-notice request."
2. Certificate Requests empty state says "student permission requests" (as supplied) - probably should say "certificate requests".
3. Merge with main: 7 description lines conflicted with a teammate's rewording (Work Adjustments, Adjust or Swap card, Mark Attendance, Mid Marks, Attendance Report, CIE Marks, My Payslips). I kept the WhatsApp wording.
4. Items 48-49 overrule your uncommitted change that had removed the strength note and renamed the heading to "Branch & Year wise report".
5. Timetable Management: chat gave "Select a Section." as the card heading; I left "Find a section".
6. My Timetable: two subtitle variants were given; I used the longer one.
7. Staff Profiles: the old text named the department; the new fixed text does not.
8. Shared components: wording also changes for other roles on the correction-period message (attendance API 403 text), Pending Faculty Attendance Reports (Principal), Leave Balances roster, Attendance Report (Principal), My Class Attendance view, Sections Compared, Import Previous Student Attendance (College Office), Certificate inbox.

## C. Left out / not done
1. Student Feedback (faculty): no student-feedback-on-teaching page exists; the faculty "Feedback" page is for interview feedback. Text not applied.
2. Empty-state texts "No Mid marks yet." / "No CIE marks yet." - no new text was given.
3. Sidebar labels were not renamed (only page titles).
4. Hiring Pipeline "Past Hirings" description, and the separate supporting-staff Staff Profiles page - not in the chat.
5. "Assign Faculty" card - chat text identical to existing text, no change.
6. Not done in a browser: nothing has been visually checked.
7. Items 43, 48, 49 are uncommitted and unpushed.
