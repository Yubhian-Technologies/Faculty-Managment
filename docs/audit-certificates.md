# Certificate Management Module — Production Readiness & Security Audit

**Target branch:** `semester-flow` (verified byte-identical to `HEAD` across all certificate, payment, auth, rules, and index files)  
**Database & Storage:** Google Cloud Firestore (NoSQL document store via `firebase-admin` v14 server-side only; no SQL, no Redis, no external queue) + Firebase Storage + Vercel serverless + Firebase Cloud Functions v2 (`functions/src/index.ts`).

---

## 1. VERDICT

**NO-GO** — **3 P0 Blockers**, **10 P1 Critical**, **9 P2 Major**, **4 P3 Minor**.

### Top 5 Risks
1. **Free certificate issuance after refund / race (`P0`):** `issueConfigured` (`src/lib/certifications/configured.ts:296-350`) checks `feeReceiptNo` before `buildDocument()` (slow async queries) and does **not** re-verify `feePaid` inside Transaction 2, while `refund/route.ts:54` deletes `feePaid` on full refund. Concurrent refund + issue can issue a paid certificate for free.
2. **Legacy `NO_DUE` flow bypasses Register, QR verification, and XSS escaping (`P0`):** `issue/route.ts:25-31` + `transitions.ts:221-253` accept arbitrary client-supplied `certificateUrl` and `certificateNumber`, write no `issuedCertificates` or `certificateVerifications` record, and `src/lib/pdf/certificateTemplate.ts:51-87` interpolates student/college fields without `escapeHtml` (Stored XSS).
3. **Public unauthenticated bearer URLs for certificate uploads & signatures (`P0`):** `storage.rules` has no rules for `certificate-attachments/`, `certificate-uploads/`, `certificate-signatures/`, `certificates/`; `storeUpload` (`uploadFile.ts`) and `upload/certificates` mint Firebase download tokens (`?alt=media&token=...`) granting unauthenticated public access to anyone with the URL.
4. **College Admin (`onBehalfAll`) & "Working as HOD" broken on core routes (`P1`):** `getRequest` (`service.ts:371-377`), `listIssuanceQueue` (`service.ts:360-364`), and `upload/certificate-document/route.ts:24` ignore `onBehalfAll`, returning 404/403 to College Admin. Conversely, a Principal/VP with `ACTIVE_HOD_DEPT_COOKIE` set gets `user.role = "HOD"` on `ANY_CERTIFICATE_ACTOR_ROLE` routes, locking them out of `readIssuedDocument` (`configured.ts:374`).
5. **Stuck states on exited/reassigned approvers & non-atomic duplicate submissions (`P1`):** `submitConfigured` (`configured.ts:98-127`) and `submitRequest` (`service.ts:50-73`) are non-transactional (concurrent POSTs create duplicate `onceOnly` requests). Exited faculty (`RESIGNED`/`RETIRED`) remain in `pendingRecipientUids` with no Principal/VP override, and reassigned HODs/mentors/in-charges are missing from `pendingRecipientUids` so they never see the request in `listInbox`.

---

## 2. BLOCKERS (P0)

1. **Free certificate after concurrent refund (`src/lib/certifications/configured.ts:296-350`):** Re-read `current.feePaid` and `(current.feeAmount ?? 0) > 0` inside Transaction 2 (`issueConfigured`) and reject if `feePaid` was deleted/refunded.
2. **Legacy `NO_DUE` client-trusted URL/number, missing Register/QR, & Stored XSS (`src/app/api/college/certificate-requests/[id]/issue/route.ts:25-31`, `src/lib/pdf/certificateTemplate.ts:51-87`):** Retire the legacy `NO_DUE` issue/template path (route all requests through `issueConfigured` + `render.ts` with `escapeHtml`), or validate `certificateUrl` prefix, enforce server-generated `certificateNumber`, and escape all HTML in `certificateTemplate.ts`.
3. **Unauthenticated public bearer URLs in Firebase Storage (`storage.rules`, `src/lib/certifications/uploadFile.ts`):** Serve private certificate uploads/attachments/signatures through authenticated API proxy routes (checking `canView`/`canAct`) instead of public `?alt=media&token=` URLs, or use short-lived signed URLs.

