# WhatsApp changes log (attached-image items only)

Scope: only the items that have an attached screenshot (the starting messages of the chat). The rest of the chat is NOT done.
Status: DONE = edited on disk. Not typechecked / not run in a browser (text-only edits).

| # | Screenshot | Change requested | File(s) changed | Status | Remarks |
|---|-----------|------------------|-----------------|--------|---------|
| 1 | Permission form, short-notice banner | "This request is being submitted on the same day without prior notice. Please note that it will be flagged as a short-notice request." | src/components/studentPermissions/RequestForm.tsx | DONE | Used for the "starts today or already passed" case (the one in the screenshot). The other short-notice case (future date, under the notice period) had no wording supplied; I wrote "Requests are recommended at least N hours in advance. Please note that this request will be flagged as a short-notice request." - please confirm. |
| 2 | Permissions page, title + description | Title "Student Permission Requests"; description "Submit student permission requests for academic activities, events, internships, and other approved purposes, and track their approval status." | src/app/(dashboard)/student/permissions/page.tsx | DONE | Page title only; sidebar label "Permissions" unchanged. |
| 2b | Permissions page, card | Heading "Submit a Permission Request"; text "Once approved, the selected periods will be marked as 'Permission' in your attendance record and will not be counted towards your attendance percentage." | src/components/studentPermissions/RequestForm.tsx | DONE | Student mode only; faculty-mode wording unchanged (component is shared). |
| 3 | Mentoring | Title "Student Mentoring"; new description | src/app/(dashboard)/student/mentoring/page.tsx | DONE | Sidebar label unchanged. |
| 4 | Fees | Title "Fee Details"; "View your fee structure for each academic year, payment due dates, and receipts."; empty state "No fee details are available at the moment." | src/app/(dashboard)/student/fees/page.tsx | DONE | Old text mentioned online payment; new text drops it as requested. |
| 5 | Mid Marks (2 identical screenshots) | Title "Mid-Examination Marks"; new description | src/app/(dashboard)/student/mid-marks/page.tsx | DONE | Empty state "No Mid marks yet." not changed (no new text given). |
| 6 | CIE Marks (sent in an earlier message) | Title "Continuous Internal Evaluation (CIE) Marks"; new description | src/components/cea/StudentCea.tsx | DONE | Empty state unchanged. |
| 7 | My Attendance | "Select a desired view option, then choose Load Report to see your attendance by subject." | src/app/(dashboard)/student/attendance/page.tsx | DONE | |
| 8 | Holidays | "View the official holiday schedule for the current academic year." | src/app/(dashboard)/student/holidays/page.tsx | DONE | |
| 9 | Candidates (HOD) | Title "Candidate Management"; new description | src/app/(dashboard)/hod/candidates/page.tsx | DONE | Sidebar label "Candidates" unchanged. |
| 10 | Hiring Pipeline (HOD) | "Track active recruitment requests and monitor the hiring process from request initiation to completion." | src/app/(dashboard)/hod/pipeline/page.tsx | DONE | Only the "Active" tab text was in the screenshot; the Past Hirings description is unchanged. |

## Batch 2 (screenshots 18-27, HOD pages)

