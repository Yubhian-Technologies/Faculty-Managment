---
paths:
  - src/lib/alerts/**
  - src/app/api/cron/attendance-not-posted/**
---

# Timed alerts (the 15-minute job)

- **Run:** `functions/src/index.ts` `attendanceNotPostedSweep` (every 15 minutes IST) -> `POST /api/cron/attendance-not-posted` (Bearer `CRON_SECRET`) -> `runTimedAlerts` (`lib/alerts/timedAlertsServer.ts`), every college, one failing college does not stop the others (500 + `failed` so the scheduler retries; every alert is idempotent). Only 07:00 - 20:00 IST. `TIMED_ALERTS=off` turns them off. The "attendance not posted" sweep in the same route (`runNotPostedSweep`) stays paused for cost.
- **What** (rules pure in `lib/alerts/timedAlerts.ts`):
  1. `CLASS_STARTING_SOON` - a substitute period in force (`getSubstitutionEntries`, the shared pool; not a co-faculty period) or an ACCEPTED adjustment / swap leg starting from 5 minutes ago to 20 minutes ahead -> the person taking it.
  2. `ADJUSTMENT_NOT_ACCEPTED_SOON` - a PENDING adjustment / swap whose first period is within 45 minutes -> the colleague (accept or decline), the requester (teach it or arrange someone) and the HOD of its departments (`getDepartmentHeadUids`).
  3. `LEAVE_PENDING_STARTS_TOMORROW` - 16:00 - 16:45 IST: a leave still waiting (`UNDECIDED_LEAVE_STATUSES`) whose `fromDate` is tomorrow -> who decides it now (`approverTierOf`: unit head on `unitRoute`, the department's HOD, Principal, VP; waiting for substitutes / Management = nobody). Never the applicant themselves.
  4. `CHECK_OUT_REMINDER` - from 15 to 60 minutes after the End Time: today's attendance records (PRESENT / HALF_DAY) with a check-in and no check-out -> the person (a unit member on their unit's End Time, `personEndTime`, inside the college's window).
- **Once each:** written with `emitWorkflowNotification` (not actionable) under a fixed dedupe key (`timed_soon_{faculty}_{date}_{slot}_{period}`, `timed_nack_{faculty|hod_{adj}_{uid}}`, `timed_leave_{uid}_{leave}`, `timed_checkout_{uid}_{date}`), so a later run is a no-op and the push goes out only when it is new (`lib/push`). 1 and 2 are `URGENT_TYPES` (come in quiet hours, high urgency).
- **Reads a run:** today's `classAdjustments` (one `date ==` query), the substitution pool (usually shared, no read), the told people's `facultyMembers` (getAll); about 4 PM the leaves of tomorrow (one `fromDate` range query); in the check-out window today's attendance records (one `date` range query) + each candidate's unit lookup.
- **Not yet:** a substitute period still waiting for the substitute's accept, a teacher not checked in with a class soon (Teachers Not Checked In stays a dashboard card), not checked in after the cut-off.
- **Attendance record date:** check-in stores `date` as UTC midnight of the IST day (`new Date(y, m, d)` on the server), some writers IST midnight; the check-out query is one range from 6 h before to 1 h after UTC midnight, which covers both and no other day.
- **Testing:** `POST /api/cron/attendance-not-posted?dryRun=1` (Bearer `CRON_SECRET`) sends nothing and returns `timedAlerts.preview` [{toUid, type, title, message, link}]; `&at=HH:MM` judges as if it were that IST time today (only with `dryRun` or `college`); `&college=<id>` runs one college (a real send - use a Test college). `POST /api/push/test` (Bell > Settings > Send Test Notification) pushes a test to the caller's own devices, quiet hours ignored.
- Tests `lib/alerts/timedAlerts.test.ts`.
