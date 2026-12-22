# College-Scoped Hiring Module: End-to-End Analysis

Snapshot of branch `semester-flow`, 2026-12-08. Built from the source (API routes, types, pages, `navConfig`, `proxy.ts`). Where the code and its own comments disagree, this report records what the code does.

**Scope and limits.** I read every college hiring API route, the public routes, the shared lib files and the types. I read the UI pages selectively (the flow-driving calls and actions), not line by line. I did not run the app. Section 7 lists issues found by reading; each should be reproduced before it is fixed.

The location-level hiring screens (`/hr-admin`, `/administration`, `/location-dept-head`, `/admin-office`, `/super-admin/vacancies`) are a separate flow. CLAUDE.md says the location-level HR_ADMIN screens are unused. They are out of scope here.

---

## 1. What the module is

A college-scoped recruitment pipeline, from "department needs a post" to "faculty login exists". It spans about 12 collections under `colleges/{id}`, 10 roles and 3 public (no-login) pages.

```
Hiring Request -> Candidates -> Screening -> Interview Batch -> Interview Day -> Final Decision
   -> Offer Letter -> Candidate Acceptance -> Documents + Joining Letter -> Appointment Letter
   -> Faculty Account Request -> Faculty record + login created
```

### Data model (`src/types/recruitment.ts`)

| Collection | Holds | Key fields |
|---|---|---|
| `vacancyRequests` | One hiring request per department and position | `status` (PENDING/APPROVED/REJECTED/MODIFIED), `requiredCount` (open posts), `hiringMode` ONLINE/OFFLINE, `positionCategory` TEACHING/SUPPORTING_STAFF/GENERAL_ADMIN, `cadreRatioData`, `principalResponse` |
| `candidates` | A person, reusable across requests | contact details, resume, `source`, referral fields, `bioData`, `bioDataSubmitted` |
| `candidateApplications` | "This candidate applied to this request" and all per-cycle state | `status`, `currentStage`, `isShortlisted`, `screening`, `batchId`, `negotiatedSalary`, `dateOfJoining`, `termsAndConditions`, `committeeRecommendation`, `documentVerification`, `joiningLetterUrl` |
| `hiringBatches` | One interview session, with panel and schedule | `currentPhase` (7 phases), `status`, `panelMemberUids`, `applicationIds`, venue/link, `requiredDocuments`, `coordinator*`, `demoComplete`, `scheduledBy*`, `invitationsSent*` |
| `hiringBatches/{id}/panelFeedback` | One doc per candidate and panelist (`{candidateId}_{panelUid}`) | `demoRatings`, `panelScores` (marks out of 10), `ratings` (out of 5), `recommendation` |
| `hiringBatches/{id}/studentFeedback` | Anonymous student ratings of the demo class | 5 ratings, 1-5 |
| `hiringTermsTemplates` | Principal's library of terms and conditions | `text`, `isActive` |
| `offerLetters` | Offer sent to a candidate | `status` DRAFT/GENERATED/SENT/ACCEPTED/REJECTED, `ctcAnnual`, `offeredTerms` (a snapshot), `candidateConfirmedJoiningDate`, `ccEmails` |
| `appointmentLetters` | Principal's appointment order | `batchId`, `candidateId`, `ctcAnnual`, `termsAndConditions` |
| `facultyAccountRequests` | Office-to-Webmaster hand-off | `status` SUBMITTED/IN_PROGRESS/COMPLETED, `officialEmail` + 2 alternates, `credentialResult`, `history[]` |
| `facultyMembers` / `users` / `systemUsers` | Created by provisioning | `candidateId`, `offerId`, `userUid`, role `PANEL_MEMBER` |

Two core rules:
- `Candidate` is a pure person record. Everything about one hiring cycle lives on `CandidateApplication`.
- A candidate can have only one active (non-REJECTED) application at a time. This is enforced in `candidate-applications` POST.

### Roles and what each one does

