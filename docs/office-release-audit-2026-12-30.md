# College Office release audit, 30/12/2026

## Verdict

**Readiness: about 75%. Do not release as it stands.** Release once the "Fix before release" list is done and checked; readiness would then be about **85%**.

The percentage is a judgement, not a measurement: the equal-weight mean of four auditors' estimates (students and fees 80, staff and hiring 70, attendance / leave / payroll 70, security / data / operations 78).

## What was audited, and how

- **Code:** a clean copy of `origin/main`. Work that is not merged or committed was **not** audited.
- **Method:** module inventory, four parallel read-only auditors on one scoring rubric, then a separate pass that tried to disprove the top 12 findings (11 confirmed, 1 partly, 0 disproved), then this merge.
- **Automated checks on `origin/main`:** type check passed; lint 0 errors (443 warnings); unit tests 8,838 passed, 10 expected failures, 526 skipped (mainly the database-emulator tests).
- **Not done:** no screen was opened in a browser (Chrome could not reach the local server), so layout and overflow are judged from code only. No build, no end-to-end tests, no load test. Live Firebase and Vercel settings were not checked. Only a sample of the roughly 110 write APIs the College Office can reach was opened.

## Release scope: decide first

- `origin/main` does **not** contain Office Units shifts, unit heads or library access (branch `feat/office-units`).
- Today's College Office screen fixes and the Unit Head attendance tools are **not committed**. Some findings below about failed loads showing as empty lists are already fixed in that local work.

## Fix before release (verified)

| # | Severity | Problem | Fix | Size |
|---|---|---|---|---|
| 1 | High | **Leave register** subtracts every past year's leave from this year's balance. Visible from 01/01/2027. Payroll is not affected. `lib/leave/monthlySummary.ts` | Start the window on 1 January of the reported year | S |
| 2 | High | **Year promotion** into a section that still has students merges two batches, with no confirmation and no undo. `api/college/students/promote` | Refuse or require confirmation when the target is occupied; always confirm | S |
| 3 | High | **Graduate** can include another course's students with the same department, section name and year, and disables their logins. `StudentPromotionsPanel.tsx`, `promote/route.ts` | Load the roster by section ID; check the course on the server | S |
| 4 | High | **Monthly leave history import** has no duplicate check: a second upload charges balances and Loss of Pay twice. `api/college/leave-history-report/import` | Skip rows already imported (the helper exists) | S |
| 5 | High | **Any faculty login can read every candidate**, including phone and salary. `api/college/candidates`, `candidate-applications` | Limit to assigned panel candidates; strip salary and contact fields | S/M |
| 6 | High | **Faculty Credentials** page cannot submit: it never sends Employee Category. `college-office/settings/faculty-credentials` | Add the field; show the server's message | S |
| 7 | High | **Appointment letter** can be issued although document verification was never saved; ticks are lost on tab switch. `documents/candidate/[applicationId]`, `lib/hiring/offerRules.ts` | Require verification on the server; save before upload | S |
| 8 | High | **Attendance import** matches a field that normal staff creation never writes, so valid Employee IDs are rejected. `api/college/attendance/import` | Use the existing staff lookup | S |
| 9 | Medium | **Resigned or retired supporting staff** can still sign in (High if they hold a unit-head seat). `api/college/supporting-staff/[id]` | Disable the login on exit | S |
| 10 | Medium | **Sync with Final List** discontinues students, then can stop before adding or renumbering. `FinalListSync.tsx` | Dry-run the renumber first | S/M |
| 11 | Medium | College Office gets **403** opening most supporting staff's monthly attendance. `api/college/attendance` | Allow College Office for College Staff | S |
| 12 | Medium | **Broken menu items:** Internal Marks opens on an error; two Faculty Attendance tabs always fail; Lab Occupations redirects away | Hide or allow; add `/principal/labs` to the view pages | S |

Until items 2, 3 and 10 are fixed, do not use year promotion, graduation or Sync with Final List.

## Release-day checklist (not verifiable from code)

1. Run "Deploy Firebase Rules and Indexes" from `main` with **rules, indexes and storage** (the default leaves storage out); wait for indexes to build.
2. Deploy `functions/` with `CRON_SECRET` and `APP_URL`.
3. Check production has `SESSION_SECRET`, `PAYMENT_CONFIG_SECRET`, SMTP and push keys.
4. Confirm point-in-time recovery is on, and take a manual database export before release.
5. Require the CI checks on `main` (the Vercel build skips type checking).
6. Watch Vercel logs on day one: there is no error monitoring.
7. Add `app/global-error.tsx` and a dashboard `error.tsx` (none exists).

## Scores by module (0-10, from code)

UI = layout, filters and navigation. I/E = import and export. "-" = not applicable or not assessed.

