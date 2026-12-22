export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { istDateKey, istDayOfWeek } from "@/lib/attendance/istTime";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { classAdjustmentLegsBetween } from "@/lib/classAdjustments/inForce";
import { getAdminDb } from "@/lib/firebase/admin";
import { getActiveSubstitutionsForDates } from "@/lib/leave/periodCoverage";
import { loadStudentSchedule } from "@/lib/students/classChangesServer";
import { findOwnStudent, loadOwnSectionContext } from "@/lib/students/ownContext";
import { passwordChangeRequired, passwordChangeRequiredResponse } from "@/lib/students/passwordGate";
import type { DayOfWeek } from "@/types";

const DAY_BY_INDEX: Record<number, DayOfWeek> = { 1: "MON", 2: "TUE", 3: "WED", 4: "THU", 5: "FRI", 6: "SAT" };

// The student's classes that change today or in the six days after it (substitutes, adjusted / swapped classes), with
// today's periods as they will run. Separate from student/me/today, whose section data is shared by the whole class.
// `periods` is sent only when the section has a change; otherwise student/me/today's own list stands.
export async function GET() {
  try {
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();

    const found = await findOwnStudent(db, session.collegeId, session.uid);
    if (!found.ok) return NextResponse.json({ changes: [] });
    if (passwordChangeRequired(found.student)) return passwordChangeRequiredResponse();

    const ctx = await loadOwnSectionContext(db, session.collegeId, found.student);
    const section = ctx.section;
    if (!section || !ctx.timing) return NextResponse.json({ changes: [] });

    const now = new Date();
    const dates = Array.from({ length: 7 }, (_, i) => istDateKey(new Date(now.getTime() + i * 86_400_000)));
    try {
      // Two shared, cached lookups first: only a section that has a change builds the full schedule.
      const [legs, subs] = await Promise.all([
        classAdjustmentLegsBetween(db, session.collegeId, dates[0], dates[6]),
        getActiveSubstitutionsForDates(db, session.collegeId, dates, { sectionIds: [section.id] }),
      ]);
      const touched = subs.length > 0 || Array.from(legs.values()).some((day) => day.some((l) => l.sectionId === section.id));
      if (!touched) return NextResponse.json({ changes: [] });
    } catch (err) {
      console.error("[college/student/me/class-changes GET]", err);
      return NextResponse.json({ changes: [], changesUnavailable: true });
    }

    const day = DAY_BY_INDEX[istDayOfWeek(now)] ?? null;
    return NextResponse.json(await loadStudentSchedule(db, session.collegeId, ctx, dates[0], day));
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student/me/class-changes GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
