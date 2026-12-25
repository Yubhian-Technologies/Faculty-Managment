export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { LAB_WRITE_ROLES, guardErrorResponse, serverErrorResponse } from "@/lib/labs/labAccess";
import { listLabs } from "@/lib/labs/labStore";
import { loadLabSchedules } from "@/lib/labs/labSchedule";
import { conflictsFor } from "@/lib/labs/occupancy";
import { DEFAULT_TIMETABLE_RULES } from "@/types";

// "Which labs can this section use for these periods, and which are already taken?" - the data behind the lab picker
// in the timetable screens. The lab picker shows a Busy tag with who holds the lab, and still lets the HOD choose it
// (a clash is a warning, not a block: two sections can deliberately share one big lab).
//
// GET /api/college/labs/availability?sectionId=X&cells=MON:3,TUE:4      (day:periodNumber, at most 80 cells)
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...LAB_WRITE_ROLES, "PANEL_MEMBER", "COLLEGE_STAFF");
    const db = getAdminDb();
    const params = new URL(request.url).searchParams;
    const sectionId = params.get("sectionId")?.trim() ?? "";
    if (!sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });

    const days = new Set<string>(DEFAULT_TIMETABLE_RULES.workingDays);
    const cells = (params.get("cells") ?? "").split(",").map((c) => c.trim()).filter(Boolean).slice(0, 80).map((c) => {
      const [day, period] = c.split(":");
      return { day, periodNumber: Number(period) };
    });
    if (cells.some((c) => !days.has(c.day) || !Number.isInteger(c.periodNumber) || c.periodNumber < 1)) {
      return NextResponse.json({ error: "The picked periods are not valid." }, { status: 400 });
    }

    const sectionSnap = await db.collection("colleges").doc(session.collegeId).collection("sections").doc(sectionId).get();
    if (!sectionSnap.exists) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const section = sectionSnap.data() as { department: string; courseId: string; year: number };

    // Labs this section's department may use: owned or shared with it, active only.
    const labs = await listLabs(db, session.collegeId, { departments: [section.department] });
    const { schedules, lookup } = await loadLabSchedules(db, session.collegeId, labs, [{ courseId: section.courseId, year: section.year }]);
    const byId = new Map(schedules.map((s) => [s.lab.id, s]));

    const result = labs.map((lab) => {
      const entries = byId.get(lab.id)?.entries ?? [];
      const seen = new Set<string>();
      const conflicts = cells.flatMap((c) =>
        conflictsFor({ day: c.day, periodNumber: c.periodNumber, courseId: section.courseId, year: section.year, sectionId }, entries, lookup)
      ).filter((e) => (seen.has(e.slotId) ? false : (seen.add(e.slotId), true)))
        .map((e) => ({ day: e.day, time: e.time, sectionName: e.sectionName, subjectName: e.subjectName, facultyName: e.facultyName }));
      return {
        id: lab.id, name: lab.name, roomCode: lab.roomCode ?? "", department: lab.department,
        shared: lab.department !== section.department, capacity: lab.capacity ?? null, conflicts,
      };
    });
    // The department's own labs first, shared-in labs after; each group by name (listLabs already sorted by name).
    result.sort((a, b) => Number(a.shared) - Number(b.shared));
    return NextResponse.json({ labs: result });
  } catch (err) {
    const guard = guardErrorResponse(err);
    if (guard) return guard;
    console.error("[college/labs/availability GET]", err);
    return serverErrorResponse();
  }
}