| # | Screenshot | Change requested | File(s) changed | Status | Remarks |
|---|-----------|------------------|-----------------|--------|---------|
| 11 | Department Office | Title "Department Office Management"; new description; card "What they can do" -> "Responsibilities and Access" with new text; "Restricted Actions: ... Head of the Department (HOD) ..." | src/app/(dashboard)/hod/settings/department-office/page.tsx | DONE | Sidebar label unchanged. |
| 12 | Sections | Title "Section Management"; "Create and manage class sections, assign faculty in-charges, and monitor student enrolment across sections." | src/app/(dashboard)/hod/sections/page.tsx | DONE | Earlier out-of-scope edit had been reverted; re-applied now that it has a screenshot. |
| 13 | Result Analysis | "Analyse published semester results through pass percentages, SGPA, subject-wise performance, top-performing students, and backlog statistics." | src/app/(dashboard)/hod/results-analysis/page.tsx | DONE | Screenshot showed US spelling "Analyze"; new text uses "Analyse" as supplied. Empty state ("No Published Results Available") unchanged. |
| 14 | Mid Question Bank | Title "Mid-Examination Question Banks"; "Track question bank preparation progress across your branches, view assigned faculty members, and review question banks that require your approval." | src/components/midBank/QuestionBankOverview.tsx | DONE | Shared with Exam Cell: Exam Cell keeps title "Mid Question Bank" and its own description; only the HOD bank view changed. "Mid Question Papers" variant untouched. |
| 15 | Internal Marks | Title "Internal Examination Marks"; "View the internal examination marks submitted by your department. This section is only for viewing." | src/app/(dashboard)/hod/internal-exam/page.tsx | DONE | |
| 16 | Timetable | Title "Timetable Management"; new description; "Find a section" card text "Choose the filters in sequence to narrow down the available sections. Click Load to retrieve the selected section's timetable." | src/app/(dashboard)/hod/timetable/page.tsx | DONE | Chat gave "Select a Section." as the card heading; the card heading in code is "Find a section" and I left it as is - say if it should be renamed. |
| 17 | Subject Allocation | Title "Faculty Subject Allocation"; new description; card "Unstaffed Subjects" -> "Unassigned Subjects" with new empty text | src/app/(dashboard)/hod/teaching-assignments/page.tsx | DONE | "Assign Faculty" card text in chat is identical to what already exists, so no change. |
| 18 | Subjects | Title "Department Subjects"; new description | src/app/(dashboard)/hod/subjects/page.tsx | DONE | |
| 19 | Leave Balances | Title "Leave Balance Management"; "Leave balances are automatically configured based on each employee's staff profile. Make changes only when corrections to leave balances or categories are required." | src/app/(dashboard)/hod/leave/profiles/page.tsx (title), src/components/leave/LeaveProfilesRoster.tsx (description) | DONE | Description lives in a shared component, so any other role using this roster page shows the new text too. |
| 20 | Leave Register | "Monthly department-wise leave records. Select a faculty member to view their complete leave history and details." | src/app/(dashboard)/hod/leave-history/page.tsx | DONE | Title unchanged. |

## Batch 3 (screenshots 28-37, HOD pages)

| # | Screenshot | Change requested | File(s) changed | Status | Remarks |
|---|-----------|------------------|-----------------|--------|---------|
| 21 | Faculty Attendance | Title "Faculty Attendance Report"; "Department-wise daily faculty attendance records, verified through facial recognition and location authentication." | src/app/(dashboard)/hod/faculty-attendance/page.tsx | DONE | |
| 21b | Faculty Attendance, correction-window line | "Attendance corrections are permitted only for the current month until the 25th. The correction period has ended, and this month's attendance is now for viewing only." | src/lib/attendance/attendanceWindow.ts | DONE | The text is one shared constant: it also shows on the personal monthly attendance view and is the error text returned by the manual-attendance API (403). No test checks the wording. |
| 22 | Profile Completion | Title "Staff Profile Completion Report"; "Track faculty profile completion across your department. Select a faculty member to view their detailed completion status and pending information." | src/components/faculty/FacultyProfileCompletionView.tsx | DONE | New title applies to every non-Super-Admin role using this view (Super Admin keeps "Staff Profile Completion Statistics"). Description change is HOD-only. |
| 23 | Staff Profiles | "Manage and maintain the records of teaching and non-teaching staff belonging to the department." | src/app/(dashboard)/hod/faculty/page.tsx | DONE | The old text named the department(s) dynamically ("...for the Department of X"); the new text is fixed, so the department name is no longer shown. |
| 24 | Certificate Requests (empty states) | "No Certificate Requests Yet" + "Certificate requests submitted by students in your department will appear here with their respective section-wise status."; "No Pending Requests" + "There are currently no student permission requests awaiting your review or approval." | src/components/certifications/DepartmentOverview.tsx, src/components/certifications/Inbox.tsx | DONE | PLEASE CHECK: the second text says "student permission requests" but this is the Certificate Requests page. Applied exactly as given; it probably should say "certificate requests". The Inbox component is shared by other certificate approvers, so they see it too. |
| 25 | Student Permissions | "Review and approve student permission requests within your department and manage the associated approval workflow and routing rules." | src/app/(dashboard)/hod/student-permissions/page.tsx | DONE | |
| 26 | Mentoring (2 identical screenshots) | New description; note under the filters: "Only sections belonging to the academic years managed by your department are listed. Sections managed by another department (e.g., common first year) are assigned by that department's HOD. Students already assigned a mentor must be unassigned before being reassigned." | src/app/(dashboard)/hod/mentoring/page.tsx | DONE | |
| 27 | Edit Attendance | "Select a date and faculty member to modify department-wise student attendance after the class period ends. All changes are logged with the specified reason for accountability." | src/app/(dashboard)/hod/attendance-reports/page.tsx | DONE | |
| 28 | Not Posted Faculty Reports (2 identical screenshots) | Title "Pending Faculty Attendance Reports"; "Faculty who have not submitted student attendance reports for the selected day or period. Handle daily attendance corrections through the designated office correction process." | src/components/attendance/FacultyNotPostedView.tsx | DONE | Changed the component's defaults, so the Principal's copy of this report shows the new text too. |