---

## 3. SOLID SCORECARD

| Principle | Rating | Evidence | Refactor Suggestion |
| :--- | :--- | :--- | :--- |
| **S — Single Responsibility** | **Fair** | `configured.ts` (525 lines) mixes catalog eligibility, attachment validation, document building, number reservation, issuance tx, register, revocation, result checking, and batch start. `service.ts` (378 lines) mixes legacy `NO_DUE` and configured dispatch. Route handlers (`issue/route.ts`, `ccavenue/start/route.ts`) are mostly thin. | Split `configured.ts` into `catalogService.ts`, `issuanceService.ts`, `registerService.ts`, and `batchService.ts`. |
| **O — Open/Closed** | **Fair** | Configured types (`typeConfig.ts`, `transitions.ts`) are data-driven (`flow[]`, `RecipientResolver`). **However**, legacy `NO_DUE` is hardcoded in `certificateTypes.ts`, `service.ts:101`, `issue/route.ts:21-31`, and `transitions.ts:72` (`examCellTask`). | Migrate `NO_DUE` fully onto the configured engine and remove legacy branches. |
| **L — Liskov Substitution** | **Poor** | Legacy `NO_DUE` (`certificateTypeId == undefined`) breaks the shared `CertificateRequest` contract: cannot be returned (`service.ts:214`), cannot be previewed, has no `issuedCertificates` / `certificateVerifications` doc (`transitions.ts:221-253`), and uses `certificateTemplate.ts` instead of `render.ts`. | Unify all certificate types under `certificateTypeId` + `issuedCertificates` + `certificateVerifications`. |
| **I — Interface Segregation** | **Fair** | `ActingUser` (`types.ts`) is lean (`uid, name, collegeId, role, onBehalfAll`). `CertificateTypeConfig` (`certification.ts`) is cohesive. `StudentRecord` is passed whole into `buildCertificateValues` (`documentValues.ts`). | Narrow `StudentRecord` to a `CertificateStudentView` projection. |
| **D — Dependency Inversion** | **Poor** | `configured.ts`, `service.ts`, `transitions.ts`, and `settle.ts` directly import `notifications.ts`, `writeAuditLogSafe`, `loadResultRules`, `loadPublishedSittings`, `resolveCollegeAcademicYear`, `randomBytes`, and `new Date()` (clock). Unit tests (`configuredFlow.test.ts`) must `vi.mock` 6+ modules. | Inject clock, ID/code generator, notification port, and exam-results port behind interfaces. |

---

## 4. COUPLING AND INTEROPERABILITY

```mermaid
flowchart LR
  CERT[Certificates Module\nconfigured.ts / service.ts / transitions.ts]
  AUTH[Auth & Scope\nverifySession / liveRoles / readOnlyAccess / hodYear]
  STU[Students\nloadStudentByUid / findCurrentSectionDoc]
  FAC[Faculty\nresolveLoginUidForFacultyMember / findUsersByRoles]
  RES[Exam Results\nloadResultRules / loadPublishedSittings / buildStudentResults]
  PAY[Payments\nccavenue/start / settle.ts / refund]
  NOTIF[Notifications & Audit\nworkflowNotifications / notify / safeAuditLog]
  PDF[PDF & QR\nrender.ts / qrcode-generator / htmlToPdf.ts]

  CERT --> AUTH
  CERT --> STU
  CERT --> FAC
  CERT --> RES
  CERT --> NOTIF
  CERT --> PDF
  PAY --> CERT
```

