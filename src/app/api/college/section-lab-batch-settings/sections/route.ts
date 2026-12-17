export const dynamic = "force-dynamic";

import { hodOwnsYear } from "@/lib/departments/hodYear";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getFacultyIdCandidates } from "@/lib/faculty/resolveFacultyMemberId";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import type { Section, TimetableIncharge } from "@/types";

// The sections whose Lab Batches the caller may manage - the same people authorizedSection (allowTimetableIncharge)
// lets in: an HOD (their department's sections), a faculty incharge (their section) and a Timetable Incharge (every
// section of the course and year they were given). A login can be several of these at once.
export async function GET() {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "COLLEGE_STAFF", "HOD");
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const byId = new Map<string, Section & { id: string }>();
    const add = (id: string, data: FirebaseFirestore.DocumentData) => { if (!byId.has(id)) byId.set(id, { id, ...data } as Section & { id: string }); };

    if (session.role === "HOD") {
      const [scope, all] = await Promise.all([getHodDepartmentScope(db, session.collegeId, session.uid), college.collection("sections").get()]);
      for (const d of all.docs) if (await hodOwnsYear(db, session.collegeId, scope, d.data() as Section)) add(d.id, d.data());
    } else {
      const candidateIds = await getFacultyIdCandidates(db, session.collegeId, session.uid);
      const [inchargeSnap, delegations] = await Promise.all([
        college.collection("sections").where("facultyInchargeUid", "in", candidateIds).get(),
        college.collection("timetableIncharges").where("uid", "==", session.uid).get(),
      ]);
      for (const d of inchargeSnap.docs) add(d.id, d.data());
      // Timetable Incharge: all sections of each delegated course + year.
      const years = new Map<string, Set<number>>();
      for (const d of delegations.docs) {
        const x = d.data() as TimetableIncharge;
        if (!x.courseId) continue;
        years.set(x.courseId, (years.get(x.courseId) ?? new Set<number>()).add(Number(x.year)));
      }
      await Promise.all([...years].map(async ([courseId, ys]) => {
        const snap = await college.collection("sections").where("courseId", "==", courseId).get();
        for (const d of snap.docs) if (ys.has(Number((d.data() as Section).year))) add(d.id, d.data());
      }));
    }

    const sections = [...byId.values()].sort((a, b) =>
      (a.courseName ?? "").localeCompare(b.courseName ?? "") || Number(a.year) - Number(b.year)
      || (a.department ?? "").localeCompare(b.department ?? "") || (a.name ?? "").localeCompare(b.name ?? ""));
    return NextResponse.json({ sections });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/section-lab-batch-settings/sections GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
