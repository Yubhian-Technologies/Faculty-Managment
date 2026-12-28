export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { subjectErrorResponse } from "@/lib/subjects/http";
import { compareSubjects } from "@/lib/subjects/subjectOrder";

// Dean Academics view: for one regulation, each subject with every department / year / semester it is assigned to.
//   GET                    -> { regulations }
//   GET ?regulation=R23    -> { subjects: [{ subjectId, code, name, category, assignedCount, assignedTo: [{ department, year, semester }] }] }
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("ACADEMICS", "SUPER_ADMIN");
    const col = getAdminDb().collection("colleges").doc(session.collegeId).collection("subjectSemesterAssignments");
    const regulation = new URL(request.url).searchParams.get("regulation")?.trim();

    if (!regulation) {
      const snap = await col.select("regulation").get();
      const regulations = Array.from(new Set(snap.docs.map((d) => String(d.get("regulation") ?? "")).filter(Boolean))).sort();
      return NextResponse.json({ regulations });
    }

    const snap = await col.where("regulation", "==", regulation).select("subjectId", "subjectCode", "subjectName", "category", "customCategory", "departmentName", "year", "semester", "isActive", "type", "isNonTeachingLoad").get();
    const bySubject = new Map<string, { subjectId: string; code: string; name: string; category: string; customCategory?: string; type?: string; isNonTeachingLoad?: boolean; assignedTo: { department: string; year: number; semester: number }[] }>();
    for (const d of snap.docs) {
      const r = d.data();
      if (r.isActive === false) continue;
      const id = String(r.subjectId ?? d.id);
      const s = bySubject.get(id) ?? bySubject.set(id, { subjectId: id, code: String(r.subjectCode ?? ""), name: String(r.subjectName ?? ""), category: String(r.category ?? ""), customCategory: r.customCategory ? String(r.customCategory) : undefined, type: r.type ? String(r.type) : undefined, isNonTeachingLoad: r.isNonTeachingLoad === true, assignedTo: [] }).get(id)!;
      s.assignedTo.push({ department: String(r.departmentName ?? ""), year: Number(r.year), semester: Number(r.semester) });
    }
    const subjects = [...bySubject.values()]
      .map((s) => ({ ...s, assignedCount: s.assignedTo.length, assignedTo: s.assignedTo.sort((a, b) => a.year - b.year || a.semester - b.semester || a.department.localeCompare(b.department)) }))
      .sort(compareSubjects);
    return NextResponse.json({ subjects });
  } catch (err) {
    return subjectErrorResponse(err, "[academics/subject-assignments]");
  }
}