| Role | Does |
|---|---|
| **HOD** (and Department Office) | Raises hiring requests, adds candidates, attaches and shortlists, builds the interview batch, does the final setup (venue, documents, demo room, coordinator), sends call letters, opens panel scoring, sends the batch to the Principal |
| **HR** (college seat, newer) | Dashboard, imports candidates, screens (Shortlist / Not Suitable), schedules interviews for the request's HOD, reschedules, sends invitation emails, sends offers, records acceptance, raises faculty account requests. Cannot raise a request, decide, or write appointment letters |
| **Principal / VP / College Admin / Director** | Decides requests, approves the interview plan, negotiates terms, makes the final decision, writes appointment letters, manages the terms library. The College Admin decides as "<name> (College Admin)" |
| **Panel member** (every faculty login) | Scores candidates in batches they sit on |
| **Coordinator** (a faculty member chosen by the HOD) | Shows the QR code for student feedback and marks the demo complete |
| **College Office** | Documents and offers desk: sends offers, marks acceptance, verifies documents, uploads the joining letter, raises the faculty account request, reveals the credentials once |
| **Webmaster** | Creates the faculty login from the request (or links an existing account) |
| **Accounts / College Accounts** | Read-only pipeline and candidate views. Accounts can also POST offer letters (see 7.1) |
| **Candidate** (no login) | Self-applies on the careers page, fills bio-data, accepts or rejects the offer |
| **Students** (no login) | Anonymous demo-class ratings via the QR code |

Hiring-related menu entries per role are defined in `navConfig.ts` (for example `/hod/pipeline`, `/principal/vacancies`, `/hr/*`, `/college-office/pipeline`, `/webmaster/credential-requests`). The College Admin is hidden from the Principal's decision menu items, but the API guards still let it act as the Principal.

---

## 2. End-to-end flow, step by step

### Stage 0: Setup (one-off)
- The Principal / VP / College Admin maintains the **terms library** (`/principal/settings`, `hiring-terms`). The College Office can read it.
- The Principal / VP assigns the HR seat and the Webmaster seat.
- The HOD's ratio-backed justification comes from `faculty-requirement` and `designations`.

### Stage 1: Hiring request
1. The HOD opens **New Hiring Request** (`/hod/vacancy/new`, `POST vacancy-requests`). They give position, category, required count, qualification, hiring mode (ONLINE/OFFLINE) and justification. The request carries the student-strength and cadre-ratio data. General Admin requests can be raised only by the VP (or Super Admin). An HOD may raise requests only for departments in their `editableDepartmentNames` scope.
2. Status is `PENDING`. All Principals, VPs and College Admins are notified.
3. The Principal / VP / College Admin decides (`PATCH vacancy-requests/[id]`, `/principal/vacancies/[id]/approve|reject`). Allowed values are APPROVED, REJECTED and MODIFIED. APPROVED and REJECTED are terminal; a different decision after that returns 409. The HOD and Department Office are notified.
4. An HOD may delete a request only if it is theirs and no batch or application exists.

### Stage 2: Sourcing candidates
- **Manual add** (HOD, HR, Principal/VP): `POST candidates` with name, 10-digit phone, email, source and referral details. The resume is a PDF of at most 5 MB (`upload/resume`).
- **Excel import** (HR and HOD; see `lib/hiring/candidateImport.ts` and its test). It checks duplicate mobile numbers and emails in the file and against the existing pool, and can attach everyone to an approved request. Audit action `CANDIDATES_IMPORTED`.
- **Careers page** (public, `/careers/[collegeId]`): lists APPROVED requests and takes self-applications. This creates a Candidate and an Application together (`PENDING`, source `CAREERS_PAGE`). It is rate limited to 20 per hour per IP, and the resume URL must point into the college's `resumes/` folder.
- **Attach to a request** (`POST candidate-applications`): the request must be APPROVED. An HOD can attach only to their own departments. The candidate must have no other active application (409 otherwise). It starts as `currentStage: DEMO`, `status: PENDING`.

### Stage 3: Screening and shortlist
- HR, the HOD or the Principal screens an application (`PATCH candidate-applications/[id]` with `screening`). SHORTLISTED sets `isShortlisted`. NOT_SUITABLE needs a reason and clears the shortlist. It is blocked once the Principal has decided, and NOT_SUITABLE is blocked once the candidate is in a batch. It never changes `status`. Audit action `CANDIDATE_SCREENED`.
- The HOD also has a **Shortlist** page (`/hod/shortlist/[vacancyId]`) that toggles `isShortlisted` directly.

### Stage 4: Interview proposal (batch)
1. The **HOD** (`/hod/batches/new`) or **HR** (`/hr/interviews/new`) creates a batch (`POST hiring-batches`). It needs a date, a panel of at least 2, and shortlisted applications. Online interviews also need a platform and a link.
   - Rules for HR: the request must be APPROVED, the HOD must be on the panel, and every candidate must be a shortlisted applicant of that request. The batch's `hodUid` is the request's HOD, and HR is recorded as `scheduledBy*`.
   - The create runs in a transaction. A candidate already in a batch gives 409.
