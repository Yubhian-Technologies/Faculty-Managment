# Recruitment module: production readiness (26/12/2026)

**Status: NOT READY. Readiness: about 55%.** The earlier 60% in `all-modules-readiness-2026-12-26.md` came from sampling; this review replaces it.

Basis: reading the code on branch `feat/budget-incharge-and-wip`. No finding was reproduced against a running app, and no source file was changed. Line numbers refer to that branch.

**Not reviewed:** the location-level hiring routes (`api/location/{candidates,interviews,offers,vacancy-requests}`), `admin/general-admin-vacancies`, `college/hr/overview`, `college/hr/panel-options`, `faculty-requirement`, `lib/hiring/candidateImport.ts`, and the screens (only the upload code of the two public forms). The percentage covers the college-level flow only.

## 1. Module architecture and execution flow

**Purpose:** fill a teaching or staff post, from the HOD's request to the new employee's login.

| Step | Who | Route | Writes |
|---|---|---|---|
| 1. Vacancy request and approval | HOD, then Principal | `college/vacancy-requests` | `vacancyRequests` |
| 2. Candidates and applications | Careers page (public), HOD, HR, import | `public/careers`, `college/candidates`, `candidate-applications` | `candidates`, `candidateApplications` |
| 3. Interview batch and plan approval | HOD or HR, then Principal | `college/hiring-batches` | `hiringBatches` |
| 4. Invitations and bio data | HOD/Office, candidate (public) | `hiring-batches/[id]/invitations`, `public/candidate-form` | email, `candidates.bioData` |
| 5. Demo and panel scoring | Students (public), panel | `public/student-feedback`, `college/panel-feedback` | `panelFeedback` |
| 6. Decision | Principal | `candidate-applications/[id]` | application, vacancy count |
| 7. Offer and acceptance | Office/HR/Accounts, candidate (public) | `offer-letters`, `public/offer-acceptance` | `offerLetters` |
| 8. Appointment and account | Office, Principal, Webmaster | `appointment-letters`, `faculty-account-requests` | letters, Auth user, faculty record |

Each route: session check and role list (public routes: rate limit only), body checks, Firestore write, then notifications and audit entry.

**Dependencies:** Firestore, Firebase Storage (resumes, certificates, joining letters), Firebase Auth (new accounts), SMTP (invitations), in-app notifications.

## 2. Component and file breakdown

| File / component | Responsibility | Inputs / outputs | State / side effects | Readiness |
|---|---|---|---|---|
| `vacancy-requests` + `[id]` | Request and approve posts | position, count / request | notify, audit | Needs Work |
| `candidates` + `[id]`, `import` | Candidate register | contact, resume / candidate | audit on add, not on edit or delete | Needs Work |
| `candidate-applications` + `[id]` | Attach to vacancy, shortlist, arrival, decision, documents | field patches / application | vacancy count, notify | **Blocker** |
| `hiring-batches` + `[id]` | Panel, schedule, phases, plan approval | batch patches / batch | rewrites applications, notify | **Blocker** |
| `hiring-batches/[id]/invitations` | Email candidates | ids / send result | SMTP | Needs Work |
| `panel-feedback` | Scores | ratings / feedback doc | transaction | Needs Work (small) |
| `offer-letters`, `lib/hiring/offerService`, `offerRules` | Issue and decide offers | CTC, date / offer | transaction, audit, notify | Needs Work (small) |
| `appointment-letters` | Appointment letter | candidate, date / letter | audit | Needs Work |
| `faculty-account-requests`, `lib/firestore/facultyProvisioning` | Login and faculty record | offer / account | one-time password reveal | Needs Work (small) |
| `public/careers` | Public application | form / candidate | rate limit | Needs Work |
| `public/candidate-form` | Bio data | IDs, bio data | writes candidate | **Blocker** |
| `public/offer-acceptance` | Accept or reject offer | IDs, decision | writes offer | **Blocker** |
| `public/student-feedback` | Demo ratings | batch, ratings | adds docs | Needs Work |
| `firestore.rules`, `storage.rules` | Browser access | - | - | **Blocker** |

## 3. Single points of failure and reliability risks

| # | Failure scenario | File and line | Impact | Severity | Fix |
|---|---|---|---|---|---|
| R1 | "Arrived" is sent for a candidate the Principal already approved or rejected. Status becomes ARRIVED. Any faculty login (panel role) may send it. | `candidate-applications/[id]/route.ts:96,162` | Decision is lost; offer issue fails (needs APPROVED); candidate can be decided again | **Critical** | Refuse arrival after a decision; require membership of the batch's panel |
| R2 | Approval is sent twice. The guard only blocks a *different* status. | same, `143`, `231` | Open post count drops twice | High | Refuse any repeat decision |
| R3 | Two approvals for one vacancy at the same time; read then write, no transaction | same, `208-231` | One decrement lost; application and count can disagree | High | One transaction |
| R4 | HOD re-adds an application to a batch; status is forced to SHORTLISTED | `hiring-batches/[id]/route.ts:405` | A rejected candidate's decision is undone. Panel and candidates can also be changed after scoring | High | Refuse decided applications; lock the lists after interview start |
| R5 | A batch edit partly fails; applications, then the release, then the batch are written separately | same, `396-424` and after | Batch and applications disagree | Medium | One batch or transaction |
| R6 | Careers page and bio data form upload, then call `getDownloadURL`, but the rules give `read` to staff only | `careers/[collegeId]/CareersPageClient.tsx:73-74`, `candidate-form/.../page.tsx:279-306`, `storage.rules:51-62` | **Very likely:** a public applicant with a resume or certificate cannot submit | **High, test first** | Upload through a server route that returns the URL. Do not open public read |
| R7 | Offer is issued with `documentVerification` never recorded; only an explicit `false` blocks the appointment | `lib/hiring/offerRules.ts:99` | Appointment without any document check | Medium | Require `allVerified === true` (confirm the policy first) |
| R8 | Filled vacancy (count 0) stays APPROVED | `public/careers/[collegeId]/route.ts:24-28,61` | Still advertised and accepting applications | Medium | Filter count 0 and refuse applications |
| R9 | Student feedback: `ratings: {}` passes, missing `ratings` gives a 500 | `public/student-feedback/route.ts:52` | Empty feedback stored; errors | Low | Require the named ratings |
| R10 | Duplicate checks run outside a transaction | `candidate-applications/route.ts:117-134`, `faculty-account-requests/route.ts:117-137` | Double records on a double click | Low | Fixed document id or transaction |

