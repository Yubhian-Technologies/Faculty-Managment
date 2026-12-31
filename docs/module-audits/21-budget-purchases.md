# Module 21: Budget & Purchases - Audit Report

**Owner:** Uday Sanjay (`udaysanjay`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Budget, indents, purchase clearance, budget in-charge, reports

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 77 |
| API routes | 47 |
| Firestore collections used | 34 |
| Test files | 8 |
| Tests passed / failed / skipped | 28 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `udaysanjay` | 34% | 9 |
| `GurunadaRao` | 27% | 23 |
| `PujyaNigama26` | 12% | 13 |
| `lakshmi-prasad-1` | 10% | 9 |
| `sivasubbu687-sys` | 9% | 6 |
| `rishikakarla` | 6% | 8 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/college-office/budget/[id]`](../../src/app/%28dashboard%29/college-office/budget/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/college-office/budget/new`](../../src/app/%28dashboard%29/college-office/budget/new/page.tsx) |  |  |  |  |
| [`/college-office/budget`](../../src/app/%28dashboard%29/college-office/budget/page.tsx) |  |  |  |  |
| [`/college-office/budget/report`](../../src/app/%28dashboard%29/college-office/budget/report/page.tsx) |  |  |  |  |
| [`/college-office/budget/requests/[id]`](../../src/app/%28dashboard%29/college-office/budget/requests/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/budget/[id]`](../../src/app/%28dashboard%29/exam-cell/budget/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/exam-cell/budget/new`](../../src/app/%28dashboard%29/exam-cell/budget/new/page.tsx) |  |  |  |  |
| [`/exam-cell/budget`](../../src/app/%28dashboard%29/exam-cell/budget/page.tsx) |  |  |  |  |
| [`/finance/audit`](../../src/app/%28dashboard%29/finance/audit/page.tsx) |  |  |  |  |
| [`/finance/browse/[locationId]/[collegeId]`](../../src/app/%28dashboard%29/finance/browse/%5BlocationId%5D/%5BcollegeId%5D/page.tsx) |  |  |  |  |
| [`/finance/browse/[locationId]`](../../src/app/%28dashboard%29/finance/browse/%5BlocationId%5D/page.tsx) |  |  |  |  |
| [`/finance/browse`](../../src/app/%28dashboard%29/finance/browse/page.tsx) |  |  |  |  |
| [`/finance/budget-approvals/new`](../../src/app/%28dashboard%29/finance/budget-approvals/new/page.tsx) |  |  |  |  |
| [`/finance/budget-approvals`](../../src/app/%28dashboard%29/finance/budget-approvals/page.tsx) |  |  |  |  |
| [`/finance/budget-cycles`](../../src/app/%28dashboard%29/finance/budget-cycles/page.tsx) |  |  |  |  |
| [`/finance/budget/[id]/revise`](../../src/app/%28dashboard%29/finance/budget/%5Bid%5D/revise/page.tsx) |  |  |  |  |
| [`/finance/budget/new`](../../src/app/%28dashboard%29/finance/budget/new/page.tsx) |  |  |  |  |
| [`/finance/budget`](../../src/app/%28dashboard%29/finance/budget/page.tsx) |  |  |  |  |
| [`/finance/budget/report`](../../src/app/%28dashboard%29/finance/budget/report/page.tsx) |  |  |  |  |
| [`/finance/expense-requests/new`](../../src/app/%28dashboard%29/finance/expense-requests/new/page.tsx) |  |  |  |  |
| [`/finance/expense-requests`](../../src/app/%28dashboard%29/finance/expense-requests/page.tsx) |  |  |  |  |
| [`/finance/indent-approvals`](../../src/app/%28dashboard%29/finance/indent-approvals/page.tsx) |  |  |  |  |
| [`/finance/payments/[id]/process`](../../src/app/%28dashboard%29/finance/payments/%5Bid%5D/process/page.tsx) |  |  |  |  |
| [`/finance/payments/new`](../../src/app/%28dashboard%29/finance/payments/new/page.tsx) |  |  |  |  |
| [`/finance/payments`](../../src/app/%28dashboard%29/finance/payments/page.tsx) |  |  |  |  |
| [`/finance/purchase-clearance`](../../src/app/%28dashboard%29/finance/purchase-clearance/page.tsx) |  |  |  |  |
| [`/finance/receipts/new`](../../src/app/%28dashboard%29/finance/receipts/new/page.tsx) |  |  |  |  |
| [`/finance/receipts`](../../src/app/%28dashboard%29/finance/receipts/page.tsx) |  |  |  |  |
| [`/finance/reports`](../../src/app/%28dashboard%29/finance/reports/page.tsx) |  |  |  |  |
| [`/hod/budget/[id]`](../../src/app/%28dashboard%29/hod/budget/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hod/budget/new`](../../src/app/%28dashboard%29/hod/budget/new/page.tsx) |  |  |  |  |
| [`/hod/budget`](../../src/app/%28dashboard%29/hod/budget/page.tsx) |  |  |  |  |
| [`/hod/indents/[id]`](../../src/app/%28dashboard%29/hod/indents/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hod/indents`](../../src/app/%28dashboard%29/hod/indents/page.tsx) |  |  |  |  |
| [`/hod/purchase-clearance/[id]`](../../src/app/%28dashboard%29/hod/purchase-clearance/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hod/purchase-clearance/new`](../../src/app/%28dashboard%29/hod/purchase-clearance/new/page.tsx) |  |  |  |  |
| [`/hod/purchase-clearance`](../../src/app/%28dashboard%29/hod/purchase-clearance/page.tsx) |  |  |  |  |
| [`/hostel/budget/[id]`](../../src/app/%28dashboard%29/hostel/budget/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/hostel/budget/new`](../../src/app/%28dashboard%29/hostel/budget/new/page.tsx) |  |  |  |  |
| [`/hostel/budget`](../../src/app/%28dashboard%29/hostel/budget/page.tsx) |  |  |  |  |
| [`/library/budget/[id]`](../../src/app/%28dashboard%29/library/budget/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/library/budget/new`](../../src/app/%28dashboard%29/library/budget/new/page.tsx) |  |  |  |  |
| [`/library/budget`](../../src/app/%28dashboard%29/library/budget/page.tsx) |  |  |  |  |
| [`/management/budget/[collegeId]`](../../src/app/%28dashboard%29/management/budget/%5BcollegeId%5D/page.tsx) |  |  |  |  |
| [`/management/budget`](../../src/app/%28dashboard%29/management/budget/page.tsx) |  |  |  |  |
| [`/management/emergency-indents`](../../src/app/%28dashboard%29/management/emergency-indents/page.tsx) |  |  |  |  |
| [`/management/indents`](../../src/app/%28dashboard%29/management/indents/page.tsx) |  |  |  |  |
| [`/panel/budget/[id]`](../../src/app/%28dashboard%29/panel/budget/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/panel/budget`](../../src/app/%28dashboard%29/panel/budget/page.tsx) |  |  |  |  |
| [`/pd/budget/[id]`](../../src/app/%28dashboard%29/pd/budget/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/pd/budget/new`](../../src/app/%28dashboard%29/pd/budget/new/page.tsx) |  |  |  |  |
| [`/pd/budget`](../../src/app/%28dashboard%29/pd/budget/page.tsx) |  |  |  |  |
| [`/placement-dept/budget/[id]`](../../src/app/%28dashboard%29/placement-dept/budget/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/placement-dept/budget/new`](../../src/app/%28dashboard%29/placement-dept/budget/new/page.tsx) |  |  |  |  |
| [`/placement-dept/budget`](../../src/app/%28dashboard%29/placement-dept/budget/page.tsx) |  |  |  |  |
| [`/principal/budget/[id]/edit`](../../src/app/%28dashboard%29/principal/budget/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/principal/budget/[id]`](../../src/app/%28dashboard%29/principal/budget/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/principal/budget/new`](../../src/app/%28dashboard%29/principal/budget/new/page.tsx) |  |  |  |  |
| [`/principal/budget`](../../src/app/%28dashboard%29/principal/budget/page.tsx) |  |  |  |  |
| [`/principal/budget/report`](../../src/app/%28dashboard%29/principal/budget/report/page.tsx) |  |  |  |  |
| [`/principal/indents/[id]`](../../src/app/%28dashboard%29/principal/indents/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/principal/indents`](../../src/app/%28dashboard%29/principal/indents/page.tsx) |  |  |  |  |
| [`/principal/purchase-clearance/[id]`](../../src/app/%28dashboard%29/principal/purchase-clearance/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/principal/purchase-clearance`](../../src/app/%28dashboard%29/principal/purchase-clearance/page.tsx) |  |  |  |  |
| [`/purchase/browse/[locationId]/[collegeId]`](../../src/app/%28dashboard%29/purchase/browse/%5BlocationId%5D/%5BcollegeId%5D/page.tsx) |  |  |  |  |
| [`/purchase/browse/[locationId]`](../../src/app/%28dashboard%29/purchase/browse/%5BlocationId%5D/page.tsx) |  |  |  |  |
| [`/purchase/browse`](../../src/app/%28dashboard%29/purchase/browse/page.tsx) |  |  |  |  |
| [`/purchase/by-category`](../../src/app/%28dashboard%29/purchase/by-category/page.tsx) |  |  |  |  |
| [`/purchase/by-type`](../../src/app/%28dashboard%29/purchase/by-type/page.tsx) |  |  |  |  |
| [`/purchase/clearance/[id]`](../../src/app/%28dashboard%29/purchase/clearance/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/purchase/indents/[id]`](../../src/app/%28dashboard%29/purchase/indents/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/purchase/indents`](../../src/app/%28dashboard%29/purchase/indents/page.tsx) |  |  |  |  |
| [`/purchase/latest`](../../src/app/%28dashboard%29/purchase/latest/page.tsx) |  |  |  |  |
| [`/purchase/pending`](../../src/app/%28dashboard%29/purchase/pending/page.tsx) |  |  |  |  |
| [`/r-and-d/budget/[id]`](../../src/app/%28dashboard%29/r-and-d/budget/%5Bid%5D/page.tsx) |  |  |  |  |
| [`/r-and-d/budget/new`](../../src/app/%28dashboard%29/r-and-d/budget/new/page.tsx) |  |  |  |  |
| [`/r-and-d/budget`](../../src/app/%28dashboard%29/r-and-d/budget/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/budget-cycles/[id]/office-share` | POST |  |  |  |  |
| `/api/college/budget-cycles/[id]` | GET PATCH |  |  |  |  |
| `/api/college/budget-cycles` | GET POST |  |  |  |  |
| `/api/college/budget-requests/[id]/incharge-candidates` | GET |  |  |  |  |
| `/api/college/budget-requests/[id]` | GET PATCH |  |  |  |  |
| `/api/college/budget-requests/[id]/suggestions` | GET |  |  |  |  |
| `/api/college/budget-requests/consolidated` | GET |  |  |  |  |
| `/api/college/budget-requests` | GET POST |  |  |  |  |
| `/api/college/budget-requests/submit-to-finance` | POST |  |  |  |  |
| `/api/college/budget-requests/suggestions` | GET |  |  |  |  |
| `/api/college/budget-salary-hikes` | GET PUT |  |  |  |  |
| `/api/college/finance-audit-logs` | GET |  |  |  |  |
| `/api/college/finance-budget-requests/[id]` | PATCH |  |  |  |  |
| `/api/college/finance-budget-requests` | GET POST |  |  |  |  |
| `/api/college/finance-budgets/[id]` | PATCH |  |  |  |  |
| `/api/college/finance-budgets` | GET |  |  |  |  |
| `/api/college/finance-expense-requests/[id]` | PATCH |  |  |  |  |
| `/api/college/finance-expense-requests` | GET POST |  |  |  |  |
| `/api/college/finance-payments/[id]` | PATCH |  |  |  |  |
| `/api/college/finance-payments` | GET POST |  |  |  |  |
| `/api/college/finance-purchase-clearance/[id]` | PATCH |  |  |  |  |
| `/api/college/finance-purchase-clearance` | GET POST |  |  |  |  |
| `/api/college/finance-receipts/[id]` | PATCH |  |  |  |  |
| `/api/college/finance-receipts` | GET POST |  |  |  |  |
| `/api/college/finance-reports` | GET |  |  |  |  |
| `/api/college/financial-years` | GET POST DELETE |  |  |  |  |
| `/api/college/indent-requests/[id]` | GET PATCH |  |  |  |  |
| `/api/college/indent-requests/approved-items` | GET |  |  |  |  |
| `/api/college/indent-requests` | GET POST |  |  |  |  |
| `/api/college/payments/[id]/check` | POST |  |  |  |  |
| `/api/college/payments/[id]/receipt` | GET |  |  |  |  |
| `/api/college/payments/[id]/refund` | POST |  |  |  |  |
| `/api/college/payments/colleges` | GET |  |  |  |  |
| `/api/college/payments/my/[id]/check` | POST |  |  |  |  |
| `/api/college/payments/my/[id]/receipt` | GET |  |  |  |  |
| `/api/college/payments/my` | GET |  |  |  |  |
| `/api/college/payments` | GET |  |  |  |  |
| `/api/college/payments/settings` | GET PUT |  |  |  |  |
| `/api/finance/budget-requests/overview` | GET |  |  |  |  |
| `/api/management/emergency-budget-requests/[id]` | PATCH |  |  |  |  |
| `/api/management/emergency-budget-requests` | GET |  |  |  |  |
| `/api/purchase/indents/overview` | GET |  |  |  |  |
| `/api/upload/budget-report` | POST |  |  |  |  |
| `/api/upload/finance-receipt` | POST |  |  |  |  |
| `/api/upload/indent-gate-pass` | POST |  |  |  |  |
| `/api/upload/indent-receipt` | POST |  |  |  |  |
| `/api/upload/purchase-grn` | POST |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `auditLogs` |  |  |  |
| `budgetCycles` |  |  |  |
| `budgetRequests` |  |  |  |
| `budgetSalaryHikes` |  |  |  |
| `certificateRequests` |  |  |  |
| `certificateVerifications` |  |  |  |
| `colleges` |  |  |  |
| `departments` |  |  |  |
| `employeePay` |  |  |  |
| `examNotifications` |  |  |  |
| `examRegistrations` |  |  |  |
| `facultyMembers` |  |  |  |
| `feeReceipts` |  |  |  |
| `financeAuditLogs` |  |  |  |
| `financeBudgetRequests` |  |  |  |
| `financeBudgets` |  |  |  |
| `financeExpenseRequests` |  |  |  |
| `financePayments` |  |  |  |
| `financePurchaseClearance` |  |  |  |
| `financeReceipts` |  |  |  |
| `financialYears` |  |  |  |
| `indentQuotaGuards` |  |  |  |
| `indentRequests` |  |  |  |
| `issuedCertificates` |  |  |  |
| `locations` |  |  |  |
| `notifications` |  |  |  |
| `paymentSettings` |  |  |  |
| `payments` |  |  |  |
| `salaryStructures` |  |  |  |
| `settings` |  |  |  |
| `studentFees` |  |  |  |
| `students` |  |  |  |
| `systemUsers` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/api/college/finance-expense-requests/[id]/decideOnce.route.test.ts` | 3 | 0 | 0 |
| `src/lib/budget/budget.test.ts` | 4 | 0 | 0 |
| `src/lib/budget/budgetBatchFlow.test.ts` | 1 | 0 | 0 |
| `src/lib/budget/consolidatedUnits.test.ts` | 2 | 0 | 0 |
| `src/lib/budget/ensureCycleStubs.test.ts` | 3 | 0 | 0 |
| `src/lib/budget/incharge.test.ts` | 6 | 0 | 0 |
| `src/lib/budget/indent.test.ts` | 6 | 0 | 0 |
| `src/lib/budget/officeConsolidatedAndHike.test.ts` | 3 | 0 | 0 |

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