2. The batch starts in `PRINCIPAL_REVIEW` with status `PENDING`. All Principals, VPs and College Admins are notified, and the HOD too if HR created it.
3. The Principal / VP / College Admin approves, rejects or modifies. Approval moves the batch to `HOD_FINAL_SETUP`. Rejection frees all its applications (`batchId = ""`) so they can be re-batched. Modified keeps the batch in `PRINCIPAL_REVIEW` with notes ("review and resubmit"). The HOD edits panel, date and candidates in place, and the Principal decides again.

### Stage 5: Final setup (`HOD_FINAL_SETUP`)
The HOD works on `/hod/batches/[id]`. It sets:
- venue and required documents, plus `setupComplete: true`
- for offline teaching interviews: demo classroom and **coordinator** (a faculty member, who is notified)
- for online interviews: platform and link
- invitations: HR, the HOD or the Principal emails every candidate (`POST hiring-batches/[id]/invitations`). This works only once the batch is APPROVED and before it starts, and each send overwrites `invitationsSent*`. The HOD can instead open Gmail with a prefilled call letter that carries the public **bio-data link** (`/candidate-form/{college}/{candidate}?applicationId=`).
- HR may change only the date, time, venue, platform and link, and only until the interview starts (phases `PRINCIPAL_REVIEW` to `INTERVIEW_READY`).

`currentPhase -> INTERVIEW_READY` is allowed only with the required fields present: platform and link if online, venue if offline, and demo room plus coordinator for offline teaching.

### Stage 6: Interview day
Phase machine (`BatchPhase`), enforced in `hiring-batches/[id]` PATCH:

```
PRINCIPAL_REVIEW -(Principal approves)-> HOD_FINAL_SETUP -(HOD)-> INTERVIEW_READY
   -(coordinator/HOD: demoComplete)-> IN_PROGRESS -(HOD)-> PANEL_INTERVIEW
   -(HOD)-> PRINCIPAL_FINAL_REVIEW -(last candidate decided)-> COMPLETED
```

- Candidates are marked **arrived** by the HOD, a panel member, the College Office or the Principal (`hasArrived`). This sets status `ARRIVED` and notifies the panel and the office.
- **Demo class** (offline teaching only): the coordinator opens `/coordinator/[batchId]` and shows a QR code. Students scan it (public `/feedback/{college}/{batch}/{candidate}`) and rate the demo anonymously (5 ratings, 1-5). The coordinator then marks the demo complete, and the phase becomes `IN_PROGRESS`. ONLINE and SUPPORTING_STAFF batches skip the demo (`skipsDemo`). The HOD presses "Open Interview Session", which uses the same `demoComplete` write.
- **Gate to panel scoring:** every candidate in the batch must have submitted the bio-data form (400 with the names listed). The HOD then opens scoring (`PANEL_INTERVIEW`) and the panel is notified.
- **Panel scoring** (`/evaluation/[batchId]/[candidateId]`, `POST panel-feedback`): the caller must be on this batch's panel (Super Admin excepted). The candidate must belong to the batch and have bio-data submitted. Scoring is open only from `PANEL_INTERVIEW` onward. Feedback is an upsert per candidate and panelist, so panelists can re-edit.
- The HOD submits to `PRINCIPAL_FINAL_REVIEW`, and the Principals and College Admins are notified.

### Stage 7: Negotiation and final decision (Principal)
- `/principal/negotiate/[id]`: per candidate, expected salary (reference only), **negotiated salary**, **date of joining** (not in the past) and ticked terms from the library. These are saved on the application (`negotiatedSalary`, `dateOfJoining`, `termsAndConditions`).
- `/principal/decisions/[id]`: the Principal reads panel and student feedback, writes the committee recommendation, then **approves or rejects** each candidate.
  - APPROVED needs a negotiated salary > 0 and a future joining date (server check). It sets `currentStage: DECISION`, decrements the request's `requiredCount` by one, notifies the HOD and Department Office, and notifies the College Office ("send the offer letter").
  - REJECTED clears `batchId` so the candidate can be re-attached elsewhere.
  - A decision is terminal (409 if flipped).
  - When every application in the batch is decided, the batch moves to `COMPLETED`.

