export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { examConfigId, subjectTypeToExamType, loadExamConfig } from "@/lib/exams/internalExamMarks";
import { breakdownTotal, cleanCombineAs, midCombineError, ruleOf } from "@/lib/exams/midCombine";
import { resolveDepartmentCourseScope } from "@/lib/college/academicStructure";
import { notConfiguredMessage } from "@/lib/college/taughtYears";
import type { DepartmentCourseScope, ExamConfigComponent, ExamType, Subject } from "@/types";

const EXAM_TYPES: ExamType[] = ["THEORY", "LAB"];

// Broad read access — same role set already used for /api/college/subjects —
// so the Exam Cell dashboard, Principal/HOD oversight, and the Faculty
// Dashboard's Internal Exam module (which needs to read the config live) can
// all fetch this.
const READ_ROLES = ["EXAM_CELL", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "HOD", "PANEL_MEMBER", "COLLEGE_OFFICE"];

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...READ_ROLES);
    const { searchParams } = new URL(request.url);
    const subjectId = searchParams.get("subjectId");
    const courseId = searchParams.get("courseId");
    const year = searchParams.get("year");
    const examTypeParam = searchParams.get("examType") as ExamType | null;

    const db = getAdminDb();
    const coll = db.collection("colleges").doc(session.collegeId).collection("examConfigurations");

    // Convenience mode for callers that only know the subject (Faculty/HOD/
    // Principal's Internal Exam views) — resolve it to the course+year the
    // subject belongs to and Theory/Lab from the subject's own SubjectType
    // (see subjectTypeToExamType - never picked by the caller), then return
    // that shared branch-level config. A semester-scoped subject (no
    // courseId/year) has no branch-level config to resolve to, same as
    // before this doc-id change.
    if (subjectId) {
      const subjSnap = await db.collection("colleges").doc(session.collegeId).collection("subjects").doc(subjectId).get();
      const subject = subjSnap.exists ? (subjSnap.data() as Subject) : null;
      if (!subject?.courseId || subject.year == null) {
        return NextResponse.json({ configuration: null });
      }
      const examType = subjectTypeToExamType(subject.type);
      // The subject's own exception first, else the branch + year configuration.
      const configuration = await loadExamConfig(db.collection("colleges").doc(session.collegeId), { courseId: subject.courseId, year: subject.year, examType, subjectId });
      return NextResponse.json({ configuration });
    }

    // Single-document lookup requires all three dimensions - courseId+year
    // alone is now ambiguous (Theory and Lab are separate documents). A
    // caller with only courseId/year (none currently exist) falls through to
    // the list/filter query below instead of erroring.
    if (courseId && year && examTypeParam && EXAM_TYPES.includes(examTypeParam)) {
      const snap = await coll.doc(examConfigId(courseId, Number(year), examTypeParam)).get();
      return NextResponse.json({ configuration: snap.exists ? { id: snap.id, ...snap.data() } : null });
    }

    let query: FirebaseFirestore.Query = coll;
    if (courseId) query = query.where("courseId", "==", courseId);
    if (year) query = query.where("year", "==", Number(year));
    if (examTypeParam && EXAM_TYPES.includes(examTypeParam)) query = query.where("examType", "==", examTypeParam);

    const snap = await query.get();
    const configurations = snap.docs
      .map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => {
        const ac = a as { courseName?: string; department?: string; year?: number };
        const bc = b as { courseName?: string; department?: string; year?: number };
        return (
          (ac.courseName ?? "").localeCompare(bc.courseName ?? "") ||
          (ac.department ?? "").localeCompare(bc.department ?? "") ||
          (ac.year ?? 0) - (bc.year ?? 0)
        );
      });

    return NextResponse.json({ configurations });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/exam-configurations GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// Create-only, never an upsert — the document id is always
// `${courseId}_year${year}_${examType}` (one configuration per
// course+year+examType, i.e. per branch since courseId already pins the
// department), and it automatically covers every subject of that kind
// (Theory/Lab) taught under that course+year. Once that id exists, it's
// permanently locked to view-only on the Exam Cell dashboard (see
// exam-cell/configure/page.tsx's isViewOnly) — re-saving the same identity
// 409s below rather than silently editing it.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("EXAM_CELL", "SUPER_ADMIN");
    const body = (await readJsonBody(request)) as {
      courseId?: string;
      courseName?: string;
      department?: string;
      year?: number;
      examType?: ExamType;
      internalMaxMarks?: number;
      externalMaxMarks?: number;
      components?: (Omit<ExamConfigComponent, "id"> & { id?: string })[];
      status?: "ACTIVE" | "INACTIVE";
      midCombine?: unknown;
    };

    const {
      courseId, courseName, department, year, examType,
      internalMaxMarks, externalMaxMarks, components, status,
    } = body;
    const midCombine = ruleOf(body.midCombine);

    if (!courseId || !department || !year) {
      return NextResponse.json({ error: "courseId, department and year are required" }, { status: 400 });
    }
    if (!examType || !EXAM_TYPES.includes(examType)) {
      return NextResponse.json({ error: "examType must be THEORY or LAB" }, { status: 400 });
    }

    const db = getAdminDb();

    // The course+year combo must actually exist for a department that runs
    // it - resolveDepartmentCourseScope (per-course override included), never
    // a raw 1..durationYears span. Previously unchecked: Exam Cell could
    // create a configuration for a Course+Year+Department a department never
    // actually teaches (e.g. Basic Science, Year 3, on a shared 4-year
    // B.Tech course it only opens Year 1 of).
    const courseSnap = await db.collection("colleges").doc(session.collegeId).collection("courses").doc(courseId).get();
    if (!courseSnap.exists) return NextResponse.json({ error: "Course not found. It may have been deleted." }, { status: 404 });
    const course = courseSnap.data() as { departmentId?: string; catalogId?: string; durationYears?: number };
    if (course.durationYears != null && (year < 1 || year > course.durationYears)) {
      return NextResponse.json({ error: `Year must be between 1 and ${course.durationYears}` }, { status: 400 });
    }
    if (course.departmentId) {
      const deptSnap = await db.collection("colleges").doc(session.collegeId).collection("departments").doc(course.departmentId).get();
      if (deptSnap.exists) {
        const deptDoc = deptSnap.data() as { assignedYears?: number[]; secondaryDepartments?: string[]; courseScopes?: Record<string, DepartmentCourseScope> };
        const assignedYears = resolveDepartmentCourseScope(deptDoc, course.catalogId).assignedYears;
        // Empty = not configured, NOT unrestricted (lib/college/taughtYears.ts).
        if (!assignedYears.includes(Number(year))) {
          return NextResponse.json(
            {
              error: assignedYears.length === 0
                ? notConfiguredMessage(department, year, courseName)
                : `"${department}" is not assigned to teach Year ${year}`,
            },
            { status: 400 }
          );
        }
      }
    }

    if (typeof internalMaxMarks !== "number" || internalMaxMarks <= 0) {
      return NextResponse.json({ error: "Internal Maximum Marks must be a positive number" }, { status: 400 });
    }
    if (typeof externalMaxMarks !== "number" || externalMaxMarks < 0) {
      return NextResponse.json({ error: "External Maximum Marks must be a non-negative number" }, { status: 400 });
    }
    if (!Array.isArray(components) || components.length === 0) {
      return NextResponse.json({ error: "At least one internal marks component is required" }, { status: 400 });
    }
    for (const c of components) {
      if (!c.name?.trim()) {
        return NextResponse.json({ error: "Every component needs a name" }, { status: 400 });
      }
      if (typeof c.maxMarks !== "number" || c.maxMarks <= 0) {
        return NextResponse.json({ error: `"${c.name}" needs a positive maximum marks value` }, { status: 400 });
      }
    }
    // Under Best x 0.8 + Least x 0.2 the two Mid components count once (lib/exams/midCombine.ts).
    const asComps = components.map((c, i) => ({ id: c.id ?? String(i), maxMarks: c.maxMarks, isActive: c.isActive, combineAs: c.combineAs }));
    const combineError = midCombineError(asComps, midCombine);
    if (combineError) return NextResponse.json({ error: combineError }, { status: 400 });
    const activeTotal = breakdownTotal(asComps, midCombine);
    if (activeTotal !== internalMaxMarks) {
      return NextResponse.json(
        { error: `Breakdown total must equal the Internal Maximum Marks (${internalMaxMarks}). Current total: ${activeTotal}.` },
        { status: 400 }
      );
    }

    // requireCollegeMember only decodes the session cookie (uid/role/collegeId) —
    // the actor's display name lives in their Firestore user record.
    const actorSnap = await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get();
    const actorName = (actorSnap.data() as { name?: string } | undefined)?.name ?? "Exam Cell";

    const id = examConfigId(courseId, year, examType);
    const ref = db.collection("colleges").doc(session.collegeId).collection("examConfigurations").doc(id);
    const existingSnap = await ref.get();
    // Terminal guard - once a course+year+branch+examType has a saved
    // configuration, the Exam Cell dashboard locks it to view-only (see
    // exam-cell/configure/page.tsx's isViewOnly); enforced here too so it
    // can never be silently overwritten by a replayed/direct request either.
    if (existingSnap.exists) {
      return NextResponse.json(
        { error: "Configuration already done. This branch's configuration cannot be edited." },
        { status: 409 }
      );
    }
    const now = new Date();

    const normalizedComponents: ExamConfigComponent[] = components.map((c, i) => ({
      id: c.id || `c${i}_${Date.now().toString(36)}`,
      name: c.name.trim(),
      maxMarks: c.maxMarks,
      ...(c.description?.trim() ? { description: c.description.trim() } : {}),
      order: c.order ?? i,
      isActive: c.isActive !== false,
      ...(c.cea ? { cea: true } : Number.isInteger(c.midNumber) && c.midNumber! >= 1 && c.midNumber! <= 10 ? { midNumber: c.midNumber } : {}),
      ...cleanCombineAs(c, midCombine),
    }));

    // Written via .set() with a plain object (not typed against ExamConfiguration)
    // since createdAt/updatedAt are a native Date here — the Admin SDK converts
    // it to a Firestore Timestamp on write, matching every other route's convention.
    const data = {
      collegeId: session.collegeId,
      courseId,
      courseName: courseName ?? "",
      department,
      year,
      examType,
      internalMaxMarks,
      externalMaxMarks,
      components: normalizedComponents,
      midCombine,
      status: status ?? "ACTIVE",
      createdBy: session.uid,
      createdByName: actorName,
      updatedBy: session.uid,
      updatedByName: actorName,
      createdAt: now,
      updatedAt: now,
    };

    await ref.set(data);

    return NextResponse.json({ configuration: { id, ...data } }, { status: 201 });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/exam-configurations POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