| Finding | Details & Evidence |
| :--- | :--- |
| **Direct cross-module table reads** | `configured.ts:177-178,444,471` directly queries `colleges/{id}/students`; `configStore.ts:32,37,60` directly reads `users` and `students`; `settle.ts:110` and `refund/route.ts:54` directly update `certificateRequests` (`feePaid`). |
| **Uniform approver contract** | **Good** for configured types: `resolveRecipientUids` (`configStore.ts:20-68`) is the single resolver for `ROLE`, `USER`, `STUDENT_MENTOR`, `CLASS_INCHARGE`, `STUDENT_DEPARTMENT_HOD`. |
| **Schema validation** | Custom validators (`typeConfig.ts`) instead of `zod`; `certificateRequests` has no runtime schema on read. |
| **IST & date consistency** | `istYear` (`configured.ts:261`) and `istMonth` (`settle.ts:38`) use `+330 * 60_000` (consistent with `Asia/Kolkata`). |

---

## 5. DATABASE

### Data Model & ER Diagram (Firestore)

```mermaid
erDiagram
  COLLEGES ||--o{ CERTIFICATE_TYPES : has
  COLLEGES ||--o{ CERTIFICATE_TEMPLATES : has
  COLLEGES ||--o{ CERTIFICATE_SETTINGS : "has (doc: certificates)"
  COLLEGES ||--o{ CERTIFICATE_COUNTERS : has
  COLLEGES ||--o{ CERTIFICATE_REQUESTS : has
  COLLEGES ||--o{ ISSUED_CERTIFICATES : has
  COLLEGES ||--o{ PAYMENTS : has
  CERTIFICATE_REQUESTS ||--o| ISSUED_CERTIFICATES : "issues (1:1 id)"
  ISSUED_CERTIFICATES ||--o| ISSUED_DOCUMENTS : "files/document"
  ISSUED_CERTIFICATES ||--|| CERTIFICATE_VERIFICATIONS : "root: certificateVerifications/{code}"
  PAYMENTS }o--o| CERTIFICATE_REQUESTS : "purpose.requestId"
```

### Precision Answers
- **Certificate Number Generation (`configured.ts:264-286`):** Atomic per `counterKey` via `db.runTransaction` on `colleges/{id}/certificateCounters/{counterKey}` (`{ next: seq + 1 }`). **Gap:** `reserveNumber` runs in Transaction 1, `buildDocument` runs outside, and Transaction 2 writes `issuedCertificates`. If rejected at issuance (`rejectAtIssuance`), `reservedNumber` leaves a permanent number gap. No DB-level `UNIQUE` constraint on `certificateNumber`.
- **Verify Code Generation (`configured.ts:259`):** `randomBytes(8).toString("base64url").replace(/[-_]/g, "").toUpperCase().slice(0, 10).padEnd(10, "X")`. `.toUpperCase()` collapses case, skewing distribution and reducing entropy (~47–51 bits). `tx.create(verificationsCol(db).doc(code))` throws `409 ALREADY_EXISTS` on collision instead of retrying, permanently sticking the request.
- **Approval Steps Storage:** Embedded array `steps: StepRuntimeState[]` + `pendingRecipientUids: string[]` on `certificateRequests/{id}` (not separate rows). Efficient for inbox (`array-contains` + `status`), but stale if approvers change mid-step.
- **Templates & Signatures Storage:** Templates in Firestore (`certificateTemplates/{id}`); signature images in Firebase Storage (`certificate-signatures/{collegeId}/...`) with public bearer token URLs. `configRoutes.ts:47` only checks `imageUrl.includes("/o/${prefix}")` without `startsWith("https://firebasestorage.googleapis.com/")`.
- **Immutability & Revocation:** Configured certificates freeze rendered HTML in `issuedCertificates/{id}/files/document` at issue time (immutable to later student/template edits). Revocation (`revokeIssued`, `configured.ts:386-416`) updates `issuedCertificates/{id}.revoked` and `certificateVerifications/{code}.revoked` in one transaction.
- **Firestore Rules (`firestore.rules:336-341`):** Only `certificateRequests` is explicitly matched (`allow read: if isStaff(collegeId); allow write: if false`). Other certificate/payment collections fall through to default deny (Admin SDK only).

### Query & Index Review