### Stage 8: Offer
- The College Office, HR, Principal/VP or Accounts sends the offer (`POST offer-letters`; UI at `/college-office/offers/new` and `/hr/offers/new`, with a documents page at `/college-office/documents/candidate/[applicationId]`).
- Server gate: the candidate's bio-data form must be submitted. The Principal's ticked terms are snapshotted into `offeredTerms`, the CC list (Principal, VP, College Admin, Accounts, panel, HOD) is stored, and the offer is created directly as `SENT`. There is no draft step.
- The Office downloads or generates the PDF in the browser, and can open an email with the **acceptance link** (`/offer-acceptance/{college}/{offerId}`) or copy the link.

### Stage 9: Candidate response
The public page shows the offer (designation, department, joining date, CTC, terms). The candidate accepts (must tick the terms and may confirm a joining date) or rejects. Staff can use a manual override (`PATCH offer-letters/[id]`).

Both paths go through one transaction (`applyOfferDecision`). It applies only from `SENT`, otherwise 409. On accept it also sets the candidate `status: APPROVED` and flips a pre-existing faculty record from `INTERVIEW_DONE` to `ACTIVE`. The Office, Principal, VP and College Admin are notified.

### Stage 10: Documents and joining letter (College Office)
- The Office ticks documents against the batch's `requiredDocuments` (`documentVerification`; `allVerified` is computed on the server).
- It uploads the signed **joining letter** (PDF/PNG/JPEG, up to 10 MB, `upload/joining-letter`). The same request sets `notifyPrincipalDocsReady`, which notifies the Principals.

### Stage 11: Appointment letter (Principal / VP only)
`/principal/appointment-letters`, `POST appointment-letters`. It carries CTC, address and terms. Status is `SENT`, with an audit entry.

### Stage 12: Faculty account (Office, then Webmaster)
1. The Office raises a request (`POST faculty-account-requests`). Server gates: offer is ACCEPTED, candidate confirmed a joining date, an appointment letter exists **for the same batch**, and no earlier request exists for the offer (409). It needs an official email and an employee category. The Webmaster is notified.
2. The Webmaster acts (`/webmaster/credential-requests`, `PATCH faculty-account-requests/[id]`):
   - `START_REVIEW` (optional)
   - `CREATE_CREDENTIALS`: tries the official email, then the alternates, and creates the Firebase user, `users` (role `PANEL_MEMBER`), `facultyMembers` (new employee ID) and `systemUsers` as one unit. On failure it removes the Auth user.
   - `LINK_EXISTING_ACCOUNT`: attaches the new faculty record to an existing login.
   - Either one moves the request straight to `COMPLETED`.
3. The Office reveals the generated password **once** (`REVEAL_CREDENTIALS`, scrubbed in a transaction, 410 afterwards) at `/college-office/settings/faculty-credentials`.
4. The department heads, Principals and VPs are notified ("Candidate Hired"), which closes the cycle.

### Pipeline views
`lib/hiringPipeline.ts` derives status for the boards from existing fields. Nothing extra is stored.
- 5-stage stepper: Request, Candidates, Interview, Decision, Onboarding.
- A 14-value `DetailedHiringStatus`. `SELECTED` and `FACULTY_ONBOARDED` are defined but never returned.
- The Office's own 4-stage board: Offer Letter, Documents & Joining Letter, Appointment Letter, Credentials & Email.
- `isHiringClosed`: a request is closed only when every approved candidate's account request reached CREDENTIALS_CREATED or COMPLETED.

The boards are `PipelineBoard` / `PrincipalPipelineBoard` / `AccountsPipelineBoard` / the Office pipeline, plus the shared read-only `/candidate-profile/[id]` dossier.

---

## 3. Access matrix (API guards as coded)

