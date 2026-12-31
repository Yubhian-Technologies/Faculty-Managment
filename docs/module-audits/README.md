# Module Audit Reports

One report per module. Screens, routes, collections, contribution and test results are filled in from the code on branch `feat/hod-other-leave` (at `877bc05d5`, with uncommitted work). The owner fills in the checks, the data check and the findings.

## Who Audits What

| Person | GitHub | Modules | Screens | API routes | Failing tests |
|---|---|---|---|---|---|
| Rishi | `rishikakarla` | 1, 4, 9, 10, 11, 12, 18, 19, 20, 22, 26, 30 | 311 | 376 | 5 |
| GurunadaRao | `GurunadaRao` | 2, 6, 8, 17, 27, 29, 31 | 153 | 137 | 0 |
| Pujya Nigama | `PujyaNigama26` | 3, 5, 28 | 101 | 56 | 0 |
| Sree Nithya | `sreenithyareddi` | 13, 23 | 37 | 52 | 0 |
| Prasad | `lakshmi-prasad-1` | 15, 16 | 207 | 128 | 2 |
| Siva Subbu | `sivasubbu687-sys` | 24 | 3 | 4 | 0 |
| Susmitha | `susmithareddy3112` | 32, 34, 35 | 8 | 17 | 0 |
| Uday Sanjay | `udaysanjay` | 7, 21, 25 | 125 | 117 | 0 |
| Dharani | `Dharani-Naripeddi` | 13, 14, 33 | 40 | 52 | 0 |
| Sivaathmika | `msivaathmika-netizen` | 13, 14 | 40 | 49 | 0 |

Modules 13 and 14 have more than one owner and are counted for each.

## Test Results

Full run on 29/12/2026: 6992 passed, 7 failed, 486 skipped. The 7 failures are in the reports of modules 1, 12 and 15.

- 109 test files cover shared code and appear in no module report.
- Skipped tests include the Firestore emulator tests, which have not passed: an earlier emulator run had 31 failures in 7 files, not yet diagnosed.

## Reports

