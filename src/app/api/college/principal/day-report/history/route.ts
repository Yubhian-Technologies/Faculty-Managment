export const dynamic = "force-dynamic";
export const maxDuration = 300;

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { rangeError } from "@/lib/dashboard/hodDayReport";
import { loadDayHistory } from "@/lib/dashboard/hodDayReportServer";

// Principal / VP / College Admin > Day Report > History: ?from=&to= (YYYY-MM-DD, at most 31 days), optionally
// &department= - one row per day, per faculty and per section of the whole college (or that department), worked out
// from the same day as the Day tab (cached 10 minutes; &fresh=1 recomputes).
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL");
    const sp = new URL(request.url).searchParams;
    const from = sp.get("from") ?? "", to = sp.get("to") ?? "";
    const problem = rangeError(from, to, nowInIndia().dateISO);
    if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    return NextResponse.json(await loadDayHistory(getAdminDb(), session.collegeId, { kind: "college" }, from, to, sp.get("fresh") === "1", (sp.get("department") ?? "").trim()));
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/principal/day-report/history GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
