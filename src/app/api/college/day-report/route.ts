export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { buildDayReport, DAY_RE } from "@/lib/dayReport/server";
import { istDateKey } from "@/lib/attendance/istTime";

// College Office > Students > Day Report: GET ?date=YYYY-MM-DD (default today). Read only; the Principal / VP may read it too.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN");
    const date = new URL(request.url).searchParams.get("date") || istDateKey();
    if (!DAY_RE.test(date) || Number.isNaN(Date.parse(date))) {
      return NextResponse.json({ error: "Select a valid date." }, { status: 400 });
    }
    const report = await buildDayReport(getAdminDb(), session.collegeId, date);
    return NextResponse.json(report, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/day-report GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
