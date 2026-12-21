---
paths:
  - "src/app/*/hr/applications/**"
  - "src/app/*/hr/candidates/**"
  - "src/app/*/hr/interviews/**"
  - "src/app/*/hr/leave/**"
  - "src/app/*/hr/offers/**"
  - "src/app/*/hr/profile/**"
  - "src/app/*/hr/vacancies/**"
  - "src/app/api/college/candidates/import/**"
  - "src/app/api/college/hr/overview/**"
  - "src/app/api/college/hr/panel-options/**"
  - "src/components/hiring/CandidateImportDialog*"
  - "src/components/hiring/OfferLettersBoard*"
  - "src/lib/hiring/candidateImport*"
---

# HR (college recruitment desk) - Phase 1

- Role `HR` (`core.ts`: label "HR", `/hr`, level 4, ROLE_SCOPE COLLEGE; `SEAT_ROLES` singleton seat, `officeRoles` every college type, `COLLEGE_ADMIN_EXTRA_ROLES`, Principal-creatable login, beside WEBMASTER in the shared personal-feature allow-lists - leave, holidays, circulars, notifications, profile, payslips). Not the location-level HR_ADMIN (its location hiring screens are unused, untouched).
- HR may: read every hiring request / batch (`vacancy-requests`, `hiring-batches` GET), read / add / edit candidates (`candidates`, `[id]` GET+PATCH, `upload/resume`), attach and read applications (`candidate-applications` GET+POST), shortlist and **screen** (`candidate-applications/[id]` PATCH `screening: {result: SHORTLISTED|NOT_SUITABLE, reason}` or null - never the Principal's `status`; refused once decided, Not Suitable refused once batched; audit `CANDIDATE_SCREENED`), and **import** candidates from Excel (`POST /api/college/candidates/import`, preview then apply, `lib/hiring/candidateImport.ts`: mobile / email duplicates in the file and against the pool, optional approved request to attach all; audit `CANDIDATES_IMPORTED`). Delete, decisions, negotiation, documents stay as before.
- Pages: `/hr` dashboard (`GET /api/college/hr/overview`: open posts, stages, interviews this week, offers waiting, joining this month, average days request-approved -> selected), `/hr/vacancies`, `/hr/candidates` (+ Import dialog `components/hiring/CandidateImportDialog.tsx`), `/hr/candidates/new` + `[id]` (shared `NewCandidateForm` / `CandidateDetail`, also used by the HOD), `/hr/applications` (screening), personal `/hr/profile`, `/hr/leave`.
- **Phase 2 - interviews** (`/hr/interviews`, `/hr/interviews/new`): HR creates the batch (`hiring-batches` POST with role HR: request must be APPROVED, the batch's `hodUid` / `hodName` = the request's HOD - every HOD page keys on it - HR kept as `scheduledByUid/Name/Role`, the HOD must be on the panel, >= 2 members, every application a shortlisted, undecided one of that request; Principal + the HOD notified). Panel picker `GET /api/college/hr/panel-options?vacancyId` (names / roles only). HR may PATCH a batch's date / time / venue / platform / link only, while PRINCIPAL_REVIEW .. INTERVIEW_READY (HOD + panel notified, audit `INTERVIEW_SCHEDULE_CHANGED`). `POST hiring-batches/[id]/invitations` (HR, the batch's HOD, Principal / VP) emails every candidate `interviewInvitationEmail` (values escaped) once APPROVED and before IN_PROGRESS; stamps `invitationsSentAt/ByName/Count`, audit `INTERVIEW_INVITATIONS_SENT`. Approval, setup, scoring and decisions unchanged.
- **Phases 3-4 - offers, joining, account** (`/hr/offers`, `/hr/offers/new`): the College Office's Offer Letters list and New Offer Letter form are shared components (`components/hiring/OfferLettersBoard.tsx` `basePath`, `NewOfferLetterForm.tsx` `doneHref`; the Office pages are thin wrappers). HR added to `offer-letters` GET/POST, `[id]` GET/PATCH, `appointment-letters` GET, `faculty-account-requests` GET/POST, `departments` GET - so HR sends offers (same rules: bio-data submitted, Principal's terms snapshotted), records acceptance / decline + confirmed joining date, and raises the faculty account request to the Webmaster (same order enforced: accepted -> joining date -> appointment letter). Appointment letters stay with the Principal; document verification / joining letter with the College Office.
