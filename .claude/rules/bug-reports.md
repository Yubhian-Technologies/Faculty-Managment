---
paths:
  - src/lib/bugReports/**
  - src/app/api/bug-reports/**
  - src/components/bugReports/**
  - src/app/(dashboard)/reports/**
---

# Bug Reports: reply on Resolve, reporter feedback

- **Flow:** anyone signed in raises a report (title, page, description, screenshot) at `/reports`; the Super Admin moves it Pending -> In Progress / Resolved (`PATCH /api/bug-reports/[id]`, never back to Pending). Stored platform-wide in `bugReports/{id}` with a `history` of every step.
- **Resolve needs a reply** (`statusUpdateSchema`: Resolved requires `remark` >= 5 characters): saved as `resolution` {reply, at, byUid, byName}, shown to the reporter as "Reply from <name>", and sent as the `BUG_REPORT_RESOLVED` notification linking `/reports?report=<id>` (opens that report). A login with no college has no inbox; they still see it on the page.
- **Feedback** (`POST /api/bug-reports/[id]/feedback`, reporter only, `feedbackSchema`): Fixed yes / no, a rating 1-5 (`FEEDBACK_RATING_LABELS`), a comment (required when not fixed). Once per resolution (`needsFeedback`: Resolved + no `feedback`; reports resolved before feedback existed are asked too; the form sits at the bottom, under the Conversation); saved as `feedback` + a FEEDBACK history entry. **Not fixed reopens** the report (In Progress, `resolvedAt` cleared). Resolving again clears `feedback` (the old answer stays in history).
- **No reply thread:** the reporter answers only through the feedback form (its comment). The Super Admin's Resolve message shows in the History (and the notification). A reply thread was tried and removed on 30/12/2026; replies saved then (`messages` on a few reports) are left in place, unread.
- No stored report is rewritten.
- UI: the reporter's list shows a "waiting for your feedback" strip + "Feedback Needed" label; every list row shows "Fixed / Not Fixed · n/5" once answered (the Super Admin sees it in All Reports). Tests `lib/bugReports/rules.test.ts`.
