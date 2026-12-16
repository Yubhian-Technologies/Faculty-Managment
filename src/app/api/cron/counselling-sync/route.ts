export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { counsellingPeriodsEnabled } from "@/lib/counselling/enabled";
import { sectionsWithCounselling, syncSections } from "@/lib/counselling/server";

// Daily safety net (Bearer CRON_SECRET): brings every Counselling period's slots in line with the students' counsellors,
// for the changes that don't resync on their own (a section move, a promotion, a counsellor leaving). Idempotent.
// Needs a Cloud Scheduler entry in functions/src/index.ts like semester-close (not deployed from here).

function isAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const auth = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  if (auth.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= auth.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  try {
    const db = getAdminDb();
    const colleges = await db.collection("colleges").select().get();
    let sections = 0;
    const on = await Promise.all(colleges.docs.map((d) => counsellingPeriodsEnabled(db, d.id)));
    for (const c of colleges.docs.filter((_, i) => on[i])) {
      const ids = await sectionsWithCounselling(db, c.id);
      sections += ids.length;
      await syncSections(db, c.id, ids, { uid: "system", name: "Nightly sync" });
    }
    return NextResponse.json({ sections });
  } catch (err) {
    console.error("[cron/counselling-sync POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
