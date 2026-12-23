---
paths:
  - "src/app/api/college/accounts/overview/**"
  - "src/lib/fees/accountsOverview*"
---

# Accounts Dashboard (`/accounts`)

- Every college of the Accounts login's location (Super Admin: all) in one read-only view, `GET /api/college/accounts/overview` (`lib/fees/accountsOverview.ts`, 5 min cache, `?fresh=1`): number cards (Total Fee, Collected, Balance, Overdue, FR from Government released / pending, Collected Today) summed over the colleges; Waiting for You (event requests to decide - `listInbox` per college, payroll SUBMITTED / APPROVED this month, online payments to refund or not completed in 7 days, offer letters to send); Fees by College (each college's figures from `feeDashboardFor` - same as its Fee Dashboard; "Fees not raised" when none); Payroll this month per college (`payrollRuns/{YYYY-MM}` status, employees, net, paid on); online fee payments in the last 7 days. Links carry `?collegeId=`, which the Fees / Payments / Payroll college pickers now honour (only for a college of theirs).
