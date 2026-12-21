---
paths:
  - "src/app/*/hod/whatsapp/**"
  - "src/app/api/admin/settings/whatsapp-mid-report/**"
  - "src/app/api/cron/whatsapp/**"
  - "src/components/whatsapp/hod/**"
  - "src/lib/whatsapp/midReportConfig*"
  - "src/lib/whatsapp/midReportHttp*"
  - "src/lib/whatsapp/midReportServer*"
---

# HOD WhatsApp Notifications: attendance + Mid marks to parents (on demand, VWU)

- **Where and who:** HOD > Students > **WhatsApp Notifications** (`/hod/whatsapp`, `components/whatsapp/hod/*`). Only for colleges the Super Admin switched on. `college/settings/nav-visibility` hides `/hod/whatsapp` elsewhere, and every route refuses (`requireMidReportHod`, `lib/whatsapp/midReportHttp.ts`; HOD role only).
- **Sending:** the HOD picks Year / Semester / Section / MID, fetches, previews, selects and **confirms**. Nothing is ever sent on a schedule.
- **Template, per college (Super Admin):** Settings > **HOD WhatsApp Notifications** (`MidReportSettingsCard`; `GET /api/admin/settings/whatsapp-mid-report`, `PUT .../[collegeId]`, `POST .../[collegeId]/test`).
  - Stored in `colleges/{c}/settings/whatsappMidReport` (`lib/whatsapp/midReportConfig.ts`): `enabled`, `templateName`, `templateId` + `channelId` (UUIDs), `languageCode`, `header` / `body` (must hold `{{1}}`..`{{8}}`) / `footer`. The header, body and footer are for the HOD's preview only.
  - Checks: `cleanMidReportConfig`. Switching on needs every field; `midReportIsOn` = on and complete. 60 s cache, `forgetMidReportConfig` on save.
  - History in `.../history`, audit `WHATSAPP_MID_REPORT_SETTINGS_CHANGED`.
  - "Use Approved VWU Template" fills `VWU_APPROVED_TEMPLATE` (`student_attendance_mid_marks`, `67febc47-...`, channel `618e486b-...`). Send Test Message uses the college's saved ids with sample values.
  - A campaign copies the template / channel / language / message text when created, so a later change never alters it.
- **The 8 variables** (`midReportVariables`, pure, tested): name, Regd. No, today (DD/MM/YYYY), held, attended, aggregate % (2 decimals), "MID-n", and subject marks on ONE line joined with " | " (WhatsApp refuses new-lines / tabs in a parameter).
- **Figures** (`loadReportRows`, `lib/whatsapp/midReportServer.ts`):
  - Sections: the HOD's own (`scopedSections`).
  - Attendance: the picked semester's start to today, from SUBMITTED sessions, using `studentFigures` (date of joining applies, On Duty left out; same as the reports).
  - Marks: FROZEN `midMarksSheets` only.
  - The Mid's subjects: the branch's PUBLISHED Mid timetable, else the section's sheets.
  - Parent number: `recipientNumbers(..., "PARENT")`.
- **Eligible only when:**
  - there is a parent number;
  - **every** Mid subject is published;
  - there are marks and attendance;
  - the student wasn't already sent (claim `whatsappMidReportClaims/{student}__{AY}__s{sem}__m{mid}`, created in the campaign's transaction). "Send Again" needs a reason, is audited, and moves the claim.
- **One message per student:** Treeex `POST /v1/messages` with `template_id` + `channel_id`. The JSON batch has no `channel_id` and reports only counts.
  - Data: `colleges/{c}/whatsappCampaigns/{id}` + `recipients/{studentId}` (full number server-only; every response is masked).
  - **Sending:** the page calls `campaigns/[id]/send` (15 per call) until nothing is queued. A per-message Idempotency-Key saved before the call replays instead of sending twice. A network error stays QUEUED; a Treeex refusal becomes FAILED.
  - **Status:** `refresh` (`GET /v1/messages/{id}`) on demand, and the existing 15-minute WhatsApp tick (`api/cron/whatsapp` -> `refreshOpenCampaigns` for every college with an open campaign), which only reads.
  - **Retry:** `retry` (`POST /v1/messages/{id}/retry`, force false) only for FAILED messages that aren't permanent (`canRetry`). Audits: `WHATSAPP_CAMPAIGN_CREATED` / `_RETRIED`.
