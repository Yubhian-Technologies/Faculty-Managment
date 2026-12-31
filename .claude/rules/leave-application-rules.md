---
paths:
  - "src/lib/leave/applicationRules*.ts"
  - "src/app/api/leave/applications/**"
  - "src/components/leave/LeaveApplyForm.tsx"
---

# Limits on a leave application (every college, no switch)

- Sick Leave may start up to 3 days back (`backdate.ts`); a back-dated one can be decided for 3 days after applying (`expiry.lastDecisionDay`), needs substitutes only from today, and is refused for a past whole day with a check-in. Every other type starts today or later.
- A range with no working day is refused. A period in a waiting class adjustment can't also be given a substitute (`adjustmentClash.ts`); someone on leave can't hand a period over, and an accepted adjustment can't be cancelled once the taker's leave names a substitute for it.
- Cancel / revoke of a leave under way keeps it APPROVED, cut to the last day taken (today counts from 1 PM), and returns only the rest (`partialCancel.ts`, `shortenApprovedLeave.ts`, field `shortened`).
- Full-day leave (On Duty included) blocks posting class attendance for that date (`onLeavePosting.ts`).
- `api/cron/leave-daily` (Cloud Function `leaveDailySweep`, deploy by hand): reminds approvers the day before and on the last decision day, expires requests, closes missed check-outs and unanswered adjustments (`dailySweep.ts`).

- Earned Leave: at least 3 working days per request. Casual Leave: at most 3 at a time; back-to-back CL requests count together.
- Casual Leave is never joined to another leave, "Other" included. "Joined" = no working half day between them (Sundays and holidays don't separate). On Duty and the late check-in CL deduction are ignored.
- `lib/leave/applicationRules.ts` (pure); enforced in `applications` POST (and again inside `createLeaveRequestOnce`) and in `[id]` EDIT. The apply form shows the day limits; the joining rule is the server's message.
- A college's own "Max consecutive days" (Leave Policy) still applies on top.
- Editing a waiting request never changes its dates or half-day choice (`leaveDatesChanged`, `editability.ts`): the form locks them and the `[id]` EDIT refuses 400. Different dates = Cancel and apply again; extra dates = a new request.
