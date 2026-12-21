---
paths:
  - "src/app/*/principal/whatsapp/**"
  - "src/app/api/admin/settings/whatsapp/colleges/**"
  - "src/app/api/college/hod/whatsapp/automatic/**"
  - "src/app/api/college/whatsapp/dashboard/**"
  - "src/app/api/college/whatsapp/runs/**"
  - "src/app/api/cron/whatsapp/**"
  - "src/lib/whatsapp/rules*"
  - "src/lib/whatsapp/runDetail*"
  - "src/lib/whatsapp/singleSend*"
---

# Automatic WhatsApp attendance messages to parents (College Admin schedules)

- **Four messages** (`lib/whatsapp/rules.ts` `MESSAGE_KINDS`, built by `server.ts`, sent by the 15-minute tick `api/cron/whatsapp`):
  - `ABSENT_TODAY` = **Period-wise Absence Alert**: daily, absent in N+ posted periods; "P2 - Physics, P3 - Chemistry" on one line.
  - `CONSECUTIVE_ABSENCE`: daily; whole days absent in a row for N+ class days, the run ending on the latest class day (`absenceStreak`). Once per streak: `whatsappStreakAlerts/{student}__{start}`, written only after Treeex accepted the batch.
  - `LOW_ATTENDANCE` = **Weekly Low Attendance Alert**: a weekday; semester so far below the minimum %.
  - `MONTHLY_STATEMENT`: on / after a day of the month; EVERY student with a class that month; previous month's attended / held / % + semester %. The run and Idempotency-Key are keyed by the month reported.
- **Who sets what:**
  - The Super Admin sets each college's approved templates on Settings > WhatsApp Templates (Automatic Messages), college by college like HOD WhatsApp Notifications (`WhatsappTemplatesCard`, `GET /api/admin/settings/whatsapp/colleges`, `PUT .../colleges/[collegeId]`): per message the template name, **Template ID**, **Channel ID**, language, header / message text / footer (preview only; `{{1}}..{{n}}` checked against the values) and the value order. Stored in `colleges/{c}/settings/whatsappTemplates` (+ history, audit `WHATSAPP_TEMPLATES_CHANGED`); a message a college hasn't set uses the group default `systemSettings/whatsapp` (`effectiveTemplates` / `loadEffectiveTemplates`). "Use Approved VWU Template" fills `DEFAULT_TEMPLATES` + `VWU_TEMPLATE_TEXT` (Period-wise Absence = `period_wise_absence_alert_v1`).
  - Messages go by **Template ID** + **Channel ID** (no workspace name lookup - "Template ... not found in workspace" by name). Send Test (`whatsapp/test` with `collegeId`) uses the same.
  - The College Admin switches each on and sets its time / weekday / day of month / N / % (`WhatsappMessagesCard`, `cleanCollegeSettings`).
- **Counting:** same as the reports (`eachSection` in server.ts: the current semester, SUBMITTED classes, DOJ, on duty; discontinued / detained / graduated skipped).
  - "Year, Degree and Semester" = `classLabelOf` (course name + semester within the year).
  - Values next to a "%" are plain numbers (`pctNumber`).
  - `buildVariables` strips new-lines / tabs (WhatsApp refuses them).
- **Sending: one message at a time** (`lib/whatsapp/singleSend.ts`; run `mode: "SINGLE"`). A JSON batch has no channel_id and Treeex left the 07/12/2026 batch (233) pending, so batches are no longer used. The run stores its messages per student (`whatsappRuns/{runId}/messages/m00000..`, full number server-only, QUEUED) and `sendQueued` sends them via `POST /v1/messages` (Template ID + Channel ID), each with its own Idempotency-Key (`WA-{college}-{runId}-{i}-a{attempt}`), paced ~110/min within one 4-minute window per cron tick shared by every college (`makeBudget`); the rest go on the next tick. A refusal = FAILED with Treeex's code; a network error / 429 leaves it QUEUED (same key). `refreshRun` reads each message's status, `summarizeRun` writes the run's `counts` (sent / delivered / read / failed / pending) and `batchStatus` sending -> awaiting delivery -> completed (closed; or after 2 days). Retry Failed (`retryFailed`): Treeex retry for retryable failures, refused-before-send ones re-queued with a new attempt key, permanent WhatsApp errors never. Older batch runs are still polled with `getBatch`. Tests `singleSend.test.ts`.
- **Send To per message** (`KindSetting.audience` {courses (Course names), years, departments}, each empty = all; `cleanAudience`, `inAudience`, `audienceLabel` in rules.ts): the College Admin ticks chips on each message's block (`AudiencePicker` in `WhatsappMessagesCard`; choices = `loadDashFilters` combos, departments follow the picked courses / years). Section-based messages (low attendance, consecutive absence, monthly) keep only matching sections (`eachSection` `audience`); the absence alert matches each student's `course` / `year` / `department` or `secondaryDepartment`.
- **Dry run:** `POST api/cron/whatsapp?dryRun=1&collegeId=&date=` (CRON_SECRET) lists all four, nothing sent.
- **HOD view:** each sent run records who it messaged class by class (`whatsappRunGroups/{runId}__{department|year|section}`: students once each, numbers masked, `deptMonth` = "{department}|{YYYY-MM}" for a single-field `in` query; `writeRunGroups`, never fails the send). HOD > WhatsApp Notifications > Dashboard (`AutomaticMessagesPanel`, `GET /api/college/hod/whatsapp/automatic`, `scopedSections`): number cards per message (their students, 30 days), the schedule (set by the College Admin), and each run this month and last with their classes / students and the run's college-wide delivery counts (a batch reports as a whole). Runs before this was added have no class records. Opening a run shows **each of the HOD's students' delivery status** (`RunStatusDetail`, `GET /api/college/hod/whatsapp/automatic/[runId]`: their classes only, messages matched by `studentId` from the run's `messages`, numbers masked): chips All / Not Delivered Yet / Delivered / Read / Failed with counts, Failed with Treeex's reason, refreshed every minute (statuses move every 15 minutes); **Refresh Status** (same view for the HOD, Principal / VP, College Admin) asks Treeex at once (`POST /api/college/whatsapp/runs/[runId]/refresh`, `refreshRunNow`: read only, one at a time per run, ~40 s of calls, oldest check first). Older batch runs: "only the college's total is known".

- **Principal / VP / College Admin view** (`/principal/whatsapp`, College Admin at `/college-admin/whatsapp`; `CollegeWhatsappDashboard`, `GET /api/college/whatsapp/dashboard` + `[runId]?department=`): whole college, this month and last - number cards (students messaged, messages, delivered %, failed, HOD Mid reports), the schedule, each automatic run with its counts -> department table (from `whatsappRunGroups` + the run's messages, `lib/whatsapp/runDetail.ts`, shared with the HOD's run view) -> that department's students' delivery status (`RunStatusDetail url`), and the HODs' Mid marks campaigns. Read only.
