---
paths:
  - "src/lib/leave/applicationRules*.ts"
  - "src/app/api/leave/applications/**"
  - "src/components/leave/LeaveApplyForm.tsx"
---

# Limits on a leave application (every college, no switch)

- Earned Leave: at least 3 working days per request. Casual Leave: at most 3 at a time; back-to-back CL requests count together.
- Casual Leave is never joined to another leave, "Other" included. "Joined" = no working half day between them (Sundays and holidays don't separate). On Duty and the late check-in CL deduction are ignored.
- `lib/leave/applicationRules.ts` (pure); enforced in `applications` POST (and again inside `createLeaveRequestOnce`) and in `[id]` EDIT. The apply form shows the day limits; the joining rule is the server's message.
- A college's own "Max consecutive days" (Leave Policy) still applies on top.
