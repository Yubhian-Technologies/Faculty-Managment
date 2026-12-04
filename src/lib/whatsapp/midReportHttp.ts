import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadMidReportConfig, midReportIsOn } from "./midReportConfig";
import { MidReportError } from "./midReportServer";

// The guard of every HOD > WhatsApp Notifications route: an HOD (their own scope is applied by the server code -
// scopedSections), in a college the Super Admin switched it on for (its template + channel set - midReportConfig.ts).
// No other role.

export async function requireMidReportHod() {
  const session = await requireCollegeMember("HOD");
  const db = getAdminDb();
  const config = await loadMidReportConfig(db, session.collegeId);
  if (!midReportIsOn(config)) throw new MidReportError("WhatsApp Notifications are not switched on for your college.", 403);
  const name = ((await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
  return { session, db, actor: { uid: session.uid, name }, config };
}

export function midReportFailure(err: unknown, tag: string) {
  if (err instanceof MidReportError) return NextResponse.json({ error: err.message }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(tag, err instanceof Error ? err.message : err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

/** The filters as sent by the page, checked. */
export function readFilters(b: Record<string, unknown>) {
  const semester = Number(b.semester), year = Number(b.year), midNumber = Number(b.midNumber);
  const academicYear = String(b.academicYear ?? "").trim();
  if (!/^\d{4}-\d{2,4}$/.test(academicYear)) throw new MidReportError("Select the academic year.");
  if (!Number.isInteger(year) || year < 1 || year > 6) throw new MidReportError("Select the year.");
  if (!Number.isInteger(semester) || semester < 1 || semester > 12) throw new MidReportError("Select the semester.");
  if (midNumber !== 1 && midNumber !== 2) throw new MidReportError("Select the Mid examination.");
  const sectionIds = Array.isArray(b.sectionIds) ? b.sectionIds.map(String).filter((x) => /^[A-Za-z0-9_-]{1,128}$/.test(x)).slice(0, 40) : [];
  return { academicYear, semester, year, midNumber, sectionIds };
}
