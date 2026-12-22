# FMS: Module Ownership

Date: 17/12/2026. Module numbers are the ones in [modules-users-permissions.md](modules-users-permissions.md).

Each of the 55 modules has exactly one owner. The owner takes the module to production grade: applies SOLID, finds and handles the edge cases, and adds the tests.

**How it was split:** by each person's commits to the module's files in git (all branches, merge commits left out), then balanced so everyone gets 6 to 9 modules.

- **Major**: among the module's top two contributors, or a large share of its work
- **Some**: has worked on it, but others did more
- **New**: little or no history; assigned to balance the load

## Summary

| Member | Modules | Main area |
|---|---|---|
| Rishi | 9 | Examinations, Fees, Payments |
| Gurunadha Rao | 7 | Curriculum, Student Attendance, Recruitment, Payroll |
| Pujya Nigama | 7 | Logins, Leave, R&D, Counselling |
| Siva Subbu | 7 | Timetable, Subject Allocation, Settings, Budget |
| Uday Sanjay | 7 | Campus Services, Staff Attendance |
| Prasad | 6 | Student Records, Faculty Records |
| Sree Nithya | 6 | Dashboards, Certificates, Circulars |
| Susmitha | 6 | Student Permissions, Gate Pass, WhatsApp |

## Assignments

### 1. Rishi (9)

| # | Module | Basis |
|---|---|---|
| 25 | Mid Exam Setup | Major |
| 26 | Mid Question Bank & Question Papers | Major |
| 27 | Mid Timetable | Major |
| 28 | Exam Rooms & Seating | Major |
| 29 | Invigilation | Major |
| 30 | Internal Marks, Mid Marks & CIE | Major |
| 31 | Semester Results & Analysis | Major |
| 42 | Student Fees | Major |
| 43 | Online Payments (CCAvenue) | Major |

### 2. Gurunadha Rao (7)

| # | Module | Basis |
|---|---|---|
| 5 | Audit Logs | Major |
| 8 | Curriculum & Subjects | Major |
| 9 | Subject Syllabus | Major |
| 10 | Academic Calendar & Semester Flow | Major |
| 19 | Student Attendance | Major |
| 37 | Recruitment & Hiring | Major |
| 38 | Payroll & Payslips | Major |

### 3. Pujya Nigama (7)

| # | Module | Basis |
|---|---|---|
| 2 | User Accounts & Logins | Major |
| 3 | Role Assignments (Seats) | Major |
| 14 | Counselling (Mentoring) | Major |
| 35 | Leave Management | Major |
| 36 | Work Adjustments & Class Swaps | Major |
| 40 | Meetings | Major |
| 45 | Research & Development | Major |

### 4. Siva Subbu (7)

| # | Module | Basis |
|---|---|---|
| 4 | Settings & Menu Visibility | Some |
| 11 | Subject Allocation (Teaching Assignments) | Major |
| 12 | Timetable | Major |
| 15 | Lab Batches & Class Representatives | Some |
| 41 | Budget, Indents & Purchase | Some |
| 50 | Library | Major |
| 54 | Training & Placement | Major |

### 5. Uday Sanjay (7)

| # | Module | Basis |
|---|---|---|
| 1 | Organization: Locations & Colleges | Some |
| 34 | Staff Attendance (Self Check-In) | Some |
| 47 | Incident Records | Major |
| 48 | Visitor Passes | New |
| 49 | Hostel | Major |
| 52 | Theatre (Movie Shows) | Major |
| 53 | Location Staff (Gates, Shifts) | New |

### 6. Prasad (6)

| # | Module | Basis |
|---|---|---|
| 7 | Courses, Departments & Sections | Major |
| 17 | Student Records | Major |
| 18 | Detained, Discontinued & Promotion | Major |
| 32 | Faculty Records & Profiles | Major |
| 33 | Supporting Staff | Major |
| 39 | Monthly Department Report | Major |

### 7. Sree Nithya (6)

| # | Module | Basis |
|---|---|---|
| 6 | Dashboards & Day Report | Some |
| 16 | Subject Feedback | New |
| 22 | Certificates | Some |
| 23 | Student Profile PDF | Some |
| 44 | Event Requests | Some |
| 46 | Circulars & Notifications | Some |

### 8. Susmitha (6)

| # | Module | Basis |
|---|---|---|
| 13 | Holidays | New |
| 20 | Student Permissions (On Duty) | Some |
| 21 | Day Scholar Gate Pass | Some |
| 24 | WhatsApp Messages to Parents | Major |
| 51 | Sports | Major |
| 55 | Personal Workspace | New |

## Production-Ready Checklist (for every module)

A module is done when every box is true.

### SOLID
- [ ] **Single responsibility**: route files only authenticate, validate and call a service. Business rules live in `src/lib/<module>/`. Pages only render.
- [ ] **Open / closed**: a new type, status or role is added through config or a new handler, not another branch in a long `if` / `switch`.
- [ ] **Liskov substitution**: implementations of one interface behave the same, including on failure (same contract tests; see `lib/gatePasses/storeContract.ts`).
- [ ] **Interface segregation**: components and services receive only what they use. No "god" props or option objects.
- [ ] **Dependency inversion**: rules are pure functions or depend on interfaces; Firestore, email and WhatsApp are adapters (`lib/gatePasses/` is the reference).

### Edge cases
- [ ] Empty, missing and legacy data (old records without the new fields)
- [ ] Invalid input, checked on the server
- [ ] Wrong role, wrong department, wrong college, wrong location
- [ ] Resigned / Retired faculty, detained students, Office-Only faculty
- [ ] College Admin and seat holders (one login, several roles)
- [ ] Double click, retry, and two people editing the same record (409, no lost writes)
- [ ] A multi-document write failing halfway (transaction or safe retry)
- [ ] Date boundaries in IST: midnight, month end, semester end, half days
- [ ] Large college: pagination, batch limits (500 writes), Firestore read cost
- [ ] External failure: SMTP, WhatsApp, CCAvenue, Storage

### Production
- [ ] Every API route has its own role and scope guard
- [ ] Errors are logged on the server and never leak internals
- [ ] Sensitive changes write an audit log entry
- [ ] Loading, empty and error states exist on every screen; works on mobile
- [ ] UI text follows the style guide in `CLAUDE.md`
- [ ] Unit tests for the rules, route tests for permissions and writes
- [ ] `npm run lint`, `npx tsc --noEmit`, `npm test` and `npm run build` pass

## Working Rules

1. One branch and one PR per module, for example `prod/mid-timetable`.
2. A change to another owner's module needs that owner's review.
3. Ask before touching the protected files listed in `CLAUDE.md` (`verifySession.ts`, `departments/scope.ts`, `firestore.rules`, `DataTable.tsx`, `navConfig.ts`, `academicStructure.ts`, `core.ts` role scopes).
4. Write tests for the current behavior before refactoring it. A SOLID refactor must not change what users see.
5. List the edge cases found in the PR description, including the ones deliberately left for later.
