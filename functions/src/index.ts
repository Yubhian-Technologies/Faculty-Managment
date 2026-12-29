import { onSchedule } from "firebase-functions/v2/scheduler";
import { defineSecret, defineString } from "firebase-functions/params";
import * as logger from "firebase-functions/logger";

// Deliberately a thin pinger, not a reimplementation of the attendance
// business logic - the real "which faculty haven't posted" check lives in
// the Next.js app itself (src/app/api/cron/attendance-not-posted/route.ts),
// reusing the exact same period-window/completion-status logic the rest of
// the attendance module already relies on. This function's only job is to
// hit that route on a schedule with the shared secret.
const cronSecret = defineSecret("CRON_SECRET");
// The deployed app's own origin (e.g. "https://your-app.example.com") - set
// once via `firebase functions:config:set` (v1) is deprecated for v2; for
// v2, set it as a plain env var in functions/.env (APP_URL=...), which
// defineString picks up automatically. See functions/README.md.
const appUrl = defineString("APP_URL");

export const attendanceNotPostedSweep = onSchedule(
  {
    schedule: "every 15 minutes",
    timeZone: "Asia/Kolkata",
    secrets: [cronSecret],
    // The sweep reports each missed period exactly once however many times it
    // runs (see src/lib/attendance/notPostedSweep.ts), so a failed run is safe
    // to retry - and a run that ends in an error is a FAILED run on the
    // platform (visible in its metrics, alertable), not a quiet success.
    retryCount: 2,
  },
  async () => {
    const url = appUrl.value();
    if (!url) {
      logger.error("APP_URL is not configured - skipping sweep. See functions/README.md.");
      // Misconfiguration: retrying cannot help, but it must not look like success.
      throw new Error("APP_URL is not configured");
    }
    const res = await fetch(`${url}/api/cron/attendance-not-posted`, {
      method: "POST",
      headers: { Authorization: `Bearer ${cronSecret.value()}` },
    });
    const body = await res.text();
    if (!res.ok) {
      // A 500 here names the colleges that failed (the other colleges were still
      // swept). Throwing marks this execution failed so it is retried and alerted on.
      logger.error(`attendance-not-posted sweep failed: ${res.status} ${body}`);
      throw new Error(`attendance-not-posted sweep failed: ${res.status}`);
    }
    logger.info("attendance-not-posted sweep ok", { body });
  }
);

// Reminds an On Duty requester once 24h after their period ends with no proof
// uploaded yet - see src/app/api/cron/od-proof-reminders/route.ts, which owns
// the actual "who needs a reminder" logic. Hourly, not every 15 minutes like
// the attendance sweep above: a 24h-since-completion threshold doesn't need
// minute-level precision, and this halves the redundant Firestore reads for
// something checked over a multi-day grace window.
export const odProofReminderSweep = onSchedule(
  {
    schedule: "every 1 hours",
    timeZone: "Asia/Kolkata",
    secrets: [cronSecret],
  },
  async () => {
    const url = appUrl.value();
    if (!url) {
      logger.error("APP_URL is not configured - skipping sweep. See functions/README.md.");
      return;
    }
    try {
      const res = await fetch(`${url}/api/cron/od-proof-reminders`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cronSecret.value()}` },
      });
      const body = await res.text();
      if (!res.ok) {
        logger.error(`od-proof-reminders sweep failed: ${res.status} ${body}`);
        return;
      }
      logger.info("od-proof-reminders sweep ok", { body });
    } catch (err) {
      logger.error("od-proof-reminders sweep threw", err);
    }
  }
);

// Student permissions: a request nobody answered within the hours set for its level moves up to the next level.
// Same thin-pinger design - the logic lives in the app (src/lib/studentPermissions/escalation.ts), and the sweep is
// idempotent, so a retried run is safe. Every 15 minutes is plenty for hour-sized limits and costs next to nothing
// (two single-field queries per college, no reads when nothing is overdue).
export const permissionEscalationSweep = onSchedule(
  { schedule: "every 15 minutes", timeZone: "Asia/Kolkata", secrets: [cronSecret], retryCount: 2 },
  async () => {
    const url = appUrl.value();
    if (!url) throw new Error("APP_URL is not configured");
    const res = await fetch(`${url}/api/cron/permission-escalation`, { method: "POST", headers: { Authorization: `Bearer ${cronSecret.value()}` } });
    const body = await res.text();
    if (!res.ok) {
      logger.error(`permission-escalation sweep failed: ${res.status} ${body}`);
      throw new Error(`permission-escalation sweep failed: ${res.status}`);
    }
    logger.info("permission-escalation sweep ok", { body });
  }
);

// Cell events: tells the students of an event that its registration is open, once the form's opening time has come - see
// src/app/api/cron/cell-forms-publish/route.ts. Whether a form is open is read from the clock, so this only sends the
// notification (once per form); a retried run is safe.
export const cellFormsPublishSweep = onSchedule(
  { schedule: "every 15 minutes", timeZone: "Asia/Kolkata", secrets: [cronSecret], retryCount: 2 },
  async () => {
    const url = appUrl.value();
    if (!url) throw new Error("APP_URL is not configured");
    const res = await fetch(`${url}/api/cron/cell-forms-publish`, { method: "POST", headers: { Authorization: `Bearer ${cronSecret.value()}` } });
    const body = await res.text();
    if (!res.ok) {
      logger.error(`cell-forms-publish sweep failed: ${res.status} ${body}`);
      throw new Error(`cell-forms-publish sweep failed: ${res.status}`);
    }
    logger.info("cell-forms-publish sweep ok", { body });
  }
);

// Online payments: payments a student started but never came back from (browser closed) are asked
// about through CCAvenue's Order Status API - see src/app/api/cron/payment-status/route.ts. The app
// does nothing until PAYMENT_PROXY_URL (the static-IP proxy) is set, so this is safe to deploy early.
export const paymentStatusSweep = onSchedule(
  {
    schedule: "every 15 minutes",
    timeZone: "Asia/Kolkata",
    secrets: [cronSecret],
  },
  async () => {
    const url = appUrl.value();
    if (!url) {
      logger.error("APP_URL is not configured - skipping sweep. See functions/README.md.");
      return;
    }
    try {
      const res = await fetch(`${url}/api/cron/payment-status`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cronSecret.value()}` },
      });
      const body = await res.text();
      if (!res.ok) {
        logger.error(`payment-status sweep failed: ${res.status} ${body}`);
        return;
      }
      logger.info("payment-status sweep ok", { body });
    } catch (err) {
      logger.error("payment-status sweep threw", err);
    }
  }
);

