export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { ctxNow } from "@/lib/meetings/http";
import { publish } from "@/lib/meetings/publish";
import { meetingReminders } from "@/lib/meetings/server";

// Not a user-facing route - hit once a day (07:30 IST, functions/src/index.ts meetingReminderSweep) with a shared
// secret, the same convention as the other cron routes. Sends each college's meeting reminders (tomorrow's / today's
// meetings, minutes not submitted, action items past their deadline); every reminder is sent once (lib/meetings/server.ts
// meetingReminders), so a retried run is safe.
function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false; // fail closed - never run unconfigured
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (auth.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= auth.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

const SYSTEM = { uid: "system", name: "Vishnu People" };

export async function POST(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  const db = getAdminDb();
  const ctx = ctxNow();
  const failedColleges: string[] = [];
  let sent = 0;
  try {
    const colleges = await db.collection("colleges").select().get();
    for (const c of colleges.docs) {
      try {
        const { notices } = await meetingReminders(db, c.id, ctx);
        if (notices.length) await publish(db, c.id, SYSTEM, { notices, audits: [] });
        sent += notices.length;
      } catch (err) {
        console.error("[cron/meeting-reminders]", c.id, err);
        failedColleges.push(c.id);
      }
    }
    return NextResponse.json({ colleges: colleges.size, sent, failedColleges }, { status: failedColleges.length ? 500 : 200 });
  } catch (err) {
    console.error("[cron/meeting-reminders]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
