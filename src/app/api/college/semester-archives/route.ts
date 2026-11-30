export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import type { SemesterArchive } from "@/lib/college/semesterArchive";

// Past Semesters (read-only; every college staff role - lib/college/semesterArchive.ts).
// GET            -> every archived semester, newest first (summary only).
// GET ?id=       -> one semester with each section's teaching assignments and timetable.

const STAFF = ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "COLLEGE_OFFICE", "PANEL_MEMBER", "COLLEGE_STAFF", "ACADEMICS", "EXAM_CELL"];

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...STAFF);
    const college = getAdminDb().collection("colleges").doc(session.collegeId);
    const id = new URL(request.url).searchParams.get("id");
    if (id) {
      const ref = college.collection("semesterArchives").doc(id);
      const [snap, sections] = await Promise.all([ref.get(), ref.collection("sections").get()]);
      if (!snap.exists) return NextResponse.json({ error: "Semester not found. It may not be archived yet." }, { status: 404 });
      return NextResponse.json({
        archive: { id: snap.id, ...(snap.data() as Omit<SemesterArchive, "id">) },
        sections: sections.docs.map((d) => ({ id: d.id, ...d.data() })),
      });
    }
    const snap = await college.collection("semesterArchives").get();
    const archives = snap.docs
      .map((d) => {
        const x = d.data() as Omit<SemesterArchive, "id">;
        return { id: d.id, courseName: x.courseName, year: x.year, semester: x.semester, academicYear: x.academicYear, start: x.start, end: x.end, sections: x.sections?.length ?? 0, faculty: x.facultyLoad?.length ?? 0 };
      })
      .sort((a, b) => b.end.localeCompare(a.end) || a.courseName.localeCompare(b.courseName) || a.year - b.year);
    return NextResponse.json({ archives });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/semester-archives GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