| Route | GET | Write |
|---|---|---|
| `vacancy-requests` | Principal, VP, HOD (scoped), Super Admin, Office, Accounts, College Accounts, HR | POST: HOD, Principal, VP, Super Admin. Decision PATCH: Principal, VP, Super Admin. DELETE: HOD (own), Principal, VP |
| `candidates` | **Also Panel Member**, Principal, VP, HOD, Office, Accounts, College Accounts, HR | POST: HOD, Principal, VP, HR. PATCH: plus Office. DELETE: HOD, Principal, VP |
| `candidate-applications` | Same read set as `candidates` | POST: HOD, Principal, VP, HR. PATCH: field-gated by role (shortlist: HR/HOD/Principal; arrived: HOD/Panel/Office/Principal; decision and terms: Principal; documents: Office/Principal) |
| `hiring-batches` | HOD sees own `hodUid` only; Panel sees own panels | POST: HOD, HR. PATCH: field-gated (status: Principal; phase: owning HOD; HR: schedule fields only) |
| `panel-feedback` | Panel sees own; HOD and Principal read any batch | POST: batch panelists only (Super Admin excepted) |
| `offer-letters` | Office, Principal, VP, Webmaster, HOD, Accounts, College Accounts, HR | POST: Office, Principal, VP, Super Admin, Accounts, HR. PATCH: Office, Principal, VP, Super Admin, HR |
| `appointment-letters` | Principal, VP, Office, HOD, Accounts, College Accounts, HR | POST: Principal, VP, Super Admin |
| `faculty-account-requests` | Office, Principal, VP, Webmaster, HR, Accounts, College Accounts; HOD gets a trimmed view | POST: Office, Principal, VP, HR. PATCH actions: Webmaster; REVEAL: Office, Principal, VP |
| Public | `careers`, `candidate-form`, `offer-acceptance`, `student-feedback` | Rate limited on POST/PATCH (careers 20/h, candidate-form 60/h, offer 30/h, student feedback 60/h per IP) |

`proxy.ts` gates pages only, and every API route guards itself.

---

## 4. Notifications and audit

Notifications are written as raw `notifications` documents in most routes and through `lib/notify.ts` only in the faculty-account route. Both styles coexist.

Audit actions exist for: request created/approved/rejected/deleted, candidate added/imported/screened/shortlisted/arrived, batch created, schedule changed, invitations sent, interview plan decision, hiring decision, documents verified, joining letter uploaded, appointment letter generated, offer accepted/rejected by candidate, faculty account steps, panel feedback submitted.

Gaps: no audit entry for **sending an offer letter** or for staff changes to an offer's status (see 7.3), or for creating an application through the careers page (the route does not write one).

---

## 5. Cross-module links

- **Provisioning** creates `users` with role `PANEL_MEMBER`, so every new hire is automatically a panel-eligible, general faculty login.
- `facultyMembers.pendingTeachingPreference` carries the candidate's course, year and preferred subjects into teaching-assignment setup.
- `lib/auth/readOnlyFacultyLookup` (`exitedFacultyUids`) keeps resigned and retired staff off HR panel pickers.
- Dashboard links: HR dashboard (`hr/overview`), Principal and HOD "Waiting for You" counts.

---

## 6. Test coverage

Hiring-specific tests are limited to:
- `lib/hiring/candidateImport.test.ts`
- `lib/firestore/facultyProvisioning.test.ts`
- `api/public/careers/[collegeId]/route.test.ts`
- `api/college/vacancyDepartment.emulator.test.ts`
- the mutating-route guard inventory (`routeGuards.inventory.test.ts`)

Nothing covers the batch phase machine, application decisions, offer decisions, or the offer / appointment / account sequencing.

---

## 7. Findings (from reading the code; confirm before fixing)

Ordered by how much each could hurt. Items 7.1-7.4 are about data integrity or exposure.

### 7.1 Offer and appointment letters are not tied to the decision
- `POST offer-letters` checks only that bio-data was submitted. It does not check that the application is APPROVED, that the candidate is in that batch, that no offer already exists for the candidate and batch, or that the CTC and joining date match the Principal's `negotiatedSalary` / `dateOfJoining`. Any of Office, HR, Principal, VP or **Accounts** can send an offer for any candidate and batch ids. A duplicate click or a second user creates a second `SENT` offer.
- `POST appointment-letters` checks neither that the offer was ACCEPTED nor that documents were verified and the joining letter uploaded. Those sequence rules exist only in the Office UI (`AWAITING_DOCS` etc.). The account-request route does enforce offer ACCEPTED + joining date + an appointment letter, but not document verification.
- **Fix idea:** one server check helper used by both routes (application APPROVED + same batch + no existing offer/letter), and a transaction for the "no duplicate" part.

### 7.2 An accepted offer can be reset
`PATCH offer-letters/[id]` with `status: "DRAFT"` or `"SENT"` writes unconditionally. An `ACCEPTED` or `REJECTED` offer can be set back to `SENT` and the candidate can respond again. Only the ACCEPTED/REJECTED transitions are protected by the transaction.

