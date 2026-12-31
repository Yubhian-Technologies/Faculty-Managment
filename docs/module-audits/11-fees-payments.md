# Module 11: Fees & Payments - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Fees, concessions, fee permissions, online payments, receipts

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 19 |
| API routes | 34 |
| Firestore collections used | 35 |
| Test files | 11 |
| Tests passed / failed / skipped | 84 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 83% | 44 |
| `GurunadaRao` | 7% | 8 |
| `PujyaNigama26` | 3% | 2 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/accounts/fees`](../../src/app/%28dashboard%29/accounts/fees/page.tsx) |  |  |  |  |
| [`/accounts/payments`](../../src/app/%28dashboard%29/accounts/payments/page.tsx) |  |  |  |  |
| [`/college-office/fees/concessions`](../../src/app/%28dashboard%29/college-office/fees/concessions/page.tsx) |  |  |  |  |
| [`/college-office/fees`](../../src/app/%28dashboard%29/college-office/fees/page.tsx) |  |  |  |  |
| [`/college-office/fees/permissions`](../../src/app/%28dashboard%29/college-office/fees/permissions/page.tsx) |  |  |  |  |
| [`/exam-cell/exam-fees/[id]`](../../src/app/%28dashboard%29/exam-cell/exam-fees/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/exam-fees`](../../src/app/%28dashboard%29/exam-cell/exam-fees/page.tsx) |  |  |  |  |
| [`/hod/fee-permissions`](../../src/app/%28dashboard%29/hod/fee-permissions/page.tsx) |  |  |  |  |
| [`/hod/fees`](../../src/app/%28dashboard%29/hod/fees/page.tsx) |  |  |  |  |
| [`/management/fee-concessions`](../../src/app/%28dashboard%29/management/fee-concessions/page.tsx) |  |  |  |  |
| [`/panel/fees`](../../src/app/%28dashboard%29/panel/fees/page.tsx) |  |  |  |  |
| [`/principal/fee-permissions`](../../src/app/%28dashboard%29/principal/fee-permissions/page.tsx) |  |  |  |  |
| [`/principal/fees`](../../src/app/%28dashboard%29/principal/fees/page.tsx) |  |  |  |  |
| [`/student/exam-fees`](../../src/app/%28dashboard%29/student/exam-fees/page.tsx) |  |  |  |  |
| [`/student/fee-notifications`](../../src/app/%28dashboard%29/student/fee-notifications/page.tsx) |  |  |  |  |
| [`/student/fees`](../../src/app/%28dashboard%29/student/fees/page.tsx) |  |  |  |  |
| [`/student/payments/[id]`](../../src/app/%28dashboard%29/student/payments/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/student/payments`](../../src/app/%28dashboard%29/student/payments/page.tsx) |  |  |  |  |
| [`/pay/[collegeId]/[orderId]`](../../src/app/pay/%5BcollegeId%5D/%5BorderId%5D/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/admin/settings/exam-fee/[collegeId]` | GET PUT |  |  |  |  |
| `/api/college/exam-fees/notifications/[id]` | GET PATCH DELETE |  |  |  |  |
| `/api/college/exam-fees/notifications/[id]/students` | POST |  |  |  |  |
| `/api/college/exam-fees/notifications` | GET POST |  |  |  |  |
| `/api/college/exam-fees/options` | GET |  |  |  |  |
| `/api/college/fees/accounts/[id]` | GET |  |  |  |  |
| `/api/college/fees/accounts` | GET |  |  |  |  |
| `/api/college/fees/bank-accounts` | GET POST |  |  |  |  |
| `/api/college/fees/colleges` | GET |  |  |  |  |
| `/api/college/fees/concession-requests/[id]` | POST |  |  |  |  |
| `/api/college/fees/concession-requests` | GET POST |  |  |  |  |
| `/api/college/fees/counter-payment` | GET POST |  |  |  |  |
| `/api/college/fees/heads` | GET POST |  |  |  |  |
| `/api/college/fees/import/debit-notes` | POST |  |  |  |  |
| `/api/college/fees/import/receipts` | POST |  |  |  |  |
| `/api/college/fees/options` | GET |  |  |  |  |
| `/api/college/fees/permissions/[id]` | PATCH |  |  |  |  |
| `/api/college/fees/permissions` | GET POST |  |  |  |  |
| `/api/college/fees/permissions/student` | GET |  |  |  |  |
| `/api/college/fees/permissions/students` | GET |  |  |  |  |
| `/api/college/fees/raise` | POST |  |  |  |  |
| `/api/college/fees/receipts/[id]/cancel` | POST |  |  |  |  |
| `/api/college/fees/receipts` | GET POST |  |  |  |  |
| `/api/college/fees/settings` | GET PUT |  |  |  |  |
| `/api/college/fees/structures` | GET POST DELETE |  |  |  |  |
| `/api/college/payments/ccavenue/start` | POST |  |  |  |  |
| `/api/college/student/me/exam-fees` | GET |  |  |  |  |
| `/api/college/student/me/fees` | GET |  |  |  |  |
| `/api/cron/payment-status` | POST |  |  |  |  |
| `/api/management/fee-concessions/[collegeId]/[id]` | POST |  |  |  |  |
| `/api/management/fee-concessions` | GET |  |  |  |  |
| `/api/public/ccavenue_response/[collegeId]/exam` | POST |  |  |  |  |
| `/api/public/ccavenue_response/[collegeId]` | POST |  |  |  |  |
| `/api/public/fee-pay/[collegeId]/[orderId]` | GET |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `academicSessions` |  |  |  |
| `auditLogs` |  |  |  |
| `certificateRequests` |  |  |  |
| `certificateVerifications` |  |  |  |
| `colleges` |  |  |  |
| `courses` |  |  |  |
| `departments` |  |  |  |
| `examNotifications` |  |  |  |
| `examRegistrations` |  |  |  |
| `examResultRules` |  |  |  |
| `feeBankAccounts` |  |  |  |
| `feeConcessionRequests` |  |  |  |
| `feeGovtCredits` |  |  |  |
| `feeHeads` |  |  |  |
| `feePermissions` |  |  |  |
| `feeReceipts` |  |  |  |
| `feeSettings` |  |  |  |
| `feeStructures` |  |  |  |
| `issuedCertificates` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `notifications` |  |  |  |
| `openElectiveEnrollments` |  |  |  |
| `paymentSettings` |  |  |  |
| `payments` |  |  |  |
| `sections` |  |  |  |
| `semesterResultBatches` |  |  |  |
| `semesterResults` |  |  |  |
| `settings` |  |  |  |
| `studentFees` |  |  |  |
| `students` |  |  |  |
| `subjects` |  |  |  |
| `systemUsers` |  |  |  |
| `teachingAssignments` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/lib/fees/accountsOverview.test.ts` | 1 | 0 | 0 |
| `src/lib/fees/classLine.test.ts` | 1 | 0 | 0 |
| `src/lib/fees/counterPay.test.ts` | 6 | 0 | 0 |
| `src/lib/fees/feeFlow.test.ts` | 9 | 0 | 0 |
| `src/lib/fees/importPrevious.test.ts` | 6 | 0 | 0 |
| `src/lib/fees/permission.test.ts` | 9 | 0 | 0 |
| `src/lib/fees/rules.test.ts` | 17 | 0 | 0 |
| `src/lib/payments/ccavenueApi.test.ts` | 9 | 0 | 0 |
| `src/lib/payments/liveCheck.test.ts` | 3 | 0 | 0 |
| `src/lib/payments/payments.test.ts` | 20 | 0 | 0 |
| `src/lib/payments/receiptNumber.test.ts` | 3 | 0 | 0 |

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