Skipped in this batch: "Import Previous Student Attendance" - it is in the chat between Mentoring and Edit Attendance but no screenshot was attached for it.

## Batch 4 (screenshots 38-51)

| # | Screenshot | Change requested | File(s) changed | Status | Remarks |
|---|-----------|------------------|-----------------|--------|---------|
| 29 | Student Attendance dashboard, "Sections Compared" panel | Subtitle "Sections ranked from lowest to highest attendance. Select a section to filter the dashboard." | src/components/attendance/StudentAttendanceDashboard.tsx | DONE | Shared by HOD and Principal dashboards. |
| 30 | Student Attendance dashboard, page header | "Department-wise attendance records with day-wise, section-wise, subject-wise, and individual student details." | src/components/attendance/StudentAttendanceDashboard.tsx | DONE | HOD variant only; the Principal's (college-wide) description is unchanged. |
| 31 | Students > Strength report heading + note | "Student Strength Report - Department-wise and Year-wise" + "Only students assigned to your responsibility are included. For example, if you teach a common first-year branch, only its first-year students are counted; students from subsequent years are managed by the respective branch HODs." | - | SKIPPED | src/components/students/StudentStrengthDashboard.tsx already has uncommitted changes in your working tree that remove this note and rename the heading to "Branch & Year wise report". Editing it would collide with that work. Tell me which direction wins. |
| 32 | Students > Strength view chip + footer line | "Only students belonging to your assigned department are accessible."; remove "Counts always reflect the current position. Past sessions are not stored separately..." | - | SKIPPED | Same file and same reason. Your working tree already removes the "Counts always reflect..." line and the "Only students under your department" chip; the replacement chip text is not added. |
| 33 | My Payslips | "Monthly salary statements released by the Accounts Department, along with annual income tax details." | src/components/payroll/MyPayslips.tsx | DONE | |
| 34 | Work Adjustments | Page: "Manage class adjustments and period swaps with colleagues, and respond to requests for class substitutions or leave-period responsibilities." Card: "Reassign a scheduled period to a colleague handling the same section, allowing them to teach their assigned subject, or exchange periods with them on the same day." | src/app/(dashboard)/leave/adjustments/page.tsx, src/components/classAdjustments/ClassAdjustmentsPanel.tsx | DONE | Page text applied to the faculty variant only (the one in the screenshot). |
| 35 | Labs in the Same Period | "Assign student batches to their respective labs for periods scheduled simultaneously. These assignments remain fixed weekly. Faculty can mark attendance only for their assigned batches, and students can view only their allotted labs." | src/components/students/LabPeriodBatches.tsx | DONE | The orange "N periods still need a choice" line is unchanged. |
| 36 | Labs of this section | Heading "Labs of This Section"; "After assigning lab batches, configure each lab as Batch-wise, where faculty assess only their assigned batch, or No Batch, where the entire section attends together. Click Edit, select the required mode, and click Save to apply the changes." | src/components/students/SectionLabBatchModes.tsx | DONE | The Batch-wise / No Batch / Edit / Save words stay bold as before. |
| 37 | Lab Batches | "Organise students from your assigned sections into lab batches (Batch 1, Batch 2, etc.) for practical sessions." | src/app/(dashboard)/panel/students/batches/page.tsx | DONE | |
| 38 | Mentoring (faculty) | "Students assigned to you by the HOD. Access individual student profiles to monitor attendance, academic performance, and internal assessment marks." | src/app/(dashboard)/panel/mentoring/page.tsx | DONE | |
| 39 | Students (faculty) | "Student details and class lists for all sections assigned to you." | src/app/(dashboard)/panel/students/page.tsx | DONE | |
| 40 | Student Permissions (faculty) | "Student requests requiring faculty approval, including permission applications submitted by faculty on behalf of students for participation in activities and events." | src/app/(dashboard)/panel/student-permissions/page.tsx | DONE | The form banner / "Request Permission for Students" text is unchanged. |
| 41 | My Class Attendance | "Select the course, semester, and section to view the attendance report. Use the available filters to narrow down the results." | src/components/attendance/StudentAttendanceReportView.tsx | DONE | Shared with other attendance report pages that use this view. |
| 42 | Attendance Report (faculty) | "Select the required section and report view, then click Load Report to access detailed attendance records for the subjects assigned to you. View subject-wise attendance summaries, student attendance details, classes conducted, and classwork completed within the selected reporting period." | src/components/attendance/FacultyAttendanceReportView.tsx | DONE | Shared with the Principal's Attendance Report page. |

