# Module 19: Counselling & Feedback - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Counselling, counsellor meetings, faculty feedback

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 22 |
| API routes | 36 |
| Firestore collections used | 37 |
| Test files | 18 |
| Tests passed / failed / skipped | 133 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 67% | 24 |
| `GurunadaRao` | 23% | 19 |
| `lakshmi-prasad-1` | 4% | 4 |
| `PujyaNigama26` | 3% | 2 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/academics/feedback-questions`](../../src/app/%28dashboard%29/academics/feedback-questions/page.tsx) |  |  |  |  |
| [`/hod/counselling/[studentId]`](../../src/app/%28dashboard%29/hod/counselling/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/hod/counselling`](../../src/app/%28dashboard%29/hod/counselling/page.tsx) |  |  |  |  |
| [`/hod/mentoring/[studentId]`](../../src/app/%28dashboard%29/hod/mentoring/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/hod/mentoring`](../../src/app/%28dashboard%29/hod/mentoring/page.tsx) |  |  |  |  |
| [`/hod/subject-feedback`](../../src/app/%28dashboard%29/hod/subject-feedback/page.tsx) |  |  |  |  |
| [`/panel/counselling/[studentId]`](../../src/app/%28dashboard%29/panel/counselling/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/panel/counselling`](../../src/app/%28dashboard%29/panel/counselling/page.tsx) |  |  |  |  |
| [`/panel/feedback`](../../src/app/%28dashboard%29/panel/feedback/page.tsx) |  |  |  |  |
| [`/panel/mentoring/[studentId]`](../../src/app/%28dashboard%29/panel/mentoring/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/panel/mentoring`](../../src/app/%28dashboard%29/panel/mentoring/page.tsx) |  |  |  |  |
| [`/principal/counselling/[studentId]`](../../src/app/%28dashboard%29/principal/counselling/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/principal/counselling`](../../src/app/%28dashboard%29/principal/counselling/page.tsx) |  |  |  |  |
| [`/principal/mentoring/[studentId]`](../../src/app/%28dashboard%29/principal/mentoring/%5BstudentId%5D/page.tsx) |  |  |  |  |
| [`/principal/mentoring`](../../src/app/%28dashboard%29/principal/mentoring/page.tsx) |  |  |  |  |
| [`/principal/subject-feedback`](../../src/app/%28dashboard%29/principal/subject-feedback/page.tsx) |  |  |  |  |
| [`/student/counselling`](../../src/app/%28dashboard%29/student/counselling/page.tsx) |  |  |  |  |
| [`/student/feedback`](../../src/app/%28dashboard%29/student/feedback/page.tsx) |  |  |  |  |
| [`/student/mentor-meetings`](../../src/app/%28dashboard%29/student/mentor-meetings/page.tsx) |  |  |  |  |
| [`/student/mentoring`](../../src/app/%28dashboard%29/student/mentoring/page.tsx) |  |  |  |  |
| [`/feedback/[id]/[sub]/[item]`](../../src/app/feedback/%5Bid%5D/%5Bsub%5D/%5Bitem%5D/page.tsx) |  |  |  |  |
| [`/feedback/[id]/[sub]`](../../src/app/feedback/%5Bid%5D/%5Bsub%5D/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/counselling/periods` | GET POST PATCH DELETE |  |  |  |  |
| `/api/college/mentoring/assign-by-roll` | POST |  |  |  |  |
| `/api/college/mentoring/assign` | POST |  |  |  |  |
| `/api/college/mentoring/college-students/[id]` | GET |  |  |  |  |
| `/api/college/mentoring/college-students/mentors` | GET |  |  |  |  |
| `/api/college/mentoring/college-students/options` | GET |  |  |  |  |
| `/api/college/mentoring/college-students` | GET |  |  |  |  |
| `/api/college/mentoring/mentors` | GET |  |  |  |  |
| `/api/college/mentoring/my-mentees` | GET |  |  |  |  |
| `/api/college/mentoring/overview` | GET |  |  |  |  |
| `/api/college/mentoring/parent-details/[id]` | GET PATCH |  |  |  |  |
| `/api/college/mentoring/search` | GET |  |  |  |  |
| `/api/college/mentoring/sections` | GET |  |  |  |  |
| `/api/college/mentoring/students/[id]/notes/[noteId]` | DELETE |  |  |  |  |
| `/api/college/mentoring/students/[id]/notes` | GET POST |  |  |  |  |
| `/api/college/mentoring/students/[id]/record/entries/[entryId]` | PATCH DELETE |  |  |  |  |
| `/api/college/mentoring/students/[id]/record/entries` | POST |  |  |  |  |
| `/api/college/mentoring/students/[id]/record/profile` | PATCH |  |  |  |  |
| `/api/college/mentoring/students/[id]/record/semester` | PATCH |  |  |  |  |
| `/api/college/mentoring/students/[id]` | GET |  |  |  |  |
| `/api/college/mentoring/students` | GET |  |  |  |  |
| `/api/college/panel-feedback` | GET POST |  |  |  |  |
| `/api/college/settings/counselling` | GET PUT |  |  |  |  |
| `/api/college/student-feedback` | GET |  |  |  |  |
| `/api/college/student/me/mentoring/record/entries/[entryId]` | PATCH DELETE |  |  |  |  |
| `/api/college/student/me/mentoring/record/entries` | POST |  |  |  |  |
| `/api/college/student/me/mentoring` | GET |  |  |  |  |
| `/api/college/subject-feedback/forms/[id]` | PATCH |  |  |  |  |
| `/api/college/subject-feedback/forms` | GET POST |  |  |  |  |
| `/api/college/subject-feedback/options` | GET |  |  |  |  |
| `/api/college/subject-feedback/results` | GET |  |  |  |  |
| `/api/college/subject-feedback/settings` | GET PUT |  |  |  |  |
| `/api/college/subject-feedback/student` | GET POST |  |  |  |  |
| `/api/cron/counselling-sync` | POST |  |  |  |  |
| `/api/public/student-feedback` | GET POST |  |  |  |  |
| `/api/upload/mentoring-doc` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `auditLogs` |  |  |  |
| `candidateApplications` |  |  |  |
| `candidates` |  |  |  |
| `classAdjustments` |  |  |  |
| `colleges` |  |  |  |
| `courseCatalog` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departmentHistory` |  |  |  |
| `departments` |  |  |  |
| `examMidSchedules` |  |  |  |
| `facultyMembers` |  |  |  |
| `feedbackForms` |  |  |  |
| `feedbackReceipts` |  |  |  |
| `feedbackResponses` |  |  |  |
| `hiringBatches` |  |  |  |
| `internalExamMarks` |  |  |  |
| `invigilationDuties` |  |  |  |
| `mentoringEntries` |  |  |  |
| `mentoringNotes` |  |  |  |
| `mentoringProfile` |  |  |  |
| `mentoringSemesters` |  |  |  |
| `midBankAssignments` |  |  |  |
| `midBankDeadlines` |  |  |  |
| `midMarksSheets` |  |  |  |
| `panelFeedback` |  |  |  |
| `sections` |  |  |  |
| `settings` |  |  |  |
| `studentFeedback` |  |  |  |
| `students` |  |  |  |
| `subjectSemesterAssignments` |  |  |  |
| `subjects` |  |  |  |
| `teachingAssignments` |  |  |  |
| `timetableDrafts` |  |  |  |
| `timetableIncharges` |  |  |  |
| `timetableSlots` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/mentoring/assign/assign.route.test.ts` | 2 | 0 | 0 |
| `src/app/api/college/settings/counselling/route.test.ts` | 7 | 0 | 0 |
| `src/lib/counselling/enabled.test.ts` | 6 | 0 | 0 |
| `src/lib/counselling/loadContext.test.ts` | 6 | 0 | 0 |
| `src/lib/counselling/rules.test.ts` | 7 | 0 | 0 |
| `src/lib/counselling/server.switch.test.ts` | 2 | 0 | 0 |
| `src/lib/counselling/server.test.ts` | 11 | 0 | 0 |
| `src/lib/mentoring/assignMentor.test.ts` | 2 | 0 | 0 |
| `src/lib/mentoring/overview.test.ts` | 6 | 0 | 0 |
| `src/lib/mentoring/profileRecord.test.ts` | 18 | 0 | 0 |
| `src/lib/mentoring/recordSections.test.ts` | 13 | 0 | 0 |
| `src/lib/mentoring/rollAssignment.test.ts` | 9 | 0 | 0 |
| `src/lib/mentoring/semesterRanges.test.ts` | 13 | 0 | 0 |
| `src/lib/mentoring/semesterWindows.test.ts` | 13 | 0 | 0 |
| `src/lib/pdf/facultyFeedbackTemplate.test.ts` | 2 | 0 | 0 |
| `src/lib/students/counsellorRoster.test.ts` | 2 | 0 | 0 |
| `src/lib/students/mentorFilter.test.ts` | 3 | 0 | 0 |
| `src/lib/subjectFeedback/subjectFeedback.test.ts` | 11 | 0 | 0 |

## 7. Checks

- [ ] Every menu page opens, on desktop and phone.
- [ ] Add, edit, delete and approve work.
- [ ] Each role sees only what it should; another college's and another department's data is refused.
- [ ] Resigned or retired faculty cannot change anything.
- [ ] Two people acting on the same record at once does not lose a change.
- [ ] Pressing Submit twice does not create two records.
- [ ] Dates are DD/MM/YYYY and use IST.
- [ ] Exports, imports and PDFs match the screen.
- [ ] Notifications reach the right people.
- [ ] Lists load without reading a whole collection when a filtered query would do.

## 8. Findings

Severity: **High** = wrong data, lost data, or access that should be refused. **Medium** = a task cannot be completed. **Low** = wording or layout.

| # | Severity | Screen / route | What happens | Steps to repeat | Fix / PR | Status |
|---|---|---|---|---|---|---|
| 1 |  |  |  |  |  |  |

## 9. Result

Ready for the pilot: Yes / No

Open items:
