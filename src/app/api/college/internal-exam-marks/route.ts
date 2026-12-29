export const dynamic = "force-dynamic";

import { compareSubjects } from "@/lib/subjects/subjectOrder";
import { hodYearViewer } from "@/lib/departments/hodYear";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { midEntryFor } from "@/lib/exams/midMarksEntryServer";
import { sectionRoster } from "@/lib/exams/sectionRoster";
import { ceaValuesForBatch } from "@/lib/cea/marksServer";
import { AggregateField } from "firebase-admin/firestore";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { countEntered, examConfigId, resolveExamTypeForSubject, loadExamConfig } from "@/lib/exams/internalExamMarks";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { canHodManageFacultyDepartment, getHodDepartmentScope, editableDepartmentNames } from "@/lib/departments/scope";
import type { ExamConfiguration, ExamType, InternalExamMarkEntry, InternalExamMarksBatch, Section, TeachingAssignment } from "@/types";

// HOD/Principal/VP/Super Admin oversight — view-only for everyone here (write
// access, for Principal/VP/Super Admin only, is on PATCH /[id] below). HOD is
// scoped to SUBMITTED marks within their own department + sub-departments,
// same as before. Principal/VP/Super Admin get every batch institution-wide
// regardless of status, so the dashboard can also surface a "Pending" (not
// yet submitted) count — they still can't act on a DRAFT batch since editing
// is gated to status === 'SUBMITTED' in the PATCH handler either way.
// Every batch created after courseId/courseName were added to
// InternalExamMarksBatch already carries them; only a batch saved before that
// (or from a semester-scoped assignment) needs the teachingAssignments
// fallback below.
//
// A batch holds EVERY student's marks (`entries`), so reading "all batches" is the heavy
// read. Callers therefore narrow it on the server:
//   ?stats=1                      -> just the college-wide counts (Firestore count()/sum() aggregates, no batch is sent)
//   ?year=&sectionName=&subjectId=&courseId=a,b&department=x,y
//                                 -> only the matching batches (year / section / subject / department are
//                                    Firestore filters; courseId is matched after the legacy-course fix-up below)
//   ?meta=1                       -> the batches without `entries` (the students' marks); GET /[id] opens one
//   &include=config               -> also the Exam Cell configuration of each returned batch (one read per
//                                    distinct course + year + Theory/Lab, instead of one request per batch)
// No query at all still returns everything, exactly as before.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const { searchParams } = new URL(request.url);
    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const coll = collegeRef.collection("internalExamMarks");

    let query: FirebaseFirestore.Query = coll;
    let hodSees: ((b: { department?: string; year?: number; courseId?: string }) => boolean) | null = null;
    let managesBranches = false;

    if (session.role === "HOD") {
      query = query.where("status", "==", "SUBMITTED");
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const departments = editableDepartmentNames(scope);
      if (departments.length === 0) {
        return NextResponse.json(searchParams.get("stats") === "1" ? { stats: { totalStudents: 0, submitted: 0, pending: 0 } } : { batches: [] });
      }
      query = query.where("department", "in", departments);
      hodSees = await hodYearViewer(db, session.collegeId, scope);
      managesBranches = departments.some((d) => !canHodManageFacultyDepartment(scope, d));
    }

    if (searchParams.get("stats") === "1") {
      // A branch managed for some years only can't be counted by department name: count its batches one by one.
      if (hodSees && managesBranches) {
        const rows = (await query.select("department", "year", "courseId", "totalStudents").get()).docs
          .map((d) => d.data() as InternalExamMarksBatch)
          .filter(hodSees);
        return NextResponse.json({
          stats: { submitted: rows.length, pending: 0, totalStudents: rows.reduce((n, b) => n + (Number(b.totalStudents) || 0), 0) },
        });
      }
      // Counts only - nothing but three numbers leaves the server.
      const [submitted, pending, students] = await Promise.all([
        query.where("status", "==", "SUBMITTED").count().get(),
        query.where("status", "==", "DRAFT").count().get(),
        query.aggregate({ total: AggregateField.sum("totalStudents") }).get(),
      ]);
      return NextResponse.json({
        stats: {
          submitted: submitted.data().count,
          pending: pending.data().count,
          totalStudents: Number(students.data().total ?? 0),
        },
      });
    }

    const yearParam = searchParams.get("year");
    const sectionNameParam = searchParams.get("sectionName");
    const subjectIdParam = searchParams.get("subjectId");
    const courseIds = (searchParams.get("courseId") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    const departmentNames = (searchParams.get("department") ?? "").split(",").map((x) => x.trim()).filter(Boolean);
    if (yearParam && Number.isFinite(Number(yearParam))) query = query.where("year", "==", Number(yearParam));
    if (sectionNameParam) query = query.where("sectionName", "==", sectionNameParam);
    if (subjectIdParam) query = query.where("subjectId", "==", subjectIdParam);
    // An HOD query already carries a `department in [...]`; a second `in` would not combine, so it is applied below.
    if (departmentNames.length > 0 && session.role !== "HOD") query = query.where("department", "in", departmentNames.slice(0, 30));

    const snap = await query.get();
    let rawBatches = snap.docs.map((d) => ({ id: d.id, ...d.data() } as InternalExamMarksBatch));
    if (hodSees) rawBatches = rawBatches.filter(hodSees);
    if (departmentNames.length > 0 && session.role === "HOD") {
      rawBatches = rawBatches.filter((b) => departmentNames.includes(b.department));
    }

    const legacyAssignmentIds = [...new Set(rawBatches.filter((b) => !b.courseId).map((b) => b.assignmentId))];
    const legacySnaps = await Promise.all(
      legacyAssignmentIds.map((aid) => collegeRef.collection("teachingAssignments").doc(aid).get())
    );
    const legacyByAssignmentId = new Map(
      legacySnaps
        .filter((s) => s.exists)
        .map((s) => {
          const a = s.data() as TeachingAssignment;
          return [s.id, { courseId: a.courseId ?? "", courseName: a.courseName ?? "" }];
        })
    );

    const batches = rawBatches
      .map((b) => (b.courseId ? b : { ...b, ...(legacyByAssignmentId.get(b.assignmentId) ?? { courseId: "", courseName: "" }) }))
      .filter((b) => courseIds.length === 0 || courseIds.includes(b.courseId ?? ""))
      .sort((a, b) => compareSubjects({ name: a.subjectName, code: a.subjectCode }, { name: b.subjectName, code: b.subjectCode }));

    // meta=1: the list without the students' marks (the bulk of every batch) - open one via GET /[id].
    if (searchParams.get("meta") === "1") {
      return NextResponse.json({ batches: batches.map((b) => ({ ...b, entries: [] })) });
    }

    if (searchParams.get("include") !== "config") return NextResponse.json({ batches });

    // The Exam Cell configuration of each batch, one read per distinct course + year + Theory/Lab.
    const examTypeBySubject = new Map<string, Promise<ExamType>>();
    const configByKey = new Map<string, Promise<ExamConfiguration | null>>();
    const configurations: Record<string, ExamConfiguration | null> = {};
    await Promise.all(batches.map(async (b) => {
      if (!b.courseId || b.year == null) { configurations[b.id] = null; return; }
      if (!examTypeBySubject.has(b.subjectId)) examTypeBySubject.set(b.subjectId, resolveExamTypeForSubject(collegeRef, b.subjectId));
      const examType = await examTypeBySubject.get(b.subjectId)!;
      // Keyed by subject too: a subject may carry its own exception.
      const id = `${examConfigId(b.courseId, b.year, examType)}|${b.subjectId}`;
      if (!configByKey.has(id)) {
        configByKey.set(id, loadExamConfig(collegeRef, { courseId: b.courseId, year: b.year, examType, subjectId: b.subjectId }));
      }
      configurations[b.id] = await configByKey.get(id)!;
    }));
    return NextResponse.json({ batches, configurations });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/internal-exam-marks GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const body = (await readJsonBody(request)) as { assignmentId?: string };
    const assignmentId = body.assignmentId?.trim();

    if (!assignmentId) {
      return NextResponse.json({ error: "assignmentId is required" }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    // Only load a subject this faculty member is currently (not historically)
    // assigned to teach — prevents loading an arbitrary assignment's roster.
    const assignmentSnap = await collegeRef.collection("teachingAssignments").doc(assignmentId).get();
    if (!assignmentSnap.exists) {
      return NextResponse.json({ error: "Teaching assignment not found. It may have been deleted." }, { status: 404 });
    }
    const assignment = assignmentSnap.data() as TeachingAssignment;
    // teachingAssignments.facultyId is the facultyMembers doc id, not the
    // login uid (see resolveFacultyMemberId) — resolve before comparing.
    const facultyMemberId = await resolveFacultyMemberId(db, session.collegeId, session.uid);
    if (assignment.facultyId !== facultyMemberId || assignment.isPast) {
      return NextResponse.json({ error: "You are not assigned to teach this subject" }, { status: 403 });
    }

    // Two independent teachingAssignments shapes (see TeachingAssignment):
    // course/section-scoped ones link to a real Section doc; semester-scoped
    // ones (HOD's "Teaching Assignments" page) only carry a free-text section
    // name, with no Section doc and no course "year" to resolve.
    let sectionId: string | undefined;
    let sectionName: string;
    let year: number | undefined;

    if (assignment.sectionId) {
      const sectionSnap = await collegeRef.collection("sections").doc(assignment.sectionId).get();
      if (!sectionSnap.exists) {
        return NextResponse.json({ error: "Section not found. It may have been deleted." }, { status: 404 });
      }
      const section = sectionSnap.data() as Section;
      sectionId = assignment.sectionId;
      sectionName = section.name;
      year = section.year;
    } else {
      sectionName = assignment.section?.trim() || "Section";
    }

    // The Exam Cell's configuration for this course+year (shared by every
    // subject taught under it) is the single source of truth for what
    // "internal marks" means here — no config, no marks entry. A semester-
    // scoped assignment has no courseId/year to resolve one by (it was never
    // reachable from the Exam Cell's Course→Year→Branch selector either).
    if (!assignment.courseId || year == null) {
      return NextResponse.json(
        { error: "This subject's internal exam has not been configured yet. Contact your Exam Cell." },
        { status: 404 }
      );
    }
    const examType = await resolveExamTypeForSubject(collegeRef, assignment.subjectId);
    const loaded = await loadExamConfig(collegeRef, { courseId: assignment.courseId, year, examType, subjectId: assignment.subjectId });
    if (!loaded) {
      return NextResponse.json(
        { error: "This course/year/branch's internal exam has not been configured yet. Contact your Exam Cell." },
        { status: 404 }
      );
    }
    const config = loaded;
    if (config.status !== "ACTIVE") {
      return NextResponse.json(
        { error: "This course/year/branch's internal exam configuration is currently inactive. Contact your Exam Cell." },
        { status: 404 }
      );
    }

    // One batch per assignment (== per faculty+section+subject) — the config
    // itself (not the batch) owns the marks structure, so there's no longer a
    // separate "exam sitting" to distinguish batches by.
    const id = assignmentId;
    const ref = collegeRef.collection("internalExamMarks").doc(id);
    const now = new Date();
    const existingSnap = await ref.get();
    // Components linked to a Mid: their question columns (the finalized paper, else the Exam Cell's layout) and
    // where entry stands - who enters (faculty / Exam Cell), open or not yet (lib/exams/midMarksEntry.ts).
    const { sheets, states: midEntry } = await midEntryFor(db, session.collegeId, {
      subjectId: assignment.subjectId, department: assignment.department, year: year ?? undefined, semester: assignment.timetableSemester,
      examCellLocks: (existingSnap.data() as { examCellLocks?: Record<string, unknown> } | undefined)?.examCellLocks,
    }, config);

    // Current roster, ordered for a stable S.No. column (lib/exams/sectionRoster.ts - shared with CEA marks).
    const students = await sectionRoster(collegeRef, { department: assignment.department, sectionName, courseId: assignment.courseId, year, db, subjectId: assignment.subjectId, semester: assignment.timetableSemester, batch: (assignment as { electiveBatch?: string }).electiveBatch });

    // R26 CEA: the component linked to CEA comes from the submitted CEA units (worked out, never typed).
    const cea = await ceaValuesForBatch(db, session.collegeId, { assignmentId, subjectId: assignment.subjectId }, config);
    const withCea = (e: InternalExamMarkEntry): InternalExamMarkEntry =>
      cea ? { ...e, componentMarks: { ...e.componentMarks, [cea.componentId]: cea.values.get(e.studentId) ?? null } } : e;

    if (!existingSnap.exists) {
      const entries: InternalExamMarkEntry[] = students.map((s) => withCea({
        studentId: s.id,
        rollNumber: s.rollNumber,
        name: s.name,
        componentMarks: {},
      }));

      const batch = {
        collegeId: session.collegeId,
        department: assignment.department,
        assignmentId,
        ...(sectionId ? { sectionId } : {}),
        sectionName,
        ...(year != null ? { year } : {}),
        courseId: assignment.courseId,
        courseName: assignment.courseName ?? "",
        subjectId: assignment.subjectId,
        subjectName: assignment.subjectName,
        subjectCode: assignment.subjectCode,
        facultyId: session.uid,
        facultyName: assignment.facultyName ?? "",
        status: "DRAFT" as const,
        entries,
        totalStudents: entries.length,
        enteredCount: countEntered(entries, config),
        submittedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      // Only if still missing: an Exam Cell upload may have created it, with marks, a moment ago.
      await db.runTransaction(async (tx) => { if (!(await tx.get(ref)).exists) tx.set(ref, batch); });
      return NextResponse.json({ batch: { id, ...batch }, configuration: config, sheets, midEntry }, { status: 201 });
    }

    const existing = existingSnap.data() as InternalExamMarksBatch;

    // Roster may have changed since the batch was created (student added/moved
    // section) — reconcile while still a draft, preserving marks already
    // entered for students who are still in the section. Once submitted, the
    // batch is a locked record and is returned exactly as-is.
    if (existing.status === "DRAFT") {
      // In a transaction, from the sheet as it is now: a save landing meanwhile must not be overwritten.
      const current = await db.runTransaction(async (tx) => {
        const batch = (await tx.get(ref)).data() as InternalExamMarksBatch;
        if (batch.status !== "DRAFT") return batch;
        // A student who left the section (detained, moved) keeps their marks aside, and gets them back on return.
        const kept = new Map([...(batch.departedEntries ?? []), ...batch.entries].map((e) => [e.studentId, e]));
        const entries: InternalExamMarkEntry[] = students.map((s) => withCea({
          studentId: s.id,
          rollNumber: s.rollNumber,
          name: s.name,
          componentMarks: kept.get(s.id)?.componentMarks ?? {},
          ...(kept.get(s.id)?.questionMarks ? { questionMarks: kept.get(s.id)!.questionMarks } : {}),
          ...(kept.get(s.id)?.absentIn ? { absentIn: kept.get(s.id)!.absentIn } : {}),
        }));
        const onRoster = new Set(students.map((s) => s.id));
        const departedEntries = [...kept.values()].filter((e) => !onRoster.has(e.studentId)
          && (Object.values(e.componentMarks ?? {}).some((v) => v != null) || !!e.questionMarks || !!e.absentIn));
        const enteredCount = countEntered(entries, config);
        tx.update(ref, { entries, departedEntries, totalStudents: entries.length, enteredCount, updatedAt: now });
        return { ...batch, entries, totalStudents: entries.length, enteredCount };
      });
      const { departedEntries: _departed, ...batch } = current;
      void _departed;
      return NextResponse.json({ batch: { ...batch, id }, configuration: config, sheets, midEntry });
    }

    return NextResponse.json({ batch: { ...existing, id }, configuration: config, sheets, midEntry });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/internal-exam-marks POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