## 4. Performance and scalability

| Bottleneck | Location | Under high load | Optimisation |
|---|---|---|---|
| Whole-collection reads, filtered in memory | candidates, applications, batches, vacancy list routes | Reads and response time grow with every year of records | Query by vacancy or status, paginate |
| Emails sent one by one, no `maxDuration` | `invitations/route.ts:55-60` | A large batch can time out part-way | Small parallel groups, record who was sent |
| Rate limit kept in memory per server instance | public routes | Limit is weaker than it looks on serverless | Shared limiter, or a signed link |

At two colleges' hiring volume none of these blocks release.

## 5. Security and compliance gaps

| # | Gap | Location | Exploit scenario | Remediation |
|---|---|---|---|---|
| S1 | **Public offer acceptance and bio data need only record IDs**: no token, no expiry | `public/offer-acceptance`, `public/candidate-form` | A faculty login reads the IDs, then accepts or rejects an offer, or submits bio data, as the candidate. Bio data can be submitted once, so this also locks out the real candidate. **Critical** | Random, expiring token in the emailed link, checked server-side |
| S2 | **Candidate and salary data open to all faculty** through the APIs | `candidates` GET and `[id]`, `candidate-applications` GET, `hiring-batches/[id]/route.ts:30` | Any faculty member reads every candidate's personal data, expected and negotiated salary, any batch. **High** | Limit panel role to batches they sit on |
| S3 | **The same data readable directly from the browser** | `firestore.rules:315-434` with `isStaff` at `79-83` (includes faculty and purchase roles) | Other panellists' scores, offer CTC, appointment letters and account requests are readable with no API. **High** | `allow read: if false` where screens use the API; check for client reads first |
| S4 | Any role with edit access can overwrite the Principal's notes on any batch | `hiring-batches/[id]/route.ts:324` | Faculty changes the recorded reason. Batch `status` value is also not validated (`323`). **High** | Principal only; fixed list of values |
| S5 | HOD actions are not limited to their own department | `hiring-batches` POST (the vacancy checks at `120` apply to HR only), application PATCH, `candidates/[id]` PATCH and DELETE | An HOD edits or batches another department's candidates. **Medium** | Apply the department scope |
| S6 | Unvalidated links from the public | bio data and certificate URLs; candidate `resumeUrl` (`candidates/[id]/route.ts:71`) | A link to any outside site is shown to staff as a certificate or resume. **Medium** | Accept only this project's bucket paths, as careers POST does |
| S7 | Anonymous uploads to Storage | `storage.rules:51-62` | Anyone can fill the bucket with PDF files under 5 MB. **Medium** | Server upload with rate limit |
| S8 | Panel scores have no range check and can change after the decision | `panel-feedback/route.ts:128,183-202` | Scores altered afterwards. **Medium** | Check ranges; lock after decision |
| S9 | Student feedback is open and repeatable | `public/student-feedback` | One person submits many ratings, before the interview, or for batches that never mark the demo complete. **Medium** | Open only during the demo window; per-device or code limit |
| S10 | Offer name, designation and department come from the request; CTC or date deviation is only recorded | `lib/hiring/offerService.ts:61`, `offerRules.ts:62-68` | Offer differs from what was approved, with no second approval. **Medium** | Take names from the records; decide whether deviation needs approval |
| S11 | No audit entry for candidate edit or delete, arrival changes by role, or batch field edits | routes above | Changes cannot be traced. **Medium** | Write audit entries |

Older `facultyAccountRequests` records may still hold a password (noted in the route's own comment). Check the live data before relying on S3 being low-impact there. The rules in the repository may differ from the deployed ones.

No secret in client code and no deliberate logging of candidate data was seen in the routes read.

## 6. Scorecard and sign-off

**Overall: NOT READY.**

**Top 3 blockers**

1. S1: offer acceptance and bio data can be done by anyone who has the IDs.
2. R1 to R4: a Principal's hiring decision can be overwritten, and vacancy counts drift.
3. S2 and S3: candidate personal and salary data is readable by every faculty login.

**Test before anything else:** R6. Submit one application with a resume on the careers page. If it fails, the public entry point is broken today.

**What works well:** offer issue and acceptance run in transactions; batch creation blocks double-booking; panel scoring checks panel and batch membership; the new login's password is shown once; invitations escape HTML; careers POST and import validate input.

**Tests:** 57 passed, 8 skipped in the hiring, candidate, offer, careers, vacancy and interview test files. I saw no route tests for the application PATCH, batch PATCH, panel feedback, or the public bio data, offer and feedback routes.

**Missing observability**

- No alert or counter for public route refusals, rate-limit hits or upload failures.
- No record of invitation emails that failed.
- No audit trail for the changes in S11.
- No check that vacancy counts match approved applications.