| Query | Filter / Order | Exists in `firestore.indexes.json`? | Recommended Index / Fix |
| :--- | :--- | :--- | :--- |
| Student My Requests (`service.ts:286`) | `requesterUid == uid` (in-memory sort) | Yes (`requesterUid, createdAt desc`) | Use `.orderBy("createdAt", "desc")` in query. |
| Approver Inbox (`service.ts:329`) | `pendingRecipientUids array-contains uid` AND `status == "IN_PROGRESS"` | Yes (`pendingRecipientUids, status, createdAt desc`) | Add `.orderBy("createdAt", "desc")` + pagination. |
| Issuance Queue (`service.ts:361`) | `pendingRecipientUids array-contains uid` AND `status == "PENDING_ISSUANCE"` | Yes (same index) | Support `onBehalfAll` query (`status == "PENDING_ISSUANCE"`). |
| Duplicate Check (`configured.ts:99`) | `studentId == id` AND `certificateTypeId == typeId` | **No** (single-field fallback) | Composite `(studentId, certificateTypeId)` + move into transaction. |
| Exam Cell Queue (`service.ts:281`) | `examCellTask.status == "PENDING"` | Single-field auto-index | Composite `(examCellTask.status, createdAt desc)`. |
| Register List (`configured.ts:366`) | `issuedCertificates` `orderBy("issuedAt", "desc").limit(3000)` | Single-field auto-index | Add cursor pagination (`startAfter`); 3000-doc fetch is heavy. |
| Payments List (`payments/route.ts:18`) | `payments` `where("status", "==", status)` | Single-field auto-index | Composite `(status, createdAt desc)` and `(createdAt desc)` with limit. |

---

## 6. CACHE PLAN

Currently **nothing** in the certificate backend is cached (every request hits Firestore directly; `useNavVisibility.ts:109-114` caches `view=exists` client-side for 2 min via React Query).

| Candidate | Safe to Cache? | Key Design | TTL | Invalidation Trigger | Risk |
| :--- | :--- | :--- | :--- | :--- | :--- |
| Certificate Types & Settings | Yes (per college) | `cert:config:{collegeId}` | 5 min | `saveType`, `deleteType`, `saveSettings` | Low |
| Templates & Signatures | Yes (per college) | `cert:tpl:{collegeId}:{tplId}` | 10 min | `saveTemplate`, `deleteTemplate` | Low |
| Public Verify (`/api/public/certificate-verify/[code]`) | **Short / Conditional** | `cert:verify:{code}` | 30s (or `no-store`) | `revokeIssued` must purge | **P0 if stale:** revoked cert must NEVER verify valid |
| Approver Inbox Counts | No (or ≤15s) | `cert:inbox:{collegeId}:{uid}` | 15s | Any `decide`/`submit`/`return` | Stale badge count |
| Issued Document HTML | Yes (immutable) | `cert:doc:{collegeId}:{issuedId}` | 1 hour | Never changes (revocation banner is separate) | Must still check auth on every read |

---

## 7. STATE MACHINE

### Request Status Transitions (`CertificateRequestStatus`)
- **Allowed:** `IN_PROGRESS` → `PENDING_ISSUANCE` | `RETURNED` | `REJECTED` | `CANCELLED`; `RETURNED` → `IN_PROGRESS` | `CANCELLED`; `PENDING_ISSUANCE` → `ISSUED` | `REJECTED`.
- **Loop / Cycle Analysis:**
  - `IN_PROGRESS` ↔ `RETURNED` (`returnToStudent` / `resubmitRequest`) has **no max-return limit**, allowing infinite bounce if an approver keeps returning.
  - `startBatch` (`configured.ts:461-525`) caps at 2000 students and chunks writes in batches of 400 (`inBatch >= 400`), but **lacks idempotency** if two College Office users click "Start" simultaneously (non-transactional `existing` check).