// Semesters: once a semester's Semester End has passed, the app freezes a copy of it (timetable, teaching
// assignments with hours, teaching load) for Past Semesters - see src/app/api/cron/semester-close/route.ts.
// Daily at 01:00 IST; idempotent, a semester already copied is skipped. Live records are never changed.
export const semesterCloseSweep = onSchedule(
  { schedule: "every day 01:00", timeZone: "Asia/Kolkata", secrets: [cronSecret], retryCount: 2 },
  async () => {
    const url = appUrl.value();
    if (!url) throw new Error("APP_URL is not configured");
    const res = await fetch(`${url}/api/cron/semester-close`, { method: "POST", headers: { Authorization: `Bearer ${cronSecret.value()}` } });
    const body = await res.text();
    if (!res.ok) {
      logger.error(`semester-close sweep failed: ${res.status} ${body}`);
      throw new Error(`semester-close sweep failed: ${res.status}`);
    }
    logger.info("semester-close sweep ok", { body });
  }
);

// Permanent Deletion: erases records whose 30-day backup has ended - see
// src/app/api/cron/deleted-records-purge/route.ts. Daily at 03:00 IST; every step can be repeated.
export const deletedRecordsPurgeSweep = onSchedule(
  { schedule: "every day 03:00", timeZone: "Asia/Kolkata", secrets: [cronSecret], timeoutSeconds: 360 },
  async () => {
    const url = appUrl.value();
    if (!url) throw new Error("APP_URL is not configured");
    const res = await fetch(`${url}/api/cron/deleted-records-purge`, { method: "POST", headers: { Authorization: `Bearer ${cronSecret.value()}` } });
    const body = await res.text();
    if (!res.ok) {
      logger.error(`deleted-records-purge sweep failed: ${res.status} ${body}`);
      throw new Error(`deleted-records-purge sweep failed: ${res.status}`);
    }
    logger.info("deleted-records-purge sweep ok", { body });
  }
);

// Counselling periods: brings every section's Counselling slots in line with the students' counsellors - see
// src/app/api/cron/counselling-sync/route.ts. Daily at 02:00 IST; idempotent; does nothing for a college that
// has not switched Counselling periods on (the College Admin's Counselling Periods setting or COUNSELLING_PERIOD_COLLEGES).
export const counsellingSyncSweep = onSchedule(
  { schedule: "every day 02:00", timeZone: "Asia/Kolkata", secrets: [cronSecret], retryCount: 2 },
  async () => {
    const url = appUrl.value();
    if (!url) throw new Error("APP_URL is not configured");
    const res = await fetch(`${url}/api/cron/counselling-sync`, { method: "POST", headers: { Authorization: `Bearer ${cronSecret.value()}` } });
    const body = await res.text();
    if (!res.ok) {
      logger.error(`counselling-sync sweep failed: ${res.status} ${body}`);
      throw new Error(`counselling-sync sweep failed: ${res.status}`);
    }
    logger.info("counselling-sync sweep ok", { body });
  }
);

