# Module 28: Public Pages - Audit Report

**Owner:** Pujya Nigama (`PujyaNigama26`)  
**Backup:** Sree Nithya (`sreenithyareddi`)  
**Includes:** Careers, candidate form, offer acceptance, certificate verification, public feedback

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 8 |
| API routes | 6 |
| Firestore collections used | 20 |
| Test files | 2 |
| Tests passed / failed / skipped | 12 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `PujyaNigama26` | 30% | 24 |
| `GurunadaRao` | 23% | 18 |
| `sreenithyareddi` | 16% | 18 |
| `rishikakarla` | 14% | 19 |
| `lakshmi-prasad-1` | 13% | 20 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/candidate-form/[collegeId]/[candidateId]`](../../src/app/candidate-form/%5BcollegeId%5D/%5BcandidateId%5D/page.tsx) |  |  |  |  |
| [`/careers/[collegeId]`](../../src/app/careers/%5BcollegeId%5D/page.tsx) |  |  |  |  |
| [`/faculty-public/[param]`](../../src/app/faculty-public/%5Bparam%5D/page.tsx) |  |  |  |  |
| [`/faculty-public/demo`](../../src/app/faculty-public/demo/page.tsx) |  |  |  |  |
| [`/location-interview/[id]`](../../src/app/location-interview/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/offer-acceptance/[collegeId]/[offerId]`](../../src/app/offer-acceptance/%5BcollegeId%5D/%5BofferId%5D/page.tsx) |  |  |  |  |
| [`/verify-certificate/[code]`](../../src/app/verify-certificate/%5Bcode%5D/page.tsx) |  |  |  |  |
| [`/verify-profile/[code]`](../../src/app/verify-profile/%5Bcode%5D/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/public/candidate-form/[collegeId]/[candidateId]` | GET PATCH |  |  |  |  |
| `/api/public/careers/[collegeId]` | GET POST |  |  |  |  |
| `/api/public/certificate-verify/[code]` | GET |  |  |  |  |
| `/api/public/faculty-public` | GET |  |  |  |  |
| `/api/public/offer-acceptance/[collegeId]/[offerId]` | GET POST |  |  |  |  |
| `/api/public/student-profile-verify/[code]` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `auditLogs` |  |  |  |
| `candidateApplications` |  |  |  |
| `candidates` |  |  |  |
| `certificateCounters` |  |  |  |
| `certificateRequests` |  |  |  |
| `certificateSettings` |  |  |  |
| `certificateTemplates` |  |  |  |
| `certificateTypes` |  |  |  |
| `certificateVerifications` |  |  |  |
| `colleges` |  |  |  |
| `facultyMembers` |  |  |  |
| `files` |  |  |  |
| `hiringBatches` |  |  |  |
| `issuedCertificates` |  |  |  |
| `notifications` |  |  |  |
| `offerLetters` |  |  |  |
| `settings` |  |  |  |
| `studentProfileVerifications` |  |  |  |
| `users` |  |  |  |
| `vacancyRequests` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/public/careers/[collegeId]/route.test.ts` | 5 | 0 | 0 |
| `src/app/api/public/certificate-verify/verifyRoute.test.ts` | 7 | 0 | 0 |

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
