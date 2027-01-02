# Module 20: Payroll - Audit Report

**Owner:** Rishi (`rishikakarla`)  
**Backup:** GurunadaRao (`GurunadaRao`)  
**Includes:** Salary structures, payroll, payslips, monthly attendance, pay and promotions

| Status | Audit date | Audited by | Branch / commit |
|---|---|---|---|
| Not started / In progress / Done |  |  |  |

## 1. Summary of the Module

| Item | Count |
|---|---|
| Screens | 11 |
| API routes | 27 |
| Firestore collections used | 21 |
| Test files | 10 |
| Tests passed / failed / skipped | 415 / 0 / 0 |

## 2. Contribution

| GitHub user | Share | Commits |
|---|---|---|
| `rishikakarla` | 53% | 28 |
| `GurunadaRao` | 23% | 14 |
| `PujyaNigama26` | 12% | 7 |
| `udaysanjay` | 6% | 5 |
| `lakshmi-prasad-1` | 5% | 5 |

## 3. Screens

| Screen | Opens | Add / edit / delete | Right role only | Notes |
|---|---|---|---|---|
| [`/accounts/payroll`](../../src/app/%28dashboard%29/accounts/payroll/page.tsx) |  |  |  |  |
| [`/accounts/salary-structures/[id]/edit`](../../src/app/%28dashboard%29/accounts/salary-structures/%5Bid%5D/edit/page.tsx) |  |  |  |  |
| [`/accounts/salary-structures/new`](../../src/app/%28dashboard%29/accounts/salary-structures/new/page.tsx) |  |  |  |  |
| [`/accounts/salary-structures`](../../src/app/%28dashboard%29/accounts/salary-structures/page.tsx) |  |  |  |  |
| [`/college-office/faculty-monthly-attendance`](../../src/app/%28dashboard%29/college-office/faculty-monthly-attendance/page.tsx) |  |  |  |  |
| [`/college-office/faculty/[id]/promotion-salary`](../../src/app/%28dashboard%29/college-office/faculty/%5Bid%5D/promotion-salary/page.tsx) |  |  |  |  |
| [`/college-office/payroll`](../../src/app/%28dashboard%29/college-office/payroll/page.tsx) |  |  |  |  |
| [`/college-office/staff/[uid]/promotion-salary`](../../src/app/%28dashboard%29/college-office/staff/%5Buid%5D/promotion-salary/page.tsx) |  |  |  |  |
| [`/payslips`](../../src/app/%28dashboard%29/payslips/page.tsx) |  |  |  |  |
| [`/principal/payroll`](../../src/app/%28dashboard%29/principal/payroll/page.tsx) |  |  |  |  |
| [`/principal/promotions`](../../src/app/%28dashboard%29/principal/promotions/page.tsx) |  |  |  |  |

## 4. API Routes

| Route | Methods | Role guard | Input checked | Data scoped to college / department | Notes |
|---|---|---|---|---|---|
| `/api/college/faculty-monthly-attendance` | GET POST |  |  |  |  |
| `/api/college/faculty/[id]/promotion-salary` | PATCH |  |  |  |  |
| `/api/college/payroll/advances/[id]` | PATCH |  |  |  |  |
| `/api/college/payroll/advances/import` | POST |  |  |  |  |
| `/api/college/payroll/advances` | GET POST |  |  |  |  |
| `/api/college/payroll/my/[month]` | GET |  |  |  |  |
| `/api/college/payroll/my` | GET |  |  |  |  |
| `/api/college/payroll/my/tax` | GET |  |  |  |  |
| `/api/college/payroll/parse-excel` | POST |  |  |  |  |
| `/api/college/payroll/pay/[employeeKey]` | GET PUT |  |  |  |  |
| `/api/college/payroll/pay/import` | POST |  |  |  |  |
| `/api/college/payroll/pay` | GET |  |  |  |  |
| `/api/college/payroll/reports/annual` | GET |  |  |  |  |
| `/api/college/payroll/runs/[month]/deductions-import` | POST |  |  |  |  |
| `/api/college/payroll/runs/[month]/lines/[employeeKey]` | PATCH |  |  |  |  |
| `/api/college/payroll/runs/[month]/payslip/[employeeKey]` | GET |  |  |  |  |
| `/api/college/payroll/runs/[month]/recalculate` | POST |  |  |  |  |
| `/api/college/payroll/runs/[month]` | GET POST DELETE |  |  |  |  |
| `/api/college/payroll/runs` | GET POST |  |  |  |  |
| `/api/college/payroll/settings` | GET PUT |  |  |  |  |
| `/api/college/payroll/tax/import` | POST |  |  |  |  |
| `/api/college/payroll/tax/profiles/[employeeKey]` | PUT |  |  |  |  |
| `/api/college/payroll/tax/profiles` | GET |  |  |  |  |
| `/api/college/payroll/tax/rules` | GET PUT |  |  |  |  |
| `/api/college/payroll/tax/statement/[employeeKey]` | GET |  |  |  |  |
| `/api/college/salary-structures` | GET POST PATCH DELETE |  |  |  |  |
| `/api/college/users/[uid]/promotion-salary` | GET PATCH |  |  |  |  |

## 5. Data

Collections named in this module's routes and the library files they import directly. The list can miss deeper imports.

| Collection | Records checked | Wrong / orphan records | Notes |
|---|---|---|---|
| `attendanceRecords` |  |  |  |
| `auditLogs` |  |  |  |
| `colleges` |  |  |  |
| `designations` |  |  |  |
| `employeePay` |  |  |  |
| `facultyMembers` |  |  |  |
| `leaveRequests` |  |  |  |
| `lines` |  |  |  |
| `locationUsers` |  |  |  |
| `locations` |  |  |  |
| `officeAttendanceUploads` |  |  |  |
| `payrollLedger` |  |  |  |
| `payrollRuns` |  |  |  |
| `payrollSettings` |  |  |  |
| `payrollTaxProfiles` |  |  |  |
| `payrollTaxRules` |  |  |  |
| `salaryAdvances` |  |  |  |
| `salaryStructures` |  |  |  |
| `settings` |  |  |  |
| `supportingStaff` |  |  |  |
| `users` |  |  |  |

## 6. Automated Tests

| Test file | Passed | Failed | Skipped |
|---|---|---|---|
| `src/app/(dashboard)/college-office/faculty-monthly-attendance/leaveEntries.test.ts` | 1 | 0 | 0 |
| `src/lib/payroll/advance.test.ts` | 6 | 0 | 0 |
| `src/lib/payroll/calc.test.ts` | 377 | 0 | 0 |
| `src/lib/payroll/lop.test.ts` | 7 | 0 | 0 |
| `src/lib/payroll/monthlyDeductions.test.ts` | 3 | 0 | 0 |
| `src/lib/payroll/pay.test.ts` | 6 | 0 | 0 |
| `src/lib/payroll/payslip.test.ts` | 4 | 0 | 0 |
| `src/lib/payroll/runFlow.test.ts` | 2 | 0 | 0 |
| `src/lib/payroll/tax.test.ts` | 8 | 0 | 0 |
| `src/lib/payroll/taxFlow.test.ts` | 1 | 0 | 0 |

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