- **Stuck States:**
  1. **Exited approver (`RESIGNED`/`RETIRED`):** `resolveRecipientUids` does not filter `isFacultyExited` for `STUDENT_MENTOR`, `CLASS_INCHARGE`, or `USER`. Exited faculty are blocked by `readOnlyAccess.ts`, leaving the request permanently stuck unless `COLLEGE_ADMIN` (`onBehalfAll`) intervenes (`PRINCIPAL`/`VP` cannot override).
  2. **Reassigned approver:** `pendingRecipientUids` is snapshotted when the step starts. A newly appointed HOD/mentor/in-charge is absent from `pendingRecipientUids` and never sees the request in `listInbox`.
  3. **Verify code collision:** `tx.create(verificationsCol(db).doc(code))` fails with 409 and `reserveNumber` never clears `verificationCode`, permanently wedging issuance.

---

## 8. PERMISSION MATRIX (API LEVEL)

| Route | Role Check | Scope Check | IDOR / Gap | Match vs Spec? |
| :--- | :--- | :--- | :--- | :--- |
| `GET /api/college/certificate-requests` | `STUDENT` (mine/catalog) or `ANY_CERTIFICATE_ACTOR_ROLE` | `requesterUid == uid` / `pendingRecipientUids` | `listIssuanceQueue` ignores `onBehalfAll` (`service.ts:360`) | **MISMATCH** |
| `POST /api/college/certificate-requests` | `STUDENT` | `loadStudentByUid` | Detained student blocked by `readOnlyAccess.ts:85` despite `catalog` showing Apply | **MISMATCH** |
| `GET/PATCH /api/college/certificate-requests/[id]` | `ANY_CERTIFICATE_ACTOR_ROLE` | `getRequest` (`service.ts:367`) | `getRequest` ignores `onBehalfAll` -> 404 for College Admin | **MISMATCH** |
| `POST /api/college/certificate-requests/[id]/issue` | `ANY_CERTIFICATE_ACTOR_ROLE` (or `NO_DUE_ISSUER_ROLES`) | `canAct` (configured) | Legacy `NO_DUE` trusts client `certificateUrl` & `certificateNumber`; Principal "Working as HOD" gets 401 | **MISMATCH** |
| `GET /api/college/certificates` | `REGISTER_ROLES` (`PRINCIPAL, VP, COLLEGE_OFFICE, EXAM_CELL`) | `collegeId` | None | **MATCH** |
| `GET /api/college/certificates/[id]/document` | `ANY_CERTIFICATE_ACTOR_ROLE` | `REGISTER_ROLES` or `issuedByUid` or `requesterUid` | Principal "Working as HOD" gets `role="HOD"` -> 404 | **MISMATCH** |
| `POST /api/college/certificates/[id]/revoke` | `PRINCIPAL, VICE_PRINCIPAL` | `collegeId` | None | **MATCH** |
| `GET /api/college/certificate-config` | `SETUP_READ_ROLES` (`PRINCIPAL, VP, COLLEGE_OFFICE`) | `collegeId` | None (College Office read-only) | **MATCH** |
| `POST/PATCH/DELETE /api/college/certificate-config/*` | `PRINCIPAL, VICE_PRINCIPAL` | `collegeId` | `cleanSignatures` missing `https://firebasestorage.googleapis.com/` prefix check | **MATCH** (with P2 gap) |
| `POST /api/college/certificate-requests/batch` | `COLLEGE_OFFICE, PRINCIPAL, VP` | `collegeId` | None | **MATCH** |
| `GET /api/public/certificate-verify/[code]` | Public | `code` regex `^[A-Z0-9]{6,16}$` | **No rate limiting** | **PARTIAL** |
| `POST /api/college/payments/ccavenue/start` | `STUDENT` | `req.requesterUid == session.uid` | Allowed for detained students (`readOnlyAccess.ts:86`) | **MATCH** |
| `POST /api/public/ccavenue_response/[collegeId]` | Public (AES-128-CBC decrypted with college `workingKey`) | `merchant_param1 == collegeId`, `mer_amount == p.amount` | Settles `feePaid` on `CANCELLED`/`REJECTED` requests without `needsRefund: true` | **MISMATCH** |

---

## 9. EDGE CASE REGISTER