| Done | # | Report | Owner | Screens | API routes | Tests passed / failed |
|---|---|---|---|---|---|---|
| [ ] | 1 | [Student Attendance](01-student-attendance.md) | Rishi (`rishikakarla`) | 35 | 27 | 78 / 1 |
| [ ] | 2 | [Timetable & Classes](02-timetable-classes.md) | GurunadaRao (`GurunadaRao`) | 45 | 33 | 457 / 0 |
| [ ] | 3 | [Substitution](03-substitution.md) | Pujya Nigama (`PujyaNigama26`) | 2 | 15 | 48 / 0 |
| [ ] | 4 | [Staff Attendance](04-staff-attendance.md) | Rishi (`rishikakarla`) | 30 | 38 | 617 / 0 |
| [ ] | 5 | [Leave & Permissions](05-leave-permissions.md) | Pujya Nigama (`PujyaNigama26`) | 91 | 35 | 274 / 0 |
| [ ] | 6 | [Student Permissions](06-student-permissions.md) | GurunadaRao (`GurunadaRao`) | 4 | 8 | 18 / 0 |
| [ ] | 7 | [Hostel](07-hostel.md) | Uday Sanjay (`udaysanjay`) | 40 | 51 | 44 / 0 |
| [ ] | 8 | [Library](08-library.md) | GurunadaRao (`GurunadaRao`) | 11 | 8 | 3 / 0 |
| [ ] | 9 | [Visitor Passes](09-visitor-passes.md) | Rishi (`rishikakarla`) | 6 | 11 | 27 / 0 |
| [ ] | 10 | [Messaging](10-messaging.md) | Rishi (`rishikakarla`) | 3 | 29 | 89 / 0 |
| [ ] | 11 | [Fees & Payments](11-fees-payments.md) | Rishi (`rishikakarla`) | 19 | 34 | 84 / 0 |
| [ ] | 12 | [Dashboards](12-dashboards.md) | Rishi (`rishikakarla`) | 39 | 10 | 80 / 4 |
| [ ] | 13 | [Meetings](13-meetings.md) | Sivaathmika (`msivaathmika-netizen`), Dharani (`Dharani-Naripeddi`), Sree Nithya (`sreenithyareddi`) | 10 | 17 | 78 / 0 |
| [ ] | 14 | [Events, Reports & Circulars](14-events-reports-circulars.md) | Sivaathmika (`msivaathmika-netizen`), Dharani (`Dharani-Naripeddi`) | 30 | 32 | 76 / 0 |
| [ ] | 15 | [Student Records](15-student-records.md) | Prasad (`lakshmi-prasad-1`) | 39 | 63 | 1048 / 2 |
| [ ] | 16 | [Faculty & Staff Records](16-faculty-staff-records.md) | Prasad (`lakshmi-prasad-1`) | 168 | 65 | 807 / 0 |
| [ ] | 17 | [Academics Setup](17-academics-setup.md) | GurunadaRao (`GurunadaRao`) | 46 | 66 | 752 / 0 |
| [ ] | 18 | [Exams & Marks](18-exams-marks.md) | Rishi (`rishikakarla`) | 49 | 90 | 300 / 0 |
| [ ] | 19 | [Counselling & Feedback](19-counselling-feedback.md) | Rishi (`rishikakarla`) | 22 | 36 | 133 / 0 |
| [ ] | 20 | [Payroll](20-payroll.md) | Rishi (`rishikakarla`) | 11 | 27 | 415 / 0 |
| [ ] | 21 | [Budget & Purchases](21-budget-purchases.md) | Uday Sanjay (`udaysanjay`) | 77 | 47 | 28 / 0 |
| [ ] | 22 | [Recruitment](22-recruitment.md) | Rishi (`rishikakarla`) | 64 | 26 | 48 / 0 |
| [ ] | 23 | [R&D](23-r-d.md) | Sree Nithya (`sreenithyareddi`) | 27 | 35 | 145 / 0 |
| [ ] | 24 | [Placements & Scholarship](24-placements-scholarship.md) | Siva Subbu (`sivasubbu687-sys`) | 3 | 4 | 17 / 0 |
| [ ] | 25 | [Campus Life](25-campus-life.md) | Uday Sanjay (`udaysanjay`) | 8 | 19 | 78 / 0 |
| [ ] | 26 | [Login, Roles & Settings](26-login-roles-settings.md) | Rishi (`rishikakarla`) | 33 | 47 | 194 / 0 |
| [ ] | 27 | [Group & Location Administration](27-group-location-administration.md) | GurunadaRao (`GurunadaRao`) | 13 | 7 | 3 / 0 |
| [ ] | 28 | [Public Pages](28-public-pages.md) | Pujya Nigama (`PujyaNigama26`) | 8 | 6 | 12 / 0 |
| [ ] | 29 | [Student Self-Service](29-student-self-service.md) | GurunadaRao (`GurunadaRao`) | 5 | 7 | 51 / 0 |
| [ ] | 30 | [CRT Classes](30-crt-classes.md) | Rishi (`rishikakarla`) | 0 | 1 | 33 / 0 |
| [ ] | 31 | [Shifts & Location Rosters](31-shifts-location-rosters.md) | GurunadaRao (`GurunadaRao`) | 29 | 8 | 0 / 0 |
| [ ] | 32 | [Sports](32-sports.md) | Susmitha (`susmithareddy3112`) | 4 | 11 | 9 / 0 |
| [ ] | 33 | [Bug Reports](33-bug-reports.md) | Dharani (`Dharani-Naripeddi`) | 0 | 3 | 6 / 0 |
| [ ] | 34 | [Gate Pass](34-gate-pass.md) | Susmitha (`susmithareddy3112`) | 4 | 2 | 87 / 0 |
| [ ] | 35 | [Honors & Minors](35-honors-minors.md) | Susmitha (`susmithareddy3112`) | 0 | 4 | 17 / 0 |

## How to Audit a Module

1. Pull the latest code and run `npm install`.
2. Open your report. Go through the screens with a test college login for each role.
3. Read each API route for its role guard, input check and college / department scope.
4. Check the records in the listed collections for missing or wrong links.
5. Record every problem under Findings, one row each, then fix or raise it.
6. Tick the module in the table above when its Result is filled in.

**This repository is public.** Do not write student or staff names, phone numbers, IDs or screenshots with personal data into a report. Give record counts.
