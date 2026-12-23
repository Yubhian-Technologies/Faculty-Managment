export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { ROLE_LABELS, ROLE_SCOPE, type UserRole } from "@/types/core";
import { DOCUMENT_AUTHOR_ROLES } from "@/lib/officialDocuments/roles";
import { TEACHING_ROLES } from "@/lib/officialDocuments/recipients";
import { documentErrorResponse } from "@/lib/officialDocuments/http";

// The choices the editor offers, all from this college's own data: its roles, departments, years and courses.
export async function GET() {
  try {
    const session = await requireCollegeMember(...DOCUMENT_AUTHOR_ROLES);
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const [depts, sections] = await Promise.all([college.collection("departments").get(), college.collection("sections").get()]);
    const departments = new Set<string>();
    const departmentCodes: Record<string, string> = {};
    for (const d of depts.docs) {
      const x = d.data() as { name?: string; code?: string };
      const n = String(x.name ?? "").trim();
      if (n) { departments.add(n); if (x.code) departmentCodes[n] = String(x.code).trim(); }
    }
    const years = new Set<number>();
    const courses = new Set<string>();
    for (const s of sections.docs) {
      const x = s.data() as { department?: string; year?: number; courseName?: string };
      if (x.department) departments.add(x.department);
      if (Number.isInteger(x.year) && Number(x.year) >= 1) years.add(Number(x.year));
      if (x.courseName) courses.add(x.courseName);
    }
    // Every college-scoped role except the student ones (students are chosen by their own filters).
    const roles = (Object.keys(ROLE_LABELS) as UserRole[])
      .filter((r) => ROLE_SCOPE[r] === "COLLEGE" && r !== "STUDENT" && r !== "CLASS_LEADER")
      .map((r) => ({ value: r, label: ROLE_LABELS[r] }))
      .sort((a, b) => a.label.localeCompare(b.label));
    const teachingRoles = TEACHING_ROLES.map((r) => ({ value: r, label: ROLE_LABELS[r as UserRole] ?? r }));
    return NextResponse.json({
      roles, teachingRoles, departmentCodes,
      departments: Array.from(departments).sort(), years: Array.from(years).sort((a, b) => a - b), courses: Array.from(courses).sort(),
    });
  } catch (err) {
    return documentErrorResponse(err, "options");
  }
}