// Automatic WhatsApp messages to parents (Treeex) - see src/app/api/cron/whatsapp/route.ts. Each college's College
// Admin sets the time of each message (Settings > WhatsApp Messages to Parents); this tick sends whatever is due,
// once a day per message (a fixed Idempotency-Key per college + message + day, so a retried tick never sends twice),
// and reads the progress of batches still running. Does nothing until TREEEX_API_KEY and the templates are set.
export const whatsappSweep = onSchedule(
  {
    schedule: "every 15 minutes",
    timeZone: "Asia/Kolkata",
    secrets: [cronSecret],
    timeoutSeconds: 300,
  },
  async () => {
    const url = appUrl.value();
    if (!url) {
      logger.error("APP_URL is not configured - skipping sweep. See functions/README.md.");
      return;
    }
    try {
      const res = await fetch(`${url}/api/cron/whatsapp`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cronSecret.value()}` },
      });
      const body = await res.text();
      if (!res.ok) {
        logger.error(`whatsapp sweep failed: ${res.status} ${body}`);
        return;
      }
      logger.info("whatsapp sweep ok", { body });
    } catch (err) {
      logger.error("whatsapp sweep threw", err);
    }
  }
);

// Sports 20-minute pre-session WhatsApp reminders - runs every 5 minutes (15-25 min lead window)
// and sends once per enrolled student per session per day via src/app/api/cron/sports-reminders.
export const sportsReminderSweep = onSchedule(
  {
    schedule: "every 5 minutes",
    timeZone: "Asia/Kolkata",
    secrets: [cronSecret],
    timeoutSeconds: 120,
  },
  async () => {
    const url = appUrl.value();
    if (!url) {
      logger.error("APP_URL is not configured - skipping sports reminder sweep.");
      return;
    }
    try {
      const res = await fetch(`${url}/api/cron/sports-reminders`, {
        method: "POST",
        headers: { Authorization: `Bearer ${cronSecret.value()}` },
      });
      const body = await res.text();
      if (!res.ok) {
        logger.error(`sports reminder sweep failed: ${res.status} ${body}`);
        return;
      }
      logger.info("sports reminder sweep ok", { body });
    } catch (err) {
      logger.error("sports reminder sweep threw", err);
    }
  }
);

// Meetings: reminders for tomorrow's / today's meetings, minutes not submitted after the meeting day, and action items
// past their deadline - see src/app/api/cron/meeting-reminders/route.ts. Daily at 07:30 IST; each reminder is sent once.
export const meetingReminderSweep = onSchedule(
  { schedule: "every day 07:30", timeZone: "Asia/Kolkata", secrets: [cronSecret], retryCount: 2 },
  async () => {
    const url = appUrl.value();
    if (!url) throw new Error("APP_URL is not configured");
    const res = await fetch(`${url}/api/cron/meeting-reminders`, { method: "POST", headers: { Authorization: `Bearer ${cronSecret.value()}` } });
    const body = await res.text();
    if (!res.ok) {
      logger.error(`meeting-reminders sweep failed: ${res.status} ${body}`);
      throw new Error(`meeting-reminders sweep failed: ${res.status}`);
    }
    logger.info("meeting-reminders sweep ok", { body });
  }
);

// Leave and attendance housekeeping - see src/app/api/cron/leave-daily/route.ts. 00:15 IST closes missed check-outs
// and unanswered class adjustments; 08:15 and 14:15 also remind approvers of leave requests about to expire.
export const leaveDailySweep = onSchedule(
  { schedule: "15 0,8,14 * * *", timeZone: "Asia/Kolkata", secrets: [cronSecret], retryCount: 2, timeoutSeconds: 300 },
  async () => {
    const url = appUrl.value();
    if (!url) throw new Error("APP_URL is not configured");
    const res = await fetch(`${url}/api/cron/leave-daily`, { method: "POST", headers: { Authorization: `Bearer ${cronSecret.value()}` } });
    const body = await res.text();
    if (!res.ok) {
      logger.error(`leave-daily sweep failed: ${res.status} ${body}`);
      throw new Error(`leave-daily sweep failed: ${res.status}`);
    }
    logger.info("leave-daily sweep ok", { body });
  }
);