| Module | UI | I/E | Logic | Edge cases | Errors | Access control | Database / cost | Design |
|---|---|---|---|---|---|---|---|---|
| Students list, add, edit | 8 | - | 8 | 8 | 8 | 9 | 7 | 5 |
| Student imports | 7 | 8 | 7 | 7 | 7 | 9 | 7 | 5 |
| Student exports | 8 | 8 | 8 | 8 | 7 | 9 | 6 | 7 |
| Student documents | 7 | - | 8 | 7 | 7 | 9 | 9 | 8 |
| Detained, discontinued, deletion | 8 | - | 8 | 7 | 8 | 9 | 7 | 8 |
| Graduates, promotion | 6 | 7 | 5 | 4 | 7 | 9 | 7 | 6 |
| Fees, concessions | 7 | - | 8 | 6 | 8 | 9 | 5 | 6 |
| Certificate requests | 6 | - | 7 | 6 | 7 | 8 | 6 | 7 |
| Faculty | 6 | 5 | 8 | 7 | 6 | 8 | 6 | 6 |
| Pay and promotions | 6 | - | 6 | 4 | 4 | 8 | 6 | 5 |
| Supporting staff | 7 | 6 | 5 | 6 | 6 | 8 | 6 | 6 |
| Hiring pipeline, documents | 6 | - | 4 | 4 | 5 | 6 | 4 | 5 |
| Candidates | 6 | - | 6 | 5 | 5 | 3 | 4 | 6 |
| Offers, appointments | 3 | - | 8 | 7 | 7 | 6 | 5 | 8 |
| Faculty credentials | 4 | - | 1 | 4 | 2 | 8 | 6 | 5 |
| Faculty monthly attendance | 8 | 7 | 6 | 5 | 8 | 9 | 5 | 7 |
| Staff attendance | 5 | - | 7 | 6 | 8 | 7 | 5 | 7 |
| Attendance import | 7 | 3 | 4 | 5 | 7 | 8 | 6 | 7 |
| Leave history | 7 | 4 | 4 | 4 | 6 | 8 | 5 | 6 |
| Leave requests and balances | - | - | 8 | 5 | 8 | 8 | 6 | 7 |
| Holidays, timings | 7 | 6 | 7 | 6 | 8 | 9 | 8 | 7 |
| Payroll, payslips | 7 | - | 8 | 7 | 8 | 9 | 6 | 8 |
| Dashboard, budget, banners, incidents | 8 | - | 8 | 7 | 8 | 8 | 7 | 8 |
| Navigation and menu | 5 | - | - | - | - | 8 | - | 7 |

Staff Certificates is a placeholder page and should be hidden before release.

## Other findings (after release)

### Core logic and edge cases
- A part payment leaves the counter form filled; a second click records a second receipt. (S)
- Two concession requests, No Dues batches, official email requests or faculty account requests can be created at once (checks are not transactional). (S/M)
- Year promotion can keep last year's semester number. (S)
- A failed login disable for a discontinued student cannot be retried. (S)
- Monthly leave upload: carried Earned Leave ignored when the year's balance is not set up (false Loss of Pay); pending app requests ignored (double charge); not atomic per person. (S/M)
- Regularization "map to leave" refuses when the balance is not set up yet (early January). (S)
- Leave crossing 31 December is charged wholly to the first year. (M)
- Next year's carry-forward can be fixed early and not recalculated (intended per code comments; confirm). (M)
- Resigned staff are skipped by monthly upload and Summary, so final-month Loss of Pay is missed. (M)
- Provisioned faculty can receive a duplicate Employee ID. (M)
- Renumber is not atomic. (M)

### Error handling and validation
- Many lists treat a failed request as "no data". (M)
- Salary fields accept non-numbers. (S)
- Attendance import accepts only YYYY-MM-DD dates. (S)
- Supporting staff import requires an Employee ID column although the field is optional, and disagrees with Add on Designation. (S)
- Incident report refuses today's date between 00:00 and 05:30 IST. (S)

### Security
- An HOD account with no department can manage any faculty login (whether such an account exists was not checked). (S)
- Firestore rules let staff read more than the screens show (budgets, hiring; HODs can read salary advances). (S)
- Leave proof and joining letter uploads trust the browser's file type. (S)
- Rate limits are per server instance. (S)

No cross-college access or College Office role escalation was found in the routes read.

### Database, optimisation and design
- No missing index was seen in the queries read; whether they are deployed was not checked.
- Reads grow without limit: fee screens read a year of accounts per search; attendance views read a person's whole history; hiring screens re-read whole collections on every tab return. Acceptable for a two-college pilot; fix in January.
- Payroll writes the run before the lines; a failed batch leaves totals that disagree. (M)
- Three student route files are 930 to 980 lines, with rules repeated between add and import (single-responsibility and duplication problems). (L)

### UI and navigation
- The phone bottom bar has 11 items and labels are cut off. (S)
- No menu entry for Official Emails or Offer Letters. (S)
- About 55 menu entries with near-duplicates. (M)
- Audit Logs shows only the latest 100 entries, filtered in the browser. (M)
- The issuance queue has no search or paging. (M)
