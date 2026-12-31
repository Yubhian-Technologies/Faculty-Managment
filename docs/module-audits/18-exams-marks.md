# Module 18: Exams & Marks - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** Sivaathmika (`msivaathmika-netizen`)  
**Includes:** Mid exams, question bank and paper, seating, invigilation, CIE, internal marks, results, exam fees

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 49 |
| API routes | 90 |
| Firestore collections used | 60 |
| Test files | 37 |
| Tests passed / failed / skipped | 300 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 70% | 142 |
| `GurunadaRao` | 7% | 24 |
| `msivaathmika-netizen` | 6% | 10 |
| `PujyaNigama26` | 5% | 10 |
| `lakshmi-prasad-1` | 4% | 14 |
| `sivasubbu687-sys` | 4% | 5 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/exam-cell/cea`](../../src/app/%28dashboard%29/exam-cell/cea/page.tsx) |  |  |  |  |
| [`/exam-cell/configure`](../../src/app/%28dashboard%29/exam-cell/configure/page.tsx) |  |  |  |  |
| [`/exam-cell/exam-rooms`](../../src/app/%28dashboard%29/exam-cell/exam-rooms/page.tsx) |  |  |  |  |
| [`/exam-cell/guidelines`](../../src/app/%28dashboard%29/exam-cell/guidelines/page.tsx) |  |  |  |  |
| [`/exam-cell/invigilation/[id]`](../../src/app/%28dashboard%29/exam-cell/invigilation/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/invigilation`](../../src/app/%28dashboard%29/exam-cell/invigilation/page.tsx) |  |  |  |  |
| [`/exam-cell/mid-configuration`](../../src/app/%28dashboard%29/exam-cell/mid-configuration/page.tsx) |  |  |  |  |
| [`/exam-cell/mid-marks`](../../src/app/%28dashboard%29/exam-cell/mid-marks/page.tsx) |  |  |  |  |
| [`/exam-cell/mid-marks/sheets/[sheetId]`](../../src/app/%28dashboard%29/exam-cell/mid-marks/sheets/%5BsheetId%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/mid-question-paper`](../../src/app/%28dashboard%29/exam-cell/mid-question-paper/page.tsx) |  |  |  |  |
| [`/exam-cell/mid-timetable/[planId]`](../../src/app/%28dashboard%29/exam-cell/mid-timetable/%5BplanId%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/mid-timetable`](../../src/app/%28dashboard%29/exam-cell/mid-timetable/page.tsx) |  |  |  |  |
| [`/exam-cell/mid-timings`](../../src/app/%28dashboard%29/exam-cell/mid-timings/page.tsx) |  |  |  |  |
| [`/exam-cell/question-banks/[deadlineId]/[bankId]`](../../src/app/%28dashboard%29/exam-cell/question-banks/%5BdeadlineId%5D/%5BbankId%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/question-banks/[deadlineId]`](../../src/app/%28dashboard%29/exam-cell/question-banks/%5BdeadlineId%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/question-banks`](../../src/app/%28dashboard%29/exam-cell/question-banks/page.tsx) |  |  |  |  |
| [`/exam-cell/result-rules`](../../src/app/%28dashboard%29/exam-cell/result-rules/page.tsx) |  |  |  |  |
| [`/exam-cell/results-analysis`](../../src/app/%28dashboard%29/exam-cell/results-analysis/page.tsx) |  |  |  |  |
| [`/exam-cell/seating/[id]`](../../src/app/%28dashboard%29/exam-cell/seating/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/seating`](../../src/app/%28dashboard%29/exam-cell/seating/page.tsx) |  |  |  |  |
| [`/exam-cell/semester-results/[id]`](../../src/app/%28dashboard%29/exam-cell/semester-results/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/semester-results/import`](../../src/app/%28dashboard%29/exam-cell/semester-results/import/page.tsx) |  |  |  |  |
| [`/exam-cell/semester-results`](../../src/app/%28dashboard%29/exam-cell/semester-results/page.tsx) |  |  |  |  |
| [`/hod/cea`](../../src/app/%28dashboard%29/hod/cea/page.tsx) |  |  |  |  |
| [`/hod/internal-exam`](../../src/app/%28dashboard%29/hod/internal-exam/page.tsx) |  |  |  |  |
| [`/hod/mid-paper-setter`](../../src/app/%28dashboard%29/hod/mid-paper-setter/page.tsx) |  |  |  |  |
| [`/hod/question-banks/[deadlineId]/[bankId]`](../../src/app/%28dashboard%29/hod/question-banks/%5BdeadlineId%5D/%5BbankId%5D/page.tsx) |  |  |  |  |
| [`/hod/question-banks/[deadlineId]`](../../src/app/%28dashboard%29/hod/question-banks/%5BdeadlineId%5D/page.tsx) |  |  |  |  |
| [`/hod/question-banks`](../../src/app/%28dashboard%29/hod/question-banks/page.tsx) |  |  |  |  |
| [`/hod/results-analysis`](../../src/app/%28dashboard%29/hod/results-analysis/page.tsx) |  |  |  |  |
| [`/panel/cea`](../../src/app/%28dashboard%29/panel/cea/page.tsx) |  |  |  |  |
| [`/panel/internal-exam`](../../src/app/%28dashboard%29/panel/internal-exam/page.tsx) |  |  |  |  |
| [`/panel/invigilation`](../../src/app/%28dashboard%29/panel/invigilation/page.tsx) |  |  |  |  |
| [`/panel/mid-bank/[id]`](../../src/app/%28dashboard%29/panel/mid-bank/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/panel/mid-bank/[id]/review`](../../src/app/%28dashboard%29/panel/mid-bank/%5Bid%5D/review/page.tsx) |  |  |  |  |
| [`/panel/mid-bank`](../../src/app/%28dashboard%29/panel/mid-bank/page.tsx) |  |  |  |  |
| [`/panel/mid-bank/prepare`](../../src/app/%28dashboard%29/panel/mid-bank/prepare/page.tsx) |  |  |  |  |
| [`/panel/mid-marks/[assignmentId]/[mid]`](../../src/app/%28dashboard%29/panel/mid-marks/%5BassignmentId%5D/%5Bmid%5D/page.tsx) |  |  |  |  |
| [`/panel/mid-marks`](../../src/app/%28dashboard%29/panel/mid-marks/page.tsx) |  |  |  |  |
| [`/panel/mid-timetable`](../../src/app/%28dashboard%29/panel/mid-timetable/page.tsx) |  |  |  |  |
| [`/panel/section/mid-marks`](../../src/app/%28dashboard%29/panel/section/mid-marks/page.tsx) |  |  |  |  |
| [`/principal/internal-marks/enter`](../../src/app/%28dashboard%29/principal/internal-marks/enter/page.tsx) |  |  |  |  |
| [`/principal/internal-marks`](../../src/app/%28dashboard%29/principal/internal-marks/page.tsx) |  |  |  |  |
| [`/principal/mid-timetable`](../../src/app/%28dashboard%29/principal/mid-timetable/page.tsx) |  |  |  |  |
| [`/principal/results-analysis`](../../src/app/%28dashboard%29/principal/results-analysis/page.tsx) |  |  |  |  |
| [`/student/cea`](../../src/app/%28dashboard%29/student/cea/page.tsx) |  |  |  |  |
| [`/student/mid-marks`](../../src/app/%28dashboard%29/student/mid-marks/page.tsx) |  |  |  |  |
| [`/student/mid-timetable`](../../src/app/%28dashboard%29/student/mid-timetable/page.tsx) |  |  |  |  |
| [`/student/results`](../../src/app/%28dashboard%29/student/results/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/cea/marks/[sheetId]` | GET PATCH |  |  |  |  |
| `/api/college/cea/marks` | GET POST |  |  |  |  |
| `/api/college/cea/marks/upload` | GET POST |  |  |  |  |
| `/api/college/cea/plans/[subjectId]` | GET PUT |  |  |  |  |
| `/api/college/cea/sections` | GET |  |  |  |  |
| `/api/college/cea/settings` | GET PUT |  |  |  |  |
| `/api/college/cea/subjects` | GET |  |  |  |  |
| `/api/college/exam-circulars/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/exam-circulars` | GET POST |  |  |  |  |
| `/api/college/exam-configurations` | GET POST PATCH |  |  |  |  |
| `/api/college/exam-guidelines/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/exam-guidelines` | GET POST |  |  |  |  |
| `/api/college/exam-marks-categories/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/exam-marks-categories` | GET POST |  |  |  |  |
| `/api/college/exam-mid-schedules/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/exam-mid-schedules` | GET POST |  |  |  |  |
| `/api/college/exam-mid-settings` | GET PUT |  |  |  |  |
| `/api/college/exam-results/analytics` | GET |  |  |  |  |
| `/api/college/exam-results/batches/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/exam-results/batches/[id]/template` | GET |  |  |  |  |
| `/api/college/exam-results/batches` | GET |  |  |  |  |
| `/api/college/exam-results/import` | POST |  |  |  |  |
| `/api/college/exam-results/options` | GET |  |  |  |  |
| `/api/college/exam-results/rules` | GET PUT |  |  |  |  |
| `/api/college/exam-results/sittings` | GET |  |  |  |  |
| `/api/college/exam-rooms/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/exam-rooms` | GET POST |  |  |  |  |
| `/api/college/exam-seating/[id]/allot` | POST |  |  |  |  |
| `/api/college/exam-seating/[id]/check` | GET |  |  |  |  |
| `/api/college/exam-seating/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/exam-seating/marks` | GET |  |  |  |  |
| `/api/college/exam-seating/paired` | GET POST |  |  |  |  |
| `/api/college/exam-seating` | GET POST |  |  |  |  |
| `/api/college/exam-seating/sections` | GET |  |  |  |  |
| `/api/college/internal-exam-marks/[id]` | GET PATCH |  |  |  |  |
| `/api/college/internal-exam-marks/on-behalf` | GET POST |  |  |  |  |
| `/api/college/internal-exam-marks` | GET POST |  |  |  |  |
| `/api/college/invigilation/duties/[id]` | PATCH |  |  |  |  |
| `/api/college/invigilation/my` | GET |  |  |  |  |
| `/api/college/invigilation/schedules/[id]/candidates` | GET |  |  |  |  |
| `/api/college/invigilation/schedules/[id]/duties` | POST |  |  |  |  |
| `/api/college/invigilation/schedules/[id]/publish` | POST |  |  |  |  |
| `/api/college/invigilation/schedules/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/invigilation/schedules` | GET POST |  |  |  |  |
| `/api/college/mid-bank-assignments` | GET POST |  |  |  |  |
| `/api/college/mid-bank-deadlines/[id]/progress` | GET |  |  |  |  |
| `/api/college/mid-bank-deadlines/[id]` | PATCH DELETE |  |  |  |  |
| `/api/college/mid-bank-deadlines` | GET POST |  |  |  |  |
| `/api/college/mid-bank-rules` | GET PUT DELETE |  |  |  |  |
| `/api/college/mid-bank-subject-splits` | GET PUT DELETE |  |  |  |  |
| `/api/college/mid-exam-formats` | GET PUT DELETE |  |  |  |  |
| `/api/college/mid-marks-entry` | GET PUT |  |  |  |  |
| `/api/college/mid-marks-report` | GET |  |  |  |  |
| `/api/college/mid-marks-sheets/[sheetId]` | GET PATCH |  |  |  |  |
| `/api/college/mid-marks-sheets/freeze` | POST |  |  |  |  |
| `/api/college/mid-marks-sheets/questions` | GET PUT |  |  |  |  |
| `/api/college/mid-marks-sheets` | GET POST |  |  |  |  |
| `/api/college/mid-marks-sheets/upload` | POST |  |  |  |  |
| `/api/college/mid-marks/layout` | PUT |  |  |  |  |
| `/api/college/mid-marks/open` | POST |  |  |  |  |
| `/api/college/mid-marks/overview` | GET |  |  |  |  |
| `/api/college/mid-marks/remind` | POST |  |  |  |  |
| `/api/college/mid-marks/sheet` | GET |  |  |  |  |
| `/api/college/mid-marks/submit` | POST |  |  |  |  |
| `/api/college/mid-marks/upload` | POST |  |  |  |  |
| `/api/college/mid-paper-choices/final` | GET |  |  |  |  |
| `/api/college/mid-paper-choices` | GET POST DELETE |  |  |  |  |
| `/api/college/mid-paper-patterns` | GET PUT DELETE |  |  |  |  |
| `/api/college/mid-paper-templates` | GET PUT DELETE |  |  |  |  |
| `/api/college/mid-question-banks/[id]/approval` | POST |  |  |  |  |
| `/api/college/mid-question-banks/[id]/paper-questions/[qid]` | PATCH |  |  |  |  |
| `/api/college/mid-question-banks/[id]/questions/[qid]` | PATCH |  |  |  |  |
| `/api/college/mid-question-banks/[id]` | GET PATCH |  |  |  |  |
| `/api/college/mid-question-banks/[id]/suggestions` | GET POST PATCH |  |  |  |  |
| `/api/college/mid-question-banks/[id]/update-pattern` | GET POST |  |  |  |  |
| `/api/college/mid-question-banks/prepare` | GET |  |  |  |  |
| `/api/college/mid-question-banks` | GET POST |  |  |  |  |
| `/api/college/mid-question-papers` | POST |  |  |  |  |
| `/api/college/mid-timetables/[planId]/branch-order` | PUT |  |  |  |  |
| `/api/college/mid-timetables/[planId]/branches/[branchKey]` | PUT |  |  |  |  |
| `/api/college/mid-timetables/[planId]/reschedule` | POST |  |  |  |  |
| `/api/college/mid-timetables/[planId]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/mid-timetables/published` | GET |  |  |  |  |
| `/api/college/mid-timetables` | GET POST |  |  |  |  |
| `/api/college/student-mid-marks` | GET |  |  |  |  |
| `/api/college/student/me/cea` | GET |  |  |  |  |
| `/api/college/student/me/mid-marks` | GET |  |  |  |  |
| `/api/college/student/me/results` | GET |  |  |  |  |
| `/api/college/subject-outcomes/[id]` | GET PUT |  |  |  |  |
| `/api/upload/mid-question-image` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `academicSessions` |  |  |  |
| `auditLogs` |  |  |  |
| `ceaMarks` |  |  |  |
| `ceaPlans` |  |  |  |
| `ceaSettings` |  |  |  |
| `colleges` |  |  |  |
| `courseCatalog` |  |  |  |
| `courseYearTimings` |  |  |  |
| `courses` |  |  |  |
| `departments` |  |  |  |
| `examCirculars` |  |  |  |
| `examConfigurations` |  |  |  |
| `examGuidelines` |  |  |  |
| `examMarksCategories` |  |  |  |
| `examMidSchedules` |  |  |  |
| `examResultRules` |  |  |  |
| `examRooms` |  |  |  |
| `examSeatingPlans` |  |  |  |
| `examSettings` |  |  |  |
| `facultyMembers` |  |  |  |
| `internalExamMarks` |  |  |  |
| `invigilationDuties` |  |  |  |
| `invigilationFacultyLocks` |  |  |  |
| `invigilationSchedules` |  |  |  |
| `invigilationSlotLocks` |  |  |  |
| `midBankAssignments` |  |  |  |
| `midBankDeadlines` |  |  |  |
| `midBankRules` |  |  |  |
| `midBankSectionClaims` |  |  |  |
| `midBankSubjectSplits` |  |  |  |
| `midExamFormats` |  |  |  |
| `midExamPlans` |  |  |  |
| `midMarksEntry` |  |  |  |
| `midMarksLayouts` |  |  |  |
| `midMarksOpen` |  |  |  |
| `midMarksSheets` |  |  |  |
| `midPaperChoices` |  |  |  |
| `midPaperPatterns` |  |  |  |
| `midPaperSets` |  |  |  |
| `midPaperTemplates` |  |  |  |
| `midQuestionBanks` |  |  |  |
| `midTimetables` |  |  |  |
| `notifications` |  |  |  |
| `questions` |  |  |  |
| `roleSeats` |  |  |  |
| `sections` |  |  |  |
| `semesterResultBatches` |  |  |  |
| `semesterResults` |  |  |  |
| `students` |  |  |  |
| `subjectOutcomes` |  |  |  |
| `subjectSemesterAssignments` |  |  |  |
| `subjectSyllabus` |  |  |  |
| `subjects` |  |  |  |
| `suggestions` |  |  |  |
| `supportingStaff` |  |  |  |
| `systemUsers` |  |  |  |
| `teachingAssignments` |  |  |  |
| `timetableDrafts` |  |  |  |
| `timetableSlots` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/mid-question-banks/route.test.ts` | 7 | 0 | 0 |
| `src/components/layout/examCellNav.test.ts` | 2 | 0 | 0 |
| `src/lib/cea/ceaFlow.test.ts` | 2 | 0 | 0 |
| `src/lib/cea/paper.test.ts` | 7 | 0 | 0 |
| `src/lib/cea/rules.test.ts` | 3 | 0 | 0 |
| `src/lib/cea/upload.test.ts` | 5 | 0 | 0 |
| `src/lib/examFees/examFeeFlow.test.ts` | 10 | 0 | 0 |
| `src/lib/examFees/examFeeTimetable.test.ts` | 7 | 0 | 0 |
| `src/lib/examFees/rules.test.ts` | 17 | 0 | 0 |
| `src/lib/examResults/analytics.test.ts` | 12 | 0 | 0 |
| `src/lib/examResults/deleteSheet.test.ts` | 6 | 0 | 0 |
| `src/lib/examResults/gpa.test.ts` | 33 | 0 | 0 |
| `src/lib/examResults/importRows.test.ts` | 40 | 0 | 0 |
| `src/lib/examResults/sheet.test.ts` | 16 | 0 | 0 |
| `src/lib/examResults/studentResults.test.ts` | 7 | 0 | 0 |
| `src/lib/examResults/studentSittings.test.ts` | 4 | 0 | 0 |
| `src/lib/exams/detainedExamRoster.test.ts` | 2 | 0 | 0 |
| `src/lib/exams/internalExamMarks.test.ts` | 16 | 0 | 0 |
| `src/lib/exams/marksBreakdown.test.ts` | 1 | 0 | 0 |
| `src/lib/exams/midMarksEntry.test.ts` | 4 | 0 | 0 |
| `src/lib/exams/midMarksUploadRows.test.ts` | 3 | 0 | 0 |
| `src/lib/exams/midProgressRows.test.ts` | 2 | 0 | 0 |
| `src/lib/exams/onBehalf.test.ts` | 2 | 0 | 0 |
| `src/lib/exams/questionMarks.test.ts` | 6 | 0 | 0 |
| `src/lib/exams/roomLayout.test.ts` | 4 | 0 | 0 |
| `src/lib/exams/seatingAllocator.test.ts` | 5 | 0 | 0 |
| `src/lib/exams/seatingLayers.test.ts` | 4 | 0 | 0 |
| `src/lib/exams/seatingPaired.test.ts` | 3 | 0 | 0 |
| `src/lib/exams/seatingTiming.test.ts` | 1 | 0 | 0 |
| `src/lib/exams/sectionRoster.elective.test.ts` | 3 | 0 | 0 |
| `src/lib/faculty/qualifiedExams.test.ts` | 8 | 0 | 0 |
| `src/lib/invigilation/assign.test.ts` | 9 | 0 | 0 |
| `src/lib/invigilation/invigilation.test.ts` | 19 | 0 | 0 |
| `src/lib/midMarks/format.test.ts` | 17 | 0 | 0 |
| `src/lib/midMarks/sectionReport.test.ts` | 2 | 0 | 0 |
| `src/lib/midMarks/sheet.test.ts` | 8 | 0 | 0 |
| `src/lib/midTimetable/examDays.test.ts` | 3 | 0 | 0 |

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
