export const dynamic = "force-dynamic";
export const maxDuration = 60;

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { loadMenteeAttendance, loadMenteeInternalMarks, loadMenteeResults } from "@/lib/mentoring/progress";
import { PROFILE_ROLES } from "@/lib/studentProfile/access";
import { loadStudentCie } from "@/lib/studentProfile/cie";
import { loadCertificates, loadCounselling, loadFees, loadLifecycle, loadPermissions } from "@/lib/studentProfile/parts";
import { profileViewAccess } from "@/lib/studentProfile/view";
import type { StudentRecord } from "@/types";

// The on-screen student profile: ONE section per request (?part=), so a tab reads only its own data. Read-only - no
// download record, QR code or audit entry (those belong to the PDF, ../profile). Rules: lib/studentProfile/view.ts.
type Params = { params: Promise<{ id: string }> };
const notFound = () => NextResponse.json({ error: "Student not found. It may have been deleted." }, { status: 404 });
const PARTS = ["access", "attendance", "results", "marks", "fees", "counselling", "records"] as const;
type Part = (typeof PARTS)[number];
// Attendance reuses the department's session totals this long: opening several students of a class scans it once.
const ATTENDANCE_CACHE_MS = 5 * 60_000;

export async function GET(request: Request, { params }: Params) {
  try {
    const session = await requireCollegeMember(...PROFILE_ROLES, "COLLEGE_OFFICE");
    const { id } = await params;
    const query = new URL(request.url).searchParams;
    const part = query.get("part") as Part;
    if (!PARTS.includes(part)) return NextResponse.json({ error: "Unable to load this section. Refresh the page and try again." }, { status: 400 });
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(id)) return notFound();

    const db = getAdminDb();
    const cid = session.collegeId;
    const snap = await db.collection("colleges").doc(cid).collection("students").doc(id).get();
    if (!snap.exists) return notFound();
    const student = { ...(snap.data() as StudentRecord & { uid?: string }), id };
    const access = await profileViewAccess(db, session, student);
    if (!access || (part === "counselling" && !access.counselling)) return notFound();

    switch (part) {
      case "access":
        return NextResponse.json(access);
      case "attendance": {
        const semester = Number(query.get("semester")) || null;
        return NextResponse.json(await loadMenteeAttendance(db, cid, student, semester, { cacheMs: ATTENDANCE_CACHE_MS }));
      }
      case "results":
        return NextResponse.json(await loadMenteeResults(db, cid, id));
      case "marks": {
        const [internal, cie] = await Promise.all([loadMenteeInternalMarks(db, cid, student), loadStudentCie(db, cid, student)]);
        return NextResponse.json({ internal, cie });
      }
      case "fees":
        return NextResponse.json(await loadFees(db, cid, id));
      case "counselling":
        return NextResponse.json(await loadCounselling(db, cid, student));
      case "records": {
        const [certificates, permissions, lifecycle] = await Promise.all([
          loadCertificates(db, cid, id), loadPermissions(db, cid, student.uid), loadLifecycle(db, cid, id),
        ]);
        return NextResponse.json({ certificates, permissions, lifecycle });
      }
    }
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/[id]/profile-view GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
