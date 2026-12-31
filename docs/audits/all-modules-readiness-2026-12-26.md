# All Modules: Production Readiness (26/12/2026)

Percentages are judgement from reading code and running tests, not measured scores. Nothing was reproduced against a running app or live data.

## How deep each module went

- **Audited:** a dedicated pass on 26/12/2026, with its own report or close reading of the main paths.
- **Sampled:** the riskiest write or access paths were read; the rest was screened.
- **Screened:** only the automated screen of all 908 API route files (guards, ownership checks, transactions, audit logging) and the unit tests. Treat these percentages as low confidence.

## Readiness

| Module | Readiness | Depth | Main thing holding it back |
|---|---|---|---|
| Timetable and class swaps | 90% | Audited | `docs/audits/daily-operations-readiness-2026-12-26.md` |
| Gate passes | 90% | Audited | Same report |
| Payroll | 90% | Sampled | Nothing seen; month release is transactional and resumable |
| Student fees and online payments | 85% | Sampled | Online settlement is sound; counter payment, concession and refund routes not read |
| Student attendance | 85% | Audited | Daily operations report |
| Student permissions | 85% | Audited | Daily operations report |
| Visitor passes | 85% | Screened | None seen |
| Certificates | 85% | Screened | None seen |
| Functional Units | 85% | Screened | None seen |
| Faculty and staff attendance | 80% | Audited | Daily operations report |
| Student records and promotion | 80% | Audited | `docs/audits/student-records-readiness-2026-12-26.md` |
| Hostel | 80% | Screened | Deletes without audit entries |
| Holidays and academic calendar | 80% | Screened | Deletes without audit entries |
| Curriculum, subjects and syllabus | 80% | Screened | Deletes without audit entries |
| Counselling and subject feedback | 80% | Screened | None seen |
| Reports, meetings and events | 80% | Screened | None seen |
| People and organisation | 80% | Screened | Several deletes without audit entries |
| Dashboards and Super Admin settings | 80% | Screened | None seen |
| Exams, marks and results | 75% | Screened | Few transactions for its size; concurrency not checked |
| Research and IQAC | 75% | Screened | No transactions; concurrency not checked |
| Library, sports, theatre, placements | 75% | Screened | Little audit logging in library and sports |
| Notifications, circulars, banners, WhatsApp | 75% | Screened | Little audit logging |
| Leave, substitutes and short permissions | 70% | Audited | Daily operations report |
| Budgets and purchases | 65% | Sampled | F2, F3 |
| Faculty and staff records | 65% | Sampled | F1 |
| Scheduled jobs and monitoring | 65% | Audited | Daily operations report |
| Recruitment | 60% | Sampled | F4, F5, F6 |

## New findings

Paths are under `src/app/api/`.

| # | Severity | Finding | Location | Fix |
|---|---|---|---|---|
| F1 | Critical | A faculty or staff login gets the whole record of every colleague in their department, with no field removed. The record type includes Aadhaar, PAN and bank account. | `college/faculty/route.ts` GET (`PANEL_MEMBER` / `COLLEGE_STAFF` branch) | Return only name, designation and ID fields to these roles |
| F2 | High | A finance budget request can be re-decided after approval: there is no check of its current status. | `college/finance-budget-requests/[id]/route.ts` PATCH | Allow only from `PENDING`, inside a transaction (as expense requests already do) |
| F3 | High | A finance payment can be set to Processed or Verified from any state, including back from Verified, by one person. | `college/finance-payments/[id]/route.ts` PATCH | Enforce Pending, Processed, Verified in a transaction; consider a second person for Verified |
| F4 | High | Any faculty or accounts login can read any job candidate's full record. | `college/candidates/[id]/route.ts` GET | Limit to HR, College Office, HOD, Principal / VP and assigned panel members |
| F5 | Medium | The candidate bio data form and offer acceptance need no sign-in or token, only the record IDs, and the links do not expire. Bio data and certificate links are saved without checks. | `public/candidate-form`, `public/offer-acceptance` | Add a signed, expiring token; validate the fields |
| F6 | Medium | Demo class feedback can be submitted repeatedly (limit 60 an hour per address). | `public/student-feedback/route.ts` | Limit one per device or per student |
| F7 | Medium | About 70 routes with a delete do not mention an audit log. Some may log inside a library, so confirm each. | Across modules | Audit every delete |

The student records report adds two critical items: any faculty login can read any student's full record, and single student delete writes no audit entry.

## Test baseline

6,867 passed, 7 failed, 477 skipped (mostly emulator tests; no emulator was started), 10 expected failures.

- 6 failures: UI style rules in `src/lib/uiRules.test.ts`.
- 1 failure: `facultySlotsWriters.inventory.test.ts` lists two unclassified files.

## Not covered

- Screens and browser behaviour.
- Load, backup and restore.
- Emulator and Playwright tests.
- Screened modules were not read route by route.
