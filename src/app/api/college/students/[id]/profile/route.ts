export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { canDownloadProfile, PROFILE_ROLES } from "@/lib/studentProfile/access";
import { latestCgpa, loadStudentProfile } from "@/lib/studentProfile/assemble";
import { createVerification } from "@/lib/studentProfile/verify";
import { hiddenKeysFor } from "@/lib/students/visibilityServer";
import { ROLE_LABELS, type UserRole } from "@/types/core";
import type { StudentRecord } from "@/types";

// Student Profile (the full record PDF, built in the browser by lib/pdf/studentProfileTemplate.ts): GET = every
// section of one student + a QR verification written for this download. HOD (their students), the student's mentor,
// Principal / VP / College Admin, T&P, Placement Department (lib/studentProfile/access.ts); anyone else: not found.
type Params = { params: Promise<{ id: string }> };
// Which Student Data Visibility column a download follows (LEADERSHIP sees everything).
const VISIBILITY_ROLE: Record<string, string> = { MENTOR: "PANEL_MEMBER", HOD: "HOD", PLACEMENT: "T_AND_P", LEADERSHIP: "PRINCIPAL" };
const notFound = () => NextResponse.json({ error: "Student not found. It may have been deleted." }, { status: 404 });

export async function GET(request: Request, { params }: Params) {
  try {
    const session = await requireCollegeMember(...PROFILE_ROLES);
    const { id } = await params;
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return notFound();
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const snap = await college.collection("students").doc(id).get();
    if (!snap.exists) return notFound();
    const student = { ...(snap.data() as StudentRecord & { uid?: string; course?: string }), id };
    const viewer = await canDownloadProfile(db, session, student);
    if (!viewer) return notFound();

    const [profile, me, col] = await Promise.all([
      // Student Data Visibility: the PDF holds only what this viewer may see.
      hiddenKeysFor(db, session.collegeId, VISIBILITY_ROLE[viewer] ?? session.role).then((hidden) => loadStudentProfile(db, session.collegeId, student, hidden)),
      college.collection("users").doc(session.uid).get(),
      college.get(),
    ]);
    const byName = (me.data() as { name?: string } | undefined)?.name ?? "";
    const realRole = (session.realRole ?? session.role) as UserRole;
    const byRole = viewer === "MENTOR" ? "Mentor" : ROLE_LABELS[realRole] ?? realRole;
    const c = col.data() as { name?: string; logoUrl?: string } | undefined;
    const code = await createVerification(db, {
      collegeId: session.collegeId, studentId: id, collegeName: c?.name ?? "", name: student.name, rollNumber: student.rollNumber ?? "",
      course: student.course ?? "", branch: student.department, year: student.year ?? null, cgpa: latestCgpa(profile),
      issuedAt: profile.generatedAt, issuedByName: byName, issuedByRole: byRole,
    });
    await writeAuditLogSafe(db, session.collegeId, { action: "STUDENT_PROFILE_DOWNLOADED", performedBy: session.uid, performedByName: byName, targetId: id, details: { rollNumber: student.rollNumber, as: viewer, code } });
    const base = (process.env.APP_URL || new URL(request.url).origin).replace(/\/$/, "");
    return NextResponse.json({
      profile, college: { name: c?.name ?? "", logoUrl: c?.logoUrl?.trim() || null },
      issuedBy: { name: byName, role: byRole }, verification: { code, url: `${base}/verify-profile/${code}` },
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/[id]/profile GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
