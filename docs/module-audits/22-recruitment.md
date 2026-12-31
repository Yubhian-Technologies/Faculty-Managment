# Module 22: Recruitment - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Vacancies, candidates, pipeline, interviews, offer letters

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 64 |
| API routes | 26 |
| Firestore collections used | 23 |
| Test files | 7 |
| Tests passed / failed / skipped | 48 / 0 / 8 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 48% | 76 |
| `GurunadaRao` | 34% | 43 |
| `PujyaNigama26` | 9% | 18 |
| `lakshmi-prasad-1` | 5% | 14 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/accounts/hiring`](../../src/app/%28dashboard%29/accounts/hiring/page.tsx) |  |  |  |  |
| [`/accounts/pipeline`](../../src/app/%28dashboard%29/accounts/pipeline/page.tsx) |  |  |  |  |
| [`/admin-office/vacancies/new`](../../src/app/%28dashboard%29/admin-office/vacancies/new/page.tsx) |  |  |  |  |
| [`/admin-office/vacancies`](../../src/app/%28dashboard%29/admin-office/vacancies/page.tsx) |  |  |  |  |
| [`/administration/interviews/[id]`](../../src/app/%28dashboard%29/administration/interviews/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/administration/interviews/[id]/reject`](../../src/app/%28dashboard%29/administration/interviews/%5Bid%5D/reject/page.tsx) |  |  |  |  |
| [`/administration/interviews`](../../src/app/%28dashboard%29/administration/interviews/page.tsx) |  |  |  |  |
| [`/administration/offers/[id]/reject`](../../src/app/%28dashboard%29/administration/offers/%5Bid%5D/reject/page.tsx) |  |  |  |  |
| [`/administration/offers`](../../src/app/%28dashboard%29/administration/offers/page.tsx) |  |  |  |  |
| [`/administration/vacancies/[id]/reject`](../../src/app/%28dashboard%29/administration/vacancies/%5Bid%5D/reject/page.tsx) |  |  |  |  |
| [`/administration/vacancies`](../../src/app/%28dashboard%29/administration/vacancies/page.tsx) |  |  |  |  |
| [`/candidate-profile/[id]`](../../src/app/%28dashboard%29/candidate-profile/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/college-accounts/candidates`](../../src/app/%28dashboard%29/college-accounts/candidates/page.tsx) |  |  |  |  |
| [`/college-accounts/hiring`](../../src/app/%28dashboard%29/college-accounts/hiring/page.tsx) |  |  |  |  |
| [`/college-office/candidates`](../../src/app/%28dashboard%29/college-office/candidates/page.tsx) |  |  |  |  |
| [`/college-office/offers/new`](../../src/app/%28dashboard%29/college-office/offers/new/page.tsx) |  |  |  |  |
| [`/college-office/offers`](../../src/app/%28dashboard%29/college-office/offers/page.tsx) |  |  |  |  |
| [`/college-office/pipeline`](../../src/app/%28dashboard%29/college-office/pipeline/page.tsx) |  |  |  |  |
| [`/coordinator/[batchId]`](../../src/app/%28dashboard%29/coordinator/%5BbatchId%5D/page.tsx) |  |  |  |  |
| [`/evaluation/[batchId]/[candidateId]`](../../src/app/%28dashboard%29/evaluation/%5BbatchId%5D/%5BcandidateId%5D/page.tsx) |  |  |  |  |
| [`/hod/candidates/[id]`](../../src/app/%28dashboard%29/hod/candidates/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hod/candidates/new`](../../src/app/%28dashboard%29/hod/candidates/new/page.tsx) |  |  |  |  |
| [`/hod/candidates`](../../src/app/%28dashboard%29/hod/candidates/page.tsx) |  |  |  |  |
| [`/hod/pipeline`](../../src/app/%28dashboard%29/hod/pipeline/page.tsx) |  |  |  |  |
| [`/hod/shortlist/[vacancyId]`](../../src/app/%28dashboard%29/hod/shortlist/%5BvacancyId%5D/page.tsx) |  |  |  |  |
| [`/hod/vacancy/new`](../../src/app/%28dashboard%29/hod/vacancy/new/page.tsx) |  |  |  |  |
| [`/hod/vacancy`](../../src/app/%28dashboard%29/hod/vacancy/page.tsx) |  |  |  |  |
| [`/hr-admin/candidates/new`](../../src/app/%28dashboard%29/hr-admin/candidates/new/page.tsx) |  |  |  |  |
| [`/hr-admin/candidates`](../../src/app/%28dashboard%29/hr-admin/candidates/page.tsx) |  |  |  |  |
| [`/hr-admin/interviews/[id]`](../../src/app/%28dashboard%29/hr-admin/interviews/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hr-admin/interviews/new`](../../src/app/%28dashboard%29/hr-admin/interviews/new/page.tsx) |  |  |  |  |
| [`/hr-admin/interviews`](../../src/app/%28dashboard%29/hr-admin/interviews/page.tsx) |  |  |  |  |
| [`/hr-admin/offers/new`](../../src/app/%28dashboard%29/hr-admin/offers/new/page.tsx) |  |  |  |  |
| [`/hr-admin/offers`](../../src/app/%28dashboard%29/hr-admin/offers/page.tsx) |  |  |  |  |
| [`/hr-admin/vacancies/[id]/reject`](../../src/app/%28dashboard%29/hr-admin/vacancies/%5Bid%5D/reject/page.tsx) |  |  |  |  |
| [`/hr-admin/vacancies/new`](../../src/app/%28dashboard%29/hr-admin/vacancies/new/page.tsx) |  |  |  |  |
| [`/hr-admin/vacancies`](../../src/app/%28dashboard%29/hr-admin/vacancies/page.tsx) |  |  |  |  |
| [`/hr/applications`](../../src/app/%28dashboard%29/hr/applications/page.tsx) |  |  |  |  |
| [`/hr/candidates/[id]`](../../src/app/%28dashboard%29/hr/candidates/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hr/candidates/new`](../../src/app/%28dashboard%29/hr/candidates/new/page.tsx) |  |  |  |  |
| [`/hr/candidates`](../../src/app/%28dashboard%29/hr/candidates/page.tsx) |  |  |  |  |
| [`/hr/interviews/new`](../../src/app/%28dashboard%29/hr/interviews/new/page.tsx) |  |  |  |  |
| [`/hr/interviews`](../../src/app/%28dashboard%29/hr/interviews/page.tsx) |  |  |  |  |
| [`/hr/offers/new`](../../src/app/%28dashboard%29/hr/offers/new/page.tsx) |  |  |  |  |
| [`/hr/offers`](../../src/app/%28dashboard%29/hr/offers/page.tsx) |  |  |  |  |
| [`/hr/vacancies`](../../src/app/%28dashboard%29/hr/vacancies/page.tsx) |  |  |  |  |
| [`/location-dept-head/candidates/new`](../../src/app/%28dashboard%29/location-dept-head/candidates/new/page.tsx) |  |  |  |  |
| [`/location-dept-head/candidates`](../../src/app/%28dashboard%29/location-dept-head/candidates/page.tsx) |  |  |  |  |
| [`/location-dept-head/interviews/[id]`](../../src/app/%28dashboard%29/location-dept-head/interviews/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/location-dept-head/interviews`](../../src/app/%28dashboard%29/location-dept-head/interviews/page.tsx) |  |  |  |  |
| [`/location-dept-head/vacancies/new`](../../src/app/%28dashboard%29/location-dept-head/vacancies/new/page.tsx) |  |  |  |  |
| [`/location-dept-head/vacancies`](../../src/app/%28dashboard%29/location-dept-head/vacancies/page.tsx) |  |  |  |  |
| [`/panel/interviews/[id]`](../../src/app/%28dashboard%29/panel/interviews/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/panel/interviews`](../../src/app/%28dashboard%29/panel/interviews/page.tsx) |  |  |  |  |
| [`/principal/decisions/[id]`](../../src/app/%28dashboard%29/principal/decisions/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/principal/interviews/[id]`](../../src/app/%28dashboard%29/principal/interviews/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/principal/interviews`](../../src/app/%28dashboard%29/principal/interviews/page.tsx) |  |  |  |  |
| [`/principal/vacancies/[id]/approve`](../../src/app/%28dashboard%29/principal/vacancies/%5Bid%5D/approve/page.tsx) |  |  |  |  |
| [`/principal/vacancies/[id]/reject`](../../src/app/%28dashboard%29/principal/vacancies/%5Bid%5D/reject/page.tsx) |  |  |  |  |
| [`/principal/vacancies/department/[department]`](../../src/app/%28dashboard%29/principal/vacancies/department/%5Bdepartment%5D/page.tsx) |  |  |  |  |
| [`/principal/vacancies/general-admin`](../../src/app/%28dashboard%29/principal/vacancies/general-admin/page.tsx) |  |  |  |  |
| [`/principal/vacancies`](../../src/app/%28dashboard%29/principal/vacancies/page.tsx) |  |  |  |  |
| [`/super-admin/vacancies/[id]/reject`](../../src/app/%28dashboard%29/super-admin/vacancies/%5Bid%5D/reject/page.tsx) |  |  |  |  |
| [`/super-admin/vacancies`](../../src/app/%28dashboard%29/super-admin/vacancies/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/admin/general-admin-vacancies/[id]` | PATCH |  |  |  |  |
| `/api/admin/general-admin-vacancies` | GET POST |  |  |  |  |
| `/api/college/candidate-applications/[id]` | PATCH |  |  |  |  |
| `/api/college/candidate-applications` | GET POST |  |  |  |  |
| `/api/college/candidates/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/candidates/import` | POST |  |  |  |  |
| `/api/college/candidates` | GET POST |  |  |  |  |
| `/api/college/hiring-batches/[id]/invitations` | POST |  |  |  |  |
| `/api/college/hiring-batches/[id]` | GET PATCH |  |  |  |  |
| `/api/college/hiring-batches` | GET POST |  |  |  |  |
| `/api/college/hiring-terms/[id]` | PATCH |  |  |  |  |
| `/api/college/hiring-terms` | GET POST |  |  |  |  |
| `/api/college/hr/overview` | GET |  |  |  |  |
| `/api/college/hr/panel-options` | GET |  |  |  |  |
| `/api/college/vacancy-requests/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/vacancy-requests` | GET POST |  |  |  |  |
| `/api/location/candidates/[id]` | GET PATCH |  |  |  |  |
| `/api/location/candidates` | GET POST |  |  |  |  |
| `/api/location/interviews/[id]` | GET PATCH |  |  |  |  |
| `/api/location/interviews` | GET POST |  |  |  |  |
| `/api/location/offers/[id]` | GET PATCH |  |  |  |  |
| `/api/location/offers` | GET POST |  |  |  |  |
| `/api/location/vacancy-requests/[id]` | PATCH |  |  |  |  |
| `/api/location/vacancy-requests` | GET POST |  |  |  |  |
| `/api/upload/joining-letter` | POST |  |  |  |  |
| `/api/upload/resume` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `auditLogs` |  |  |  |
| `candidateApplications` |  |  |  |
| `candidates` |  |  |  |
| `colleges` |  |  |  |
| `departments` |  |  |  |
| `facultyMembers` |  |  |  |
| `feedback` |  |  |  |
| `generalAdminVacancies` |  |  |  |
| `hiringBatches` |  |  |  |
| `hiringTermsTemplates` |  |  |  |
| `locationCandidates` |  |  |  |
| `locationInterviews` |  |  |  |
| `locationNotifications` |  |  |  |
| `locationOffers` |  |  |  |
| `locationUsers` |  |  |  |
| `locationVacancyRequests` |  |  |  |
| `locations` |  |  |  |
| `notifications` |  |  |  |
| `offerLetters` |  |  |  |
| `systemNotifications` |  |  |  |
| `systemUsers` |  |  |  |
| `users` |  |  |  |
| `vacancyRequests` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/vacancyDepartment.emulator.test.ts` | 0 | 0 | 8 |
| `src/lib/faculty/downloadFacultyResume.test.ts` | 5 | 0 | 0 |
| `src/lib/firestore/offerLetterDecision.test.ts` | 2 | 0 | 0 |
| `src/lib/hiring/candidateImport.test.ts` | 4 | 0 | 0 |
| `src/lib/hiring/offerRules.test.ts` | 19 | 0 | 0 |
| `src/lib/hiring/postStatus.test.ts` | 4 | 0 | 0 |
| `src/lib/students/paginatedList.candidateCache.test.ts` | 14 | 0 | 0 |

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
