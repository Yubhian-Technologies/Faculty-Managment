export const dynamic = "force-dynamic";

import { isStaleWrite, unchangedSince } from "@/lib/firestore/staleWrite";
import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actorOf } from "@/lib/audit/actorOf";
import { writeAuditLog } from "@/lib/audit/writeAuditLog";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { lifecycleCache } from "@/lib/students/lifecycleServer";
import { fetchSectionStudents, loadFormerMembers } from "@/lib/students/sectionRoster";
import { sortStudentsForList } from "@/lib/students/listOrder";
import { promotionVerdict, promotionWindow } from "@/lib/students/semesterPromotion";
import { invalidateSectionCountCache } from "@/lib/students/sectionCounts";
import type { Section, StudentRecord } from "@/types";

// Semester promotion (HOD within their own departments; Principal / VP / College Office / Super Admin any): once a
// semester has ended, the section's Regular students move to the next semester. Detained and discontinued students
// are listed but never promoted. Backlogs do not hold anyone back. The timetable, subjects and teaching assignments
// are not touched - they belong to the semester and apply by its dates. The last semester of a year is moved by
// Year Promotion (api/college/students/promote), which also sets the student's first semester of the new year.
// GET lists the section; POST promotes the ticked students.

const ROLES = ["HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE"] as const;
const MAX_STUDENTS = 400;

async function loadSection(db: FirebaseFirestore.Firestore, collegeId: string, sectionId: string) {
  const snap = await db.collection("colleges").doc(collegeId).collection("sections").doc(sectionId).get();
  return snap.exists ? ({ id: snap.id, ...(snap.data() as object) } as Section) : null;
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const sectionId = new URL(request.url).searchParams.get("sectionId") ?? "";
    if (!sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });
    const db = getAdminDb();
    const section = await loadSection(db, session.collegeId, sectionId);
    if (!section) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const who = { collegeId: session.collegeId, uid: session.uid, role: session.role, name: "" };
    const cache = await lifecycleCache(db, who);
    if (cache.hodCheck && !cache.hodCheck(section.department, section.year)) {
      return NextResponse.json({ error: "This section is outside your department." }, { status: 403 });
    }
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const timing = section.courseId ? await loadEffectiveTiming(db, session.collegeId, section.courseId, section.year) : null;
    const window = promotionWindow(timing, new Date(), section.year);
    const identity = { department: section.department, sectionName: section.name, year: section.year, courseId: section.courseId };
    const [roster, former] = await Promise.all([
      fetchSectionStudents(collegeRef, identity),
      loadFormerMembers(collegeRef, identity, new Set(), (_id, d) => ["DETAINED", "DISCONTINUED"].includes(String(d.status))),
    ]);
    const from = window.ok ? window.from : 0;
    const to = window.ok ? window.to : 0;
    const row = (s: StudentRecord & { id: string }) => {
      const v = window.ok ? promotionVerdict(s, from, to, section.year) : { eligible: false, reason: window.reason };
      return {
        id: s.id, rollNumber: s.rollNumber ?? "", name: s.name, status: s.status ?? "REGULAR",
        currentSemester: typeof s.currentSemester === "number" ? s.currentSemester : null,
        eligible: v.eligible, reason: v.reason ?? "", alreadyPromoted: !!(v as { alreadyPromoted?: boolean }).alreadyPromoted,
      };
    };
    const students = sortStudentsForList(roster).map(row);
    const notPromoted = sortStudentsForList(former).map(row).map((r) => ({ ...r, eligible: false, reason: r.reason || "Left this section" }));
    return NextResponse.json({
      section: { id: section.id, name: section.name, year: section.year, department: section.department, batch: section.batch ?? "" },
      window: window.ok ? { from, to, endedOn: window.endedOn } : { reason: window.reason },
      students, notPromoted,
    });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/semester-promotion GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  let countsOf: string | undefined;
  try {
    const session = await requireCollegeMember(...ROLES);
    const body = (await readJsonBody(request)) as { sectionId?: string; studentIds?: string[] };
    const studentIds = Array.isArray(body.studentIds) ? Array.from(new Set(body.studentIds.filter((x) => typeof x === "string" && x))) : [];
    if (!body.sectionId) return NextResponse.json({ error: "Select a section." }, { status: 400 });
    if (studentIds.length === 0) return NextResponse.json({ error: "Select at least one student." }, { status: 400 });
    if (studentIds.length > MAX_STUDENTS) return NextResponse.json({ error: `Select at most ${MAX_STUDENTS} students at a time.` }, { status: 400 });

    const db = getAdminDb();
    const section = await loadSection(db, session.collegeId, body.sectionId);
    if (!section) return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
    const actor = await actorOf(db, session.collegeId, session.uid, session.email);
    const who = { collegeId: session.collegeId, uid: session.uid, role: session.role, name: actor.name };
    const cache = await lifecycleCache(db, who);
    if (cache.hodCheck && !cache.hodCheck(section.department, section.year)) {
      return NextResponse.json({ error: "This section is outside your department." }, { status: 403 });
    }
    const timing = section.courseId ? await loadEffectiveTiming(db, session.collegeId, section.courseId, section.year) : null;
    const window = promotionWindow(timing, new Date(), section.year);
    if (!window.ok) return NextResponse.json({ error: window.reason }, { status: 400 });

    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const snaps = await Promise.all(studentIds.map((id) => collegeRef.collection("students").doc(id).get()));
    const now = new Date();
    const batch = new ChunkedBatch(db);
    const skipped: { id: string; name: string; reason: string }[] = [];
    let promoted = 0;
    for (const snap of snaps) {
      if (!snap.exists) { skipped.push({ id: snap.id, name: "", reason: "Student not found" }); continue; }
      const s = snap.data() as StudentRecord;
      const inSection = s.section === section.name && s.year === section.year && (s.department === section.department || s.secondaryDepartment === section.department);
      if (!inSection) { skipped.push({ id: snap.id, name: s.name, reason: `Not in section ${section.name}` }); continue; }
      const verdict = promotionVerdict(s, window.from, window.to, section.year);
      if (!verdict.eligible) { skipped.push({ id: snap.id, name: s.name, reason: verdict.reason ?? "Not eligible" }); continue; }
      batch.update(snap.ref, { currentSemester: window.to, semesterPromotedAt: now, updatedAt: now }, ...unchangedSince(snap));
      promoted += 1;
    }
    if (promoted > 0) await batch.commit();
    countsOf = session.collegeId; // student counts change with this write: cleared after it (finally)
    if (promoted > 0) {
      await writeAuditLog(db, session.collegeId, {
        action: "STUDENT_SEMESTER_PROMOTED", performedBy: session.uid, performedByName: actor.name, targetId: section.id,
        details: { section: section.name, year: section.year, department: section.department, fromSemester: window.from, toSemester: window.to, promoted, skipped: skipped.length },
      });
    }
    return NextResponse.json({ ok: true, promoted, skipped, from: window.from, to: window.to });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (isStaleWrite(err)) {
      return NextResponse.json({ error: "Unable to update every student: some records changed just now. Reload and try again." }, { status: 409 });
    }
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/students/semester-promotion POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  } finally {
    if (countsOf) await invalidateSectionCountCache(countsOf);
  }
}
