import { NextResponse } from "next/server";
import type { Firestore } from "firebase-admin/firestore";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { hodOwnsYear } from "@/lib/departments/hodYear";
import { isTimetableIncharge } from "@/lib/departments/timetableIncharge";

export const COUNSELLING_EDITOR_ROLES = ["HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF"] as const;

/** Who may change a section's Counselling periods: the same people who edit its timetable. null = allowed. */
export async function denyUnlessTimetableEditor(
  db: Firestore, session: { collegeId: string; uid: string; role: string },
  section: { department: string; courseId: string; year: number }
): Promise<NextResponse | null> {
  if (session.role === "HOD") {
    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
    return (await hodOwnsYear(db, session.collegeId, scope, section)) ? null : NextResponse.json({ error: "This section is not in your department." }, { status: 403 });
  }
  if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
    const ok = await isTimetableIncharge(db, session.collegeId, session.uid, section.courseId, section.year);
    return ok ? null : NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
  }
  return null; // Principal / VP / Super Admin
}