| Case | Handled? | Evidence | Fix |
| :--- | :--- | :--- | :--- |
| Detained student applies | **PARTIALLY** | `readOnlyAccess.ts:85-95` blocks POST, but `studentCatalog` (`configured.ts:41`) shows Apply | Mark blocked in `studentCatalog` for `DETAINED` students. |
| Exited (`RESIGNED`/`RETIRED`) approver | **NOT HANDLED** | `configStore.ts:30-45` doesn't filter exited faculty; `readOnlyAccess.ts` blocks them | Filter exited faculty in `resolveRecipientUids` + add Principal/VP override. |
| Reassigned HOD/mentor mid-request | **NOT HANDLED** | `pendingRecipientUids` is static until next step; `listInbox` misses new holder | Re-sync `pendingRecipientUids` or allow Principal/VP reassign. |
| Same person is HOD + Class In-Charge | **HANDLED** | `decideSequentialStep` / `decideParallelBranch` records each step independently | No change needed. |
| Template edited mid-request | **HANDLED** | `issuedDocumentDoc` freezes HTML at issue; `fields` snapshotted on request | No change needed. |
| Unicode / Telugu / apostrophes in PDF | **HANDLED** (configured) / **NOT HANDLED** (legacy) | `render.ts:55` uses `escapeHtml`; `certificateTemplate.ts:51-87` does NOT | Retire `certificateTemplate.ts` or add `escapeHtml`. |
| Fee refunded concurrently with issue | **NOT HANDLED** | `configured.ts:296-350` vs `refund/route.ts:54` | Re-check `feePaid` inside `issueConfigured` Transaction 2. |
| Payment completed after request cancelled/rejected | **NOT HANDLED** | `settle.ts:102-112` stamps `feePaid` on dead request | Check `req.status` in `settlePayment`; set `needsRefund: true` if `CANCELLED`/`REJECTED`. |
| Double-click submit (`onceOnly`) | **NOT HANDLED** | `configured.ts:98-127` non-transactional check-then-add | Use deterministic doc ID or guard doc in transaction. |

---

## 10. FALLBACK TABLE

| Failure | Current Behaviour | Desired Behaviour |
| :--- | :--- | :--- |
| PDF generation (`htmlToPdf.ts`) fails in browser | Toast error; request stays `ISSUED`, user can retry download | Same (HTML is frozen in Firestore), add "Print" fallback button. |
| `reserveNumber` succeeds, `buildDocument` or Tx2 fails | `reservedNumber` + `verificationCode` saved on request; retry reuses them | Same, plus retry loop if `verificationsCol` hits `ALREADY_EXISTS`. |
| CCAvenue callback never arrives | `cron/payment-status` sweeps every 15 min (3 min – 7 days old) via `PAYMENT_PROXY_URL` | Same; ensure `PAYMENT_PROXY_URL` and `CRON_SECRET` are configured in prod. |
| Notification (`notifyStudent` / `emitWorkflowNotification`) fails | `startBatch` catches and ignores; `decide`/`issue` throws after DB commit | Wrap post-commit notifications in `try/catch` so DB success isn't reported as 500. |

---

## 11. GAP TABLE

