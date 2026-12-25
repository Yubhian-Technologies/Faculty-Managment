export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadCrtReductions } from "@/lib/crt/server";
import { isCrtAssignmentActiveOn, loadAfterCrt } from "@/lib/crt/rules";
import { istDateKey } from "@/lib/attendance/istTime";
import { assignmentSemesterClassifier } from "@/lib/teaching/assignmentSemester";
import { midEndedAssignmentIds } from "@/lib/timetable/slotScope";

// Read-only: how many hours a week each listed faculty member already teaches
// (current teaching assignments, same rule as the Teaching Load table: past and
// non-teaching subjects are left out). Shown beside faculty pickers so whoever
// assigns or lends a person can see their load first. Only a count and hours are
// returned - nothing personal.
// ponytail: counts every current assignment regardless of semester; narrow by semester if two semesters ever overlap.
const MAX_IDS = 150;

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const ids = Array.from(new Set((new URL(request.url).searchParams.get("ids") ?? "").split(",").map((s) => s.trim()).filter(Boolean))).slice(0, MAX_IDS);
    const loads: Record<string, { hours: number; subjects: number }> = {};
    for (const id of ids) loads[id] = { hours: 0, subjects: 0 };
    if (ids.length === 0) return NextResponse.json({ loads });

    const coll = getAdminDb().collection("colleges").doc(session.collegeId).collection("teachingAssignments");
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 30) chunks.push(ids.slice(i, i + 30));
    const snaps = await Promise.all(chunks.map((c) => coll.where("facultyId", "in", c).get()));
    // Only the current semester's assignments count (lib/teaching/assignmentSemester.ts): a finished semester's
    // load is history, one assigned ahead for the next semester counts once it starts.
    const status = assignmentSemesterClassifier(getAdminDb(), session.collegeId);
    // Periods CRT takes from a subject (the incharge ticked "CRT replaces the subject") come off the subject faculty's load.
    const today = istDateKey();
    const crtReduced = await loadCrtReductions(getAdminDb(), session.collegeId, today);
    // A subject taught only up to a mid that is over is no longer part of the load.
    const midEnded = await midEndedAssignmentIds(getAdminDb(), session.collegeId, today);
    for (const snap of snaps) {
      for (const d of snap.docs) {
        const a = d.data() as { facultyId?: string; hoursPerWeek?: number; isPast?: boolean; excludeFromResume?: boolean; isNonTeachingLoad?: boolean; subjectType?: string; timetableSemester?: number; courseId?: string; year?: number; crt?: boolean; activeFrom?: string; activeTo?: string };
        if (!a.facultyId || !loads[a.facultyId]) continue;
        if (a.isPast || a.excludeFromResume || a.isNonTeachingLoad || a.subjectType === "NON_TEACHING") continue;
        if (a.crt && !isCrtAssignmentActiveOn(a, today)) continue;
        if (midEnded.has(d.id)) continue;
        if ((await status(a)) !== "CURRENT") continue;
        loads[a.facultyId].hours += loadAfterCrt(a.hoursPerWeek, crtReduced.get(d.id));
        loads[a.facultyId].subjects += 1;
      }
    }
    return NextResponse.json({ loads });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-load GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
