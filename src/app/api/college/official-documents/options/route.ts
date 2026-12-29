export const dynamic = "force-dynamic";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { ROLE_LABELS, ROLE_SCOPE, type UserRole } from "@/types/core";
import { DOCUMENT_EDITOR_ROLES, DOCUMENT_SENDER_ROLES } from "@/lib/officialDocuments/roles";
import { TEACHING_ROLES } from "@/lib/officialDocuments/recipients";
import { authorDepartmentsOf, documentErrorResponse } from "@/lib/officialDocuments/http";
import { senderHolders } from "@/lib/officialDocuments/server";

// The choices the editor offers, all from this college's own data: its roles, departments, years and courses.
export async function GET() {
  try {
    const session = await requireCollegeMember(...DOCUMENT_EDITOR_ROLES);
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
    // The College Leadership roles a document can be sent by, with whoever holds each now (name filled into the signature).
    const senders = (await Promise.all(DOCUMENT_SENDER_ROLES.map(async (r) => {
      let names: string[] = [];
      try { names = await senderHolders(db, session.collegeId, r); } catch (err) { console.error("[official-documents options] senders", err); }
      return { value: r, label: ROLE_LABELS[r as UserRole] ?? r, names };
    }))).filter((s) => s.names.length > 0); // only roles somebody holds in this college
    // An HOD writes for their own department only: it is the only department they are offered.
    const own = await authorDepartmentsOf(db, session);
    return NextResponse.json({
      senders, roles, teachingRoles, departmentCodes,
      departments: own.length ? [...own].sort() : Array.from(departments).sort(), years: Array.from(years).sort((a, b) => a - b), courses: Array.from(courses).sort(),
    });
  } catch (err) {
    return documentErrorResponse(err, "options");
  }
}
