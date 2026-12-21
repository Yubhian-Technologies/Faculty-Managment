export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { loadNotMarkedReport, loadSubjectNotMarkedReport } from "@/lib/studentAttendance/notMarkedReport";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function addDaysISO(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** Day-wise attendance-not-marked report: sections (HOD/college) or subjects (faculty / class teacher). */
export async function GET(request: Request) {
  try {
    const sp = new URL(request.url).searchParams;
    const viewParam = sp.get("view") || "sections";
    const subjectMode = viewParam === "faculty" || viewParam === "incharge" ? viewParam : null;

    const session = subjectMode
      ? await requireCollegeMember("PANEL_MEMBER", "COLLEGE_STAFF", "HOD", "PRINCIPAL", "VICE_PRINCIPAL")
      : await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE");

    const today = nowInIndia().dateISO;

    let to = sp.get("to")?.trim() || today;
    if (!ISO.test(to)) return NextResponse.json({ error: "Invalid to date" }, { status: 400 });
    if (to > today) to = today;

    const from = sp.get("from")?.trim() || addDaysISO(to, -13);
    if (!ISO.test(from) || from > to) {
      return NextResponse.json({ error: "Select a valid date range (from <= to)." }, { status: 400 });
    }
    const spanDays = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
    if (spanDays > 31) {
      return NextResponse.json({ error: "Day-wise matrix supports up to 31 days at a time." }, { status: 400 });
    }

    const yearRaw = Number(sp.get("year"));
    const fresh = sp.get("fresh") === "1";
    const filters = {
      from,
      to,
      department: sp.get("department") || undefined,
      year: Number.isInteger(yearRaw) && yearRaw > 0 ? yearRaw : undefined,
      sectionId: sp.get("sectionId") || undefined,
    };

    if (subjectMode) {
      const payload = await loadSubjectNotMarkedReport(
        getAdminDb(),
        session.collegeId,
        { uid: session.uid, mode: subjectMode },
        filters,
        fresh,
      );
      return NextResponse.json(payload);
    }

    const who = session.role === "HOD" ? { kind: "hod" as const, uid: session.uid } : { kind: "college" as const };
    const payload = await loadNotMarkedReport(getAdminDb(), session.collegeId, who, filters, fresh);
    return NextResponse.json(payload);
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-attendance/not-marked GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