## Batch 5 (screenshots 52-58, faculty pages)

| # | Screenshot | Change requested | File(s) changed | Status | Remarks |
|---|-----------|------------------|-----------------|--------|---------|
| 43 | Mark Attendance | "Today's scheduled classes as per the published timetable. Consecutive lab periods are grouped into a single session, with attendance recorded separately for each period." | src/app/(dashboard)/panel/mark-attendance/page.tsx | DONE | |
| 44 | Feedback | Chat text: title "Student Feedback"; "Subject-wise student feedback on faculty teaching effectiveness and overall classroom experience." | - | SKIPPED | The screenshot is the faculty "Feedback" page that lists INTERVIEW feedback the faculty member submitted on candidates ("Go to My Interviews to submit feedback for candidates"). The new text describes student feedback on teaching, which is a different feature, so applying it would mislead. Confirm whether the text belongs to another page or the page should really change. |
| 45 | Mid Timetable (faculty) | "Mid examination dates, timings, and sessions as scheduled by the Exam Cell." | src/app/(dashboard)/panel/mid-timetable/page.tsx | DONE | Faculty page only; student and principal Mid Timetable pages unchanged. |
| 46 | Mid Question Papers | "Prepare Mid Exam question papers for all assigned subjects according to the Exam Cell's prescribed pattern and deadline. Obtain HOD approval; the Exam Cell will select the final question paper." | src/app/(dashboard)/panel/mid-bank/page.tsx | DONE | Applied to the "papers" variant shown in the screenshot; the "question banks" variant of the same page is unchanged. |
| 47 | Mid Marks (faculty) | "Enter question-wise Mid Exam marks for each section as per the question paper printed by the Exam Cell. Submit the marks to the Exam Cell for verification and freezing. Any changes after freezing require a formal request." | src/app/(dashboard)/panel/mid-marks/page.tsx | DONE | |
| 48 | CIE Marks (faculty, 2 identical screenshots) | OLD -> NEW CIE description | src/components/cea/CeaMarks.tsx | ALREADY DONE | Applied earlier; the screenshot still shows the old text because it was taken from the running app before the change. |

## Batch 6 (leftover items, done from the chat text)

| # | Item | Change | File(s) changed | Status | Remarks |
|---|------|--------|-----------------|--------|---------|
| 49 | Import Previous Student Attendance | Title "Import Previous Student Attendance"; new description; step heading "1. Upload the Attendance Register"; "Supported file formats: XLSX (one worksheet per section) or CSV (one section per file)"; the five rules rewritten with the chat wording | src/app/(dashboard)/college-office/student-attendance-import/page.tsx | DONE | No screenshot was supplied; done from the chat text. The HOD page re-exports this page, so the College Office sees the same text. |
| 50 | Student Strength Report heading + note (items 31/32 reopened) | Heading "Student Strength Report - Department-wise and Year-wise" (replaces "Branch & Year wise report"); note "Only students assigned to your responsibility are included..." shown for department-scoped (HOD) users | src/components/students/StudentStrengthDashboard.tsx | DONE | Overrides the uncommitted working-tree change that had removed the note and renamed the heading. |
| 51 | Strength view chip | "Only students belonging to your assigned department are accessible." chip for department-scoped users | src/components/students/StudentStrengthDashboard.tsx | DONE | "Counts always reflect..." line was already removed on this branch. |
| 52 | Student Feedback (faculty) | Title "Student Feedback"; "Subject-wise student feedback on faculty teaching effectiveness and overall classroom experience." | - | NOT DONE | No student-feedback-on-teaching page exists in the app (searched faculty and HOD pages). The only faculty "Feedback" page is for interview feedback on hiring candidates, so the text would be wrong there. Needs the page to be built or the correct page named. |

## Also changed earlier (by explicit request, before this log)
- Faculty My Timetable subtitle - src/app/(dashboard)/panel/teaching/page.tsx (two WhatsApp variants were given; used the longer one).
- Faculty CIE Marks subtitle - src/components/cea/CeaMarks.tsx.