/**
 * { id, componentId, midNumber | null, cea? } - a saved configuration's component takes its marks from Mid N's question
 * paper (question by question), from CEA (the R26 unit marks, added up and scaled), or goes back to one typed number. Nothing else of a saved configuration changes,
 * and marks already entered stay as they are.
 */
export async function PATCH(request: Request) {
  try {
    const session = await requireCollegeMember("EXAM_CELL", "SUPER_ADMIN");
    const body = (await readJsonBody(request)) as { id?: string; componentId?: string; midNumber?: number | null; cea?: boolean };
    const mid = body.midNumber == null ? null : Number(body.midNumber);
    if (mid !== null && !(Number.isInteger(mid) && mid >= 1 && mid <= 10)) return NextResponse.json({ error: "Pick a Mid" }, { status: 400 });
    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("examConfigurations").doc(String(body.id ?? ""));
    const done = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) return "NOT_FOUND";
      const comps = (snap.get("components") as ExamConfigComponent[] | undefined) ?? [];
      if (!comps.some((c) => c.id === body.componentId)) return "NO_COMPONENT";
      tx.update(ref, {
        components: comps.map((c) => {
          if (body.cea === true && c.id !== body.componentId && c.cea) { const { cea: _x, ...rest } = c; void _x; return rest; }
          if (c.id !== body.componentId) return c;
          const { midNumber: _old, cea: _cea, ...rest } = c; void _old; void _cea;
          // One CEA component per configuration.
          return body.cea === true ? { ...rest, cea: true } : mid ? { ...rest, midNumber: mid } : rest;
        }),
        updatedAt: new Date(),
      });
      return "OK";
    });
    if (done === "NOT_FOUND") return NextResponse.json({ error: "Configuration not found" }, { status: 404 });
    if (done === "NO_COMPONENT") return NextResponse.json({ error: "Component not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/exam-configurations PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