| ID | Area | Expected | Actual | Gap | Severity | Evidence (file:line) | Fix | Effort | Blocks release? |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **G-01** | DB / State | Paid certificate cannot be issued if fee was refunded | `issueConfigured` checks `feeReceiptNo` before `buildDocument` and does not re-check `feePaid` in Tx2; `refund` deletes `feePaid` | Race allows free issuance after refund | **P0** | `src/lib/certifications/configured.ts:296-350`, `src/app/api/college/payments/[id]/refund/route.ts:54` | Re-verify `current.feePaid` inside Tx2 | S | **Y** |
| **G-02** | Permission / DB | Every issued certificate recorded in Register + QR, HTML escaped | Legacy `NO_DUE` trusts client URL/number, skips Register/QR, `certificateTemplate.ts` has unescaped HTML | Forged URL/number + Stored XSS | **P0** | `src/app/api/college/certificate-requests/[id]/issue/route.ts:25-31`, `src/lib/pdf/certificateTemplate.ts:51-87` | Retire legacy `NO_DUE` issue path; escape HTML | M | **Y** |
| **G-03** | Permission / Storage | Uploaded certificate PDFs/attachments/signatures require auth | `storage.rules` has no rules; `storeUpload` creates public `?alt=media&token=` bearer URLs | Unauthenticated access to student/cert files | **P0** | `storage.rules:1-101`, `src/lib/certifications/uploadFile.ts` | Proxy downloads through auth API or short-lived signed URLs | M | **Y** |
| **G-04** | Permission | College Admin (`onBehalfAll`) can view/act/issue/upload any request | `getRequest`, `listIssuanceQueue`, and `upload/certificate-document` ignore `onBehalfAll` | 404/403 for College Admin | **P1** | `src/lib/certifications/service.ts:360-377`, `src/app/api/upload/certificate-document/route.ts:24` | Honour `user.onBehalfAll` in all 3 places | S | **N** |
| **G-05** | Permission | Principal/VP "Working as HOD" retains register/document access | `ANY_CERTIFICATE_ACTOR_ROLE` includes `HOD`, so `verifySession` resolves `user.role = "HOD"` | 404 on `readIssuedDocument`, 401 on legacy `issue` | **P1** | `src/lib/certifications/configured.ts:374`, `src/app/api/college/certificate-requests/[id]/issue/route.ts:25` | Check `user.heldRoles` / `realRole` instead of `user.role` alone | S | **N** |
| **G-06** | State / DB | `onceOnly` / open request submission is idempotent | `submitConfigured` and `submitRequest` use non-transactional query + `add()` | Concurrent POSTs create duplicate `onceOnly` requests | **P1** | `src/lib/certifications/configured.ts:98-127`, `src/lib/certifications/service.ts:50-73` | Use transaction + guard doc | M | **N** |
| **G-07** | State | Exited/reassigned approvers don't wedge requests | Exited faculty remain in `pendingRecipientUids`; reassigned HODs missing from `pendingRecipientUids`; no Principal/VP override | Permanent stuck requests | **P1** | `src/lib/certifications/configStore.ts:30-68`, `src/lib/certifications/service.ts:325-358` | Filter exited faculty, add Principal/VP override/reassign | M | **N** |
| **G-08** | State / Payment | Payment settling on `CANCELLED`/`REJECTED` request triggers refund flag | `settlePayment` stamps `feePaid` on `CANCELLED`/`REJECTED` requests | Money taken for dead request without `needsRefund` | **P1** | `src/lib/payments/settle.ts:102-112` | Check `req.status` in `settlePayment`; set `needsRefund: true` | S | **N** |
| **G-09** | Permission | Public verify endpoint rate-limited | `GET /api/public/certificate-verify/[code]` has no rate limit | Enumeration / scraping risk | **P1** | `src/app/api/public/certificate-verify/[code]/route.ts:10-31` | Add `checkRateLimit` | S | **N** |
| **G-10** | Permission / Edge | Detained student UI matches API (`readOnlyAccess.ts` blocks POST) | `studentCatalog` shows Apply enabled, POST returns 401 | Misleading UX for detained students | **P2** | `src/lib/auth/readOnlyAccess.ts:85-95`, `src/lib/certifications/configured.ts:41-65` | Block in `studentCatalog` for `DETAINED` | S | **N** |
| **G-11** | Permission | Signature URLs restricted to Firebase Storage origin | `cleanSignatures` only checks `.includes("/o/${prefix}")` | Arbitrary host URL accepted | **P2** | `src/lib/certifications/configRoutes.ts:47` | Require `startsWith("https://firebasestorage.googleapis.com/")` | S | **N** |
| **G-12** | DB / Index | Queries have matching composite indexes & pagination | Missing indexes for `(studentId, certificateTypeId)` and `(examCellTask.status, createdAt)`; Register loads 3000 docs | Slow queries / full scans at scale | **P2** | `firestore.indexes.json:1208-1234`, `src/lib/certifications/configured.ts:366` | Add composite indexes + cursor pagination | M | **N** |
| **G-13** | State | `returnToStudent` bounded; verify code collision retries | Infinite return/resubmit loop; `verificationsCol.create` 409 wedges `reserveNumber` | Stuck state on collision / abuse | **P2** | `src/lib/certifications/transitions.ts:348-432`, `configured.ts:281,335` | Retry `newCode()` on collision; cap returns | S | **N** |
| **G-14** | Prod / Lint | Clean ESLint & upload validation | 10 ESLint warnings (`set-state-in-effect`, `no-img-element`, unused var); `upload/certificates` checks MIME only | Spoofable PDF MIME; lint warnings | **P3** | `src/app/api/upload/certificates/route.ts:37`, `src/components/certifications/*.tsx` | Check `%PDF-` magic bytes; clean ESLint warnings | S | **N** |

