export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { archiveEndedSemesters } from "@/lib/college/semesterArchive";
import { releaseDetainedStudents } from "@/lib/students/detainedSweep";

// Daily (functions/src/index.ts semesterCloseSweep, Bearer CRON_SECRET): freezes a copy of every semester whose
// Semester End has passed (lib/college/semesterArchive.ts) - timetable, teaching assignments with hours, teaching
// load. Live records are never changed. Idempotent: an archived semester is skipped, a run cut short is redone.
// Also takes detained students out of their section once their semester's Class-Work End has passed
// (lib/students/detainedSweep.ts).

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
    let archived = 0, failed = 0, detainedLeft = 0;
    for (const c of colleges.docs) {
      try { archived += await archiveEndedSemesters(db, c.id); }
      catch (e) { failed++; console.error("[cron/semester-close]", c.id, e); }
      try { detainedLeft += (await releaseDetainedStudents(db, c.id)).length; }
      catch (e) { failed++; console.error("[cron/semester-close] detained", c.id, e); }
    }
    return NextResponse.json({ archived, detainedLeft, failed });
  } catch (err) {
    console.error("[cron/semester-close POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
