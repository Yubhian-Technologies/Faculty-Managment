export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { runTimedAlerts } from "@/lib/alerts/timedAlertsServer";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";

// Not a user-facing route - hit on a schedule (see functions/src/index.ts,
// or any external scheduler pointed at this URL) with a shared secret, the
// same convention a scheduler-triggered route needs regardless of which
// scheduler ends up calling it. No session/cookie auth applies here at all.
function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed - never run unconfigured
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  // Constant-time compare (mirrors sessionToken.ts's readSession) - a plain
  // === on a secret invites a timing side channel, however impractical here.
  if (auth.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= auth.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

// The sweep itself lives in lib/attendance/notPostedSweep.ts. A college that
// fails no longer takes the others down with it, and ANY failure is answered
// with a 500 (and the failed colleges named) instead of a 200 - the scheduler
// treats that as a failed run, retries it (the sweep is idempotent per period)
// and its log-based alerts can fire. A heartbeat is kept at
// systemJobs/attendance-not-posted for a staleness check.
export async function POST(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  // The timed alerts (lib/alerts/timedAlerts.ts): a class starting soon, an adjustment not accepted, a leave waiting
  // that starts tomorrow, a check-out reminder. TIMED_ALERTS=off turns them off.
  // The "attendance not posted" sweep (lib/attendance/notPostedSweep.ts, runNotPostedSweep) stays PAUSED for cost.
  try {
    // Testing (same secret): ?dryRun=1 lists what would be sent and writes nothing; ?college=<id> runs one college
    // only; ?at=HH:MM judges as if it were that time today (IST) - only together with dryRun or college.
    const url = new URL(request.url);
    const dryRun = url.searchParams.get("dryRun") === "1";
    const only = url.searchParams.get("college") || undefined;
    const atParam = url.searchParams.get("at");
    let now = new Date();
    if (atParam && (dryRun || only)) {
      if (!/^\d{2}:\d{2}$/.test(atParam)) return NextResponse.json({ error: "Enter the time as HH:MM." }, { status: 400 });
      now = new Date(`${istDateKey(now)}T${atParam}:00+05:30`);
    }
    const timed = await runTimedAlerts(getAdminDb(), now, { dryRun, only });
    const body = {
      status: timed.failed.length ? "partial" : "ok",
      ...(dryRun ? { dryRun: true, at: istTimeHHMM(now) } : {}),
      timedAlerts: dryRun ? timed : { colleges: timed.colleges, sent: timed.sent, failed: timed.failed },
      notPosted: "paused",
    };
    return NextResponse.json(body, { status: timed.failed.length ? 500 : 200 });
  } catch (err) {
    console.error("[cron/attendance-not-posted]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