---

## 12. PRE-RELEASE CHECKLIST

- **Blockers (Must fix before release):**
  - [ ] Fix `G-01`: Re-verify `feePaid` inside `issueConfigured` Transaction 2.
  - [ ] Fix `G-02`: Retire legacy `NO_DUE` issue path / escape HTML in `certificateTemplate.ts`.
  - [ ] Fix `G-03`: Replace public Firebase Storage bearer URLs with authenticated proxy or short-lived signed URLs.
- **Before release:**
  - [ ] Fix `G-04` (`onBehalfAll`), `G-05` ("Working as HOD"), `G-06` (transactional submit), `G-07` (exited/reassigned approvers), `G-08` (payment on cancelled request), `G-09` (verify rate limit).
  - [ ] Verify production env vars: `PAYMENT_CONFIG_SECRET` (≥32 chars), `PAYMENT_PROXY_URL` or `PAYMENT_STATIC_EGRESS=vercel`, `CRON_SECRET`, `APP_URL`.
- **After release:**
  - [ ] Add missing Firestore composite indexes (`(studentId, certificateTypeId)`, `(examCellTask.status, createdAt)`).
  - [ ] Add cursor pagination to `listRegister` and `payments GET`.

---

## 13. FIX ORDER & MANUAL TEST CASES

1. **Fix Order:** `G-01` → `G-02` → `G-03` → `G-04` & `G-05` → `G-06` → `G-07` → `G-08` → `G-09` → `G-10..G-14`.
2. **Manual Test Cases (P0/P1):**
   - **TC-01 (G-01):** Start `issueConfigured` for a paid certificate, concurrently POST `/api/college/payments/[id]/refund` (full refund); verify `issueConfigured` aborts with 409.
   - **TC-02 (G-02):** Attempt legacy `NO_DUE` issue with `<script>alert(1)</script>` in student name or arbitrary `certificateUrl`; verify rejected/escaped and Register + QR record created.
   - **TC-03 (G-03):** Open a certificate attachment/upload URL in an incognito browser; verify 401/403 (not public download).
   - **TC-04 (G-04/G-05):** As College Admin, open, decide, upload PDF, and issue a `USER`-assigned request; as Principal with `ACTIVE_HOD_DEPT_COOKIE` set, open `/api/college/certificates/[id]/document`.
   - **TC-05 (G-06):** Fire two concurrent `POST /api/college/certificate-requests` for a `onceOnly` type; verify only 1 request is created.
   - **TC-06 (G-08):** Start CCAvenue payment, cancel request, complete payment on CCAvenue; verify payment is marked `needsRefund: true`.

---

## 14. NOT VERIFIED

- **Live Firestore / Storage / CCAvenue Sandbox:** No live DB queries, no `EXPLAIN` (Firestore has no SQL `EXPLAIN`), no live CCAvenue checkout/refund calls, and no running app E2E (`npm run test:e2e`) were executed.
- **Automated Checks Run (Read-Only):**
  - `npx tsc --noEmit`: **Passed** (0 errors).
  - `npx vitest run src/lib/certifications src/lib/payments src/app/api/routeGuards.inventory.test.ts`: **9 test files passed, 75 tests passed** (0 failed, 0 skipped).
  - `npx eslint` on all certificate & payment directories: **0 errors, 10 warnings** (`react-hooks/set-state-in-effect`, `@next/next/no-img-element`, `@typescript-eslint/no-unused-vars`).