## Not done (no attached screenshot)
Only Student Feedback (items 44 / 52) is still open; see remarks.

## Notes
- My earlier edits to the student pages had been reverted on disk by something outside this session; they were re-applied. If a git checkout/stash is run again they will be lost.
- Orphan text "Only the students you are responsible for are counted..." had no screenshot and no matching code; not applied.

## Batch 3 (College Office dashboard)

| # | Change requested | File(s) changed | Status | Remarks |
|---|------------------|-----------------|--------|---------|
| 18 | Students: remove the "Section " prefix in the Sections filter | src/app/(dashboard)/college-office/students/page.tsx | DONE | Options now show just the section name. Principal's Students page still has the prefix (not asked). |
| 19 | Add Student description: "...added without a section; the department or College Office can assign one later." | src/components/students/StudentFormDialog.tsx | DONE | Add mode only; edit text unchanged. |
| 20 | Rename "Staff Timings" to "Staff Check-In and Check-Out" | src/app/(dashboard)/college-office/staff-timings/page.tsx, src/components/layout/navConfig.ts | DONE | Page title + sidebar label. Description line unchanged. navConfig is a protected file: label text only. |
| 21 | Start Time / End Time labels -> Check-In Time / Check-Out Time | src/components/attendance/AttendanceTimingsCard.tsx | DONE | Card is also used on the Principal settings page, so it changes there too. |
| 22 | Attendance Timings card description rewritten | src/components/attendance/AttendanceTimingsCard.tsx | DONE | New text as supplied. |
| 23 | CSD -> CID (Data Science department code) | none | NOT DONE | The code is stored department data, not in source (CSD appears only in test fixtures). Edit it in the department's settings, or tell me to write a script. |

## Batch 4 (College Office timings follow-up)

| # | Change requested | File(s) changed | Status | Remarks |
|---|------------------|-----------------|--------|---------|
| 24 | "Grace Minutes" -> "Grace Period (Minutes)" | src/components/attendance/AttendanceTimingsCard.tsx | DONE | |
| 25 | "Not set: no early check-out rule" | none | NOT DONE | No replacement text was given. Text unchanged. |
| 26 | "Semester Timings" -> "Class Timings" (sidebar + page title) | src/components/layout/navConfig.ts, src/app/(dashboard)/college-office/timings/page.tsx | DONE | Other mentions of "Semester Timings" in messages / comments not changed. |
| 27 | Early check-out help text -> "A check-out before 4:00 PM will be marked as Early Exit, and a reason must be given. Faculty with pending classes must adjust them or get permission before leaving." | src/components/attendance/AttendanceTimingsCard.tsx | DONE | The time follows the saved Check-Out Time, shown in 12-hour form. |
| 28 | Class Timings page description | src/app/(dashboard)/college-office/timings/page.tsx | DONE | "Set the college start and end times, period timings, and break timings for each course and year." |
| 29 | Revert "Staff Check-In and Check-Out" -> "Staff Timings" (sidebar + page title) | navConfig.ts, college-office/staff-timings/page.tsx | DONE | Supersedes #20. |

## Batch 5 (Class Timings: roman year + short course)

| # | Change requested | File(s) changed | Status | Remarks |
|---|------------------|-----------------|--------|---------|
| 30 | "Year 1" -> "I B.Tech." on all Class Timings pages (list, edit page title, edit form strip, toast, semester text) | src/lib/academic/format.ts (new `classYearLabel`), src/app/(dashboard)/college-office/timings/page.tsx, .../[year]/edit/page.tsx, src/components/academics/CourseYearTimingForm.tsx | DONE | Falls back to "I Year" when the course name is unknown. The form is shared, so the Principal's course-year timings page reads the same way. |

## Batch 6 (Class Timings form wording)

| # | Change requested | File(s) changed | Status | Remarks |
|---|------------------|-----------------|--------|---------|
| 31 | Top strip -> "The class timings, breaks and academic dates set below will apply only to this year." | src/components/academics/CourseYearTimingForm.tsx | DONE | The "Editing <year>" lead-in is gone (the page title already names the year). |
| 32 | Semester card text -> "For each semester, set the start and end dates for semester & attendance." | same | DONE | The note " Set by the Principal or the College Admin." still shows when the viewer can't edit the dates. |
| 33 | Date labels: Semester Start -> "Commencement of Sem", Class-Work Start -> "Commencement of Classwork" | same | DONE | Hint now "Blank = Commencement of Sem". Class-Work End / Semester End labels not changed (not asked); the order-error toast still uses the old names. |
