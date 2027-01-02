# Module 14: Events, Reports & Circulars - Audit Report

**Owner:** Sivaathmika (`msivaathmika-netizen`), Dharani (`Dharani-Naripeddi`)  
**Backup:** -  
**Includes:** Event requests, events, monthly reports, incident reports, circulars, notices, letters

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 30 |
| API routes | 32 |
| Firestore collections used | 39 |
| Test files | 10 |
| Tests passed / failed / skipped | 76 / 0 / 5 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `GurunadaRao` | 23% | 27 |
| `msivaathmika-netizen` | 19% | 9 |
| `rishikakarla` | 15% | 20 |
| `Dharani-Naripeddi` | 14% | 6 |
| `udaysanjay` | 12% | 6 |
| `susmithareddy3112` | 5% | 4 |
| `lakshmi-prasad-1` | 4% | 5 |
| `PujyaNigama26` | 4% | 7 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/academics/incident-record`](../../src/app/%28dashboard%29/academics/incident-record/page.tsx) |  |  |  |  |
| [`/accounts/event-requests`](../../src/app/%28dashboard%29/accounts/event-requests/page.tsx) |  |  |  |  |
| [`/circulars/[id]`](../../src/app/%28dashboard%29/circulars/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/college-office/documents/[department]/[vacancyId]`](../../src/app/%28dashboard%29/college-office/documents/%5Bdepartment%5D/%5BvacancyId%5D/page.tsx) |  |  |  |  |
| [`/college-office/documents/[department]`](../../src/app/%28dashboard%29/college-office/documents/%5Bdepartment%5D/page.tsx) |  |  |  |  |
| [`/college-office/documents/candidate/[applicationId]`](../../src/app/%28dashboard%29/college-office/documents/candidate/%5BapplicationId%5D/page.tsx) |  |  |  |  |
| [`/college-office/documents`](../../src/app/%28dashboard%29/college-office/documents/page.tsx) |  |  |  |  |
| [`/college-office/incident-report`](../../src/app/%28dashboard%29/college-office/incident-report/page.tsx) |  |  |  |  |
| [`/college-office/students/[studentId]/documents`](../../src/app/%28dashboard%29/college-office/students/%5BstudentId%5D/documents/page.tsx) |  |  |  |  |
| [`/documents/[id]`](../../src/app/%28dashboard%29/documents/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/documents`](../../src/app/%28dashboard%29/documents/page.tsx) |  |  |  |  |
| [`/exam-cell/circulars`](../../src/app/%28dashboard%29/exam-cell/circulars/page.tsx) |  |  |  |  |
| [`/hod/event-requests`](../../src/app/%28dashboard%29/hod/event-requests/page.tsx) |  |  |  |  |
| [`/hod/events`](../../src/app/%28dashboard%29/hod/events/page.tsx) |  |  |  |  |
| [`/hod/incident-record`](../../src/app/%28dashboard%29/hod/incident-record/page.tsx) |  |  |  |  |
| [`/hod/monthly-records/[[...slug]]`](../../src/app/%28dashboard%29/hod/monthly-records/%5B%5B...slug%5D%5D/page.tsx) |  |  |  |  |
| [`/hod/monthly-report`](../../src/app/%28dashboard%29/hod/monthly-report/page.tsx) |  |  |  |  |
| [`/management/event-requests`](../../src/app/%28dashboard%29/management/event-requests/page.tsx) |  |  |  |  |
| [`/panel/event-requests`](../../src/app/%28dashboard%29/panel/event-requests/page.tsx) |  |  |  |  |
| [`/panel/events`](../../src/app/%28dashboard%29/panel/events/page.tsx) |  |  |  |  |
| [`/panel/monthly-records/[...slug]`](../../src/app/%28dashboard%29/panel/monthly-records/%5B...slug%5D/page.tsx) |  |  |  |  |
| [`/panel/monthly-records`](../../src/app/%28dashboard%29/panel/monthly-records/page.tsx) |  |  |  |  |
| [`/principal/appointment-letters`](../../src/app/%28dashboard%29/principal/appointment-letters/page.tsx) |  |  |  |  |
| [`/principal/circulars`](../../src/app/%28dashboard%29/principal/circulars/page.tsx) |  |  |  |  |
| [`/principal/event-requests`](../../src/app/%28dashboard%29/principal/event-requests/page.tsx) |  |  |  |  |
| [`/principal/events`](../../src/app/%28dashboard%29/principal/events/page.tsx) |  |  |  |  |
| [`/principal/incident-record`](../../src/app/%28dashboard%29/principal/incident-record/page.tsx) |  |  |  |  |
| [`/principal/monthly-report`](../../src/app/%28dashboard%29/principal/monthly-report/page.tsx) |  |  |  |  |
| [`/reports`](../../src/app/%28dashboard%29/reports/page.tsx) |  |  |  |  |
| [`/student/documents`](../../src/app/%28dashboard%29/student/documents/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/appointment-letters` | GET POST |  |  |  |  |
| `/api/college/event-requests/[id]/closure` | POST PATCH |  |  |  |  |
| `/api/college/event-requests/[id]/report` | POST |  |  |  |  |
| `/api/college/event-requests/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/event-requests/bill-header` | GET |  |  |  |  |
| `/api/college/event-requests/export` | GET |  |  |  |  |
| `/api/college/event-requests` | GET POST |  |  |  |  |
| `/api/college/events-directory` | GET |  |  |  |  |
| `/api/college/faculty-monthly-report/[uid]` | GET |  |  |  |  |
| `/api/college/faculty-monthly-report` | GET |  |  |  |  |
| `/api/college/incident-reports/inbox` | GET POST |  |  |  |  |
| `/api/college/incident-reports` | GET POST |  |  |  |  |
| `/api/college/monthly-reports/[month]/[departmentId]` | PUT POST |  |  |  |  |
| `/api/college/monthly-reports/auto` | GET |  |  |  |  |
| `/api/college/monthly-reports/mine` | GET |  |  |  |  |
| `/api/college/monthly-reports` | GET |  |  |  |  |
| `/api/college/monthly-reports/sections` | GET PUT |  |  |  |  |
| `/api/college/offer-letters/[id]` | GET PATCH |  |  |  |  |
| `/api/college/offer-letters` | GET POST |  |  |  |  |
| `/api/college/official-documents/[id]/action` | POST |  |  |  |  |
| `/api/college/official-documents/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/official-documents/options` | GET |  |  |  |  |
| `/api/college/official-documents` | GET POST |  |  |  |  |
| `/api/college/sports/events/[id]` | PATCH |  |  |  |  |
| `/api/college/sports/events` | GET POST |  |  |  |  |
| `/api/college/student/me/documents/[docId]` | DELETE |  |  |  |  |
| `/api/college/student/me/documents` | GET POST |  |  |  |  |
| `/api/college/students/[id]/documents/[docId]` | DELETE |  |  |  |  |
| `/api/college/students/[id]/documents` | GET POST |  |  |  |  |
| `/api/management/event-requests` | GET PATCH |  |  |  |  |
| `/api/upload/event-doc` | POST |  |  |  |  |
| `/api/upload/event-photo` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `appointmentLetters` |  |  |  |
| `attendancePermissions` |  |  |  |
| `attendanceRecords` |  |  |  |
| `auditLogs` |  |  |  |
| `candidateApplications` |  |  |  |
| `candidates` |  |  |  |
| `colleges` |  |  |  |
| `departments` |  |  |  |
| `facultyMembers` |  |  |  |
| `hiringBatches` |  |  |  |
| `incidentReports` |  |  |  |
| `leaveRequests` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `midTimetables` |  |  |  |
| `monthlyReports` |  |  |  |
| `notifications` |  |  |  |
| `offerLetters` |  |  |  |
| `officialDocuments` |  |  |  |
| `paymentSettings` |  |  |  |
| `payments` |  |  |  |
| `permissionRequests` |  |  |  |
| `publications` |  |  |  |
| `sections` |  |  |  |
| `semesterResultBatches` |  |  |  |
| `settings` |  |  |  |
| `specialFaculty` |  |  |  |
| `sportsCoachAssignments` |  |  |  |
| `sportsEventParticipants` |  |  |  |
| `sportsEvents` |  |  |  |
| `sportsGames` |  |  |  |
| `studentAttendance` |  |  |  |
| `studentDocuments` |  |  |  |
| `studentFees` |  |  |  |
| `students` |  |  |  |
| `supportingStaff` |  |  |  |
| `systemUsers` |  |  |  |
| `users` |  |  |  |
| `vacancyRequests` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/offer-letters/offerLetters.route.test.ts` | 17 | 0 | 0 |
| `src/lib/eventRequests/closure.test.ts` | 4 | 0 | 0 |
| `src/lib/eventRequests/decisionRules.test.ts` | 23 | 0 | 0 |
| `src/lib/eventRequests/profileEntry.test.ts` | 6 | 0 | 0 |
| `src/lib/eventRequests/reRequest.test.ts` | 7 | 0 | 0 |
| `src/lib/eventRequests/report.test.ts` | 3 | 0 | 0 |
| `src/lib/eventRequests/travelBill.test.ts` | 6 | 0 | 0 |
| `src/lib/eventsDirectory/merge.test.ts` | 5 | 0 | 0 |
| `src/lib/eventsDirectory/overview.test.ts` | 5 | 0 | 0 |
| `src/lib/studentPermissions/eventLocation.integration.test.ts` | 0 | 0 | 5 |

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