### 7.3 Sensitive candidate data is readable by every faculty login
`GET candidates` and `GET candidates/[id]` allow `PANEL_MEMBER`, which is the role of every faculty login. Only HODs are filtered. The records include `bioData` (Aadhaar, PAN, family, relatives, CTC). Likewise `candidate-applications` and `hiring-batches` list rows reach every `PANEL_MEMBER` (batches are filtered to their own panels; candidates and applications are not). It may be intended for panelists, but it is not limited to panelists of the candidate's batch.
Related: `GET panel-feedback` lets any HOD read any batch's feedback, because there is no check that the batch is theirs.

### 7.4 Public endpoints
- `offer-acceptance` GET returns candidate name, CTC and terms to anyone holding the link and is not rate limited. The link is `collegeId/offerId` (unguessable Firestore ids, no expiry or token).
- `candidate-form` PATCH stores the whole `bioData` object and the `certificates` URL list as sent, without schema or size checks (only phone and date-of-birth are validated). It is one-shot: after submission, a typo can never be corrected by the candidate (409).
- The student-feedback QR URL is static, with no per-device or per-batch token. Anyone with the link can submit up to 60 times per hour per IP until the demo is marked complete, so ratings can be stuffed.
- Careers applications create a **new Candidate every time**, with no duplicate check on email or phone. The "one active application per candidate" rule is therefore bypassed for self-applicants. `POST candidates` (manual add) also has no duplicate check, while the Excel import does.
- `GET careers` lists every APPROVED request even when `requiredCount` is 0 (all posts filled), and the POST still accepts applications for it. The HR dashboard, by contrast, filters `requiredCount > 0`.

### 7.5 HOD ownership is by login id, not department
`hiring-batches` GET filters `hodUid === session.uid`, and the PATCH owner check and the invitations route use the same rule. Vacancy requests use the department scope ("or by an earlier HOD"). After an HOD change, the new HOD can see and edit the department's requests but not the batches the earlier HOD created. A Department Office login cannot act on batches either.

### 7.6 Decision logic details
- `PATCH candidate-applications/[id]`: the Principal's `status` is not checked against an enum (only `stage` is). It is not checked that the batch is in `PRINCIPAL_FINAL_REVIEW`, so a decision can be made while a batch is still in an earlier phase.
- The `requiredCount` decrement after APPROVED is a plain read-then-update, not a transaction.
- The "Candidate Ready for Offer Letter" notification fires on `stage === "DECISION"` regardless of `status`.
- Principal roles can pass any `currentPhase` in the batch PATCH. Only non-Principal callers are limited to one step forward.
- On completion the batch's `status` is overwritten with `COMPLETED`, so `status` means the Principal's decision before that and "closed" after.
- Date checks use `toISOString().split("T")[0]` (UTC) instead of the IST helpers the rest of the codebase uses, so around midnight IST the "not in the past" check is off by a day. The application PATCH, the candidate form and the interview-date check all do this.

### 7.7 Stale code and drift
- `VacancyRequest.hodAcknowledged` is declared and never read or written.
- API comments say the **College Office** sets the venue and required documents, but only the HOD's page does it (and sets `setupComplete: true` itself). `/hod/setup` still shows "Waiting for Office".
- `FacultyAccountRequest` does not declare `employeeCategory`, `specialization` or `qualification`, which the POST route stores. The `CREDENTIALS_CREATED` status is never written by the current transitions (they go straight to `COMPLETED`), although the pipeline code still handles it.
- `hr/overview` selects `vacancyRequestId` on batches, but batches store `vacancyId`. The field is unused, so nothing breaks.
- Audit writes mix `writeAuditLogSafe` and raw `auditLogs.add`. Notifications mix raw writes and `lib/notify.ts`.
- The generated password sits in plaintext in `facultyAccountRequests.credentialResult` until the one-time reveal. This is a deliberate hand-off design, but the document is readable by every role that can GET the requests, except for the HOD's trimmed view.

---

## 8. Suggested order of work (if you decide to act)

1. Server-side sequence checks for offer and appointment letters, plus the duplicate guard (7.1, 7.2). This is one shared helper and a small guard on the PATCH.
2. Narrow candidate and application reads for `PANEL_MEMBER` to candidates in batches they sit on (7.3).
3. Candidate dedupe on manual add and careers apply; hide filled requests on the careers page (7.4).
4. Batch ownership by department scope (7.5). This touches HOD scope code, which CLAUDE.md marks as needing permission.
5. Tests for the batch phase machine and application decisions (section 6).

Everything above 7.x is a finding, not a change. Nothing in the repo was modified except this file.
