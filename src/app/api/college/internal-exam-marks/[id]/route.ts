export const dynamic = "force-dynamic";

import { hodSeesYear } from "@/lib/departments/hodYear";
import { isCollegeAdminSession, onBehalfState } from "@/lib/exams/onBehalf";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { midEntryFor } from "@/lib/exams/midMarksEntryServer";
import { ceaValuesForBatch } from "@/lib/cea/marksServer";
import { cleanQuestionValues, paperTotal, questionMarksError, scaleToComponent } from "@/lib/exams/questionMarks";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { countEntered, resolveExamConfigForBatch } from "@/lib/exams/internalExamMarks";
import { resolveUserName } from "@/lib/budget/departmentScope";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import type { InternalExamMarkEntry, InternalExamMarksBatch } from "@/types";

const PRINCIPAL_TIER_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"];

// One batch with every student's marks and its Exam Cell configuration - what the list
// (GET /internal-exam-marks?meta=1) leaves out so it can stay small. Same visibility as the
// list: an HOD sees only SUBMITTED batches of their own department(s); the principal tier sees any.
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN");
    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const snap = await collegeRef.collection("internalExamMarks").doc(id).get();
    if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    const batch = { id: snap.id, ...snap.data() } as InternalExamMarksBatch & { id: string };
    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (batch.status !== "SUBMITTED" || !(await hodSeesYear(db, session.collegeId, scope, batch))) {
        return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
      }
    }
    const resolved = await resolveExamConfigForBatch(db, collegeRef, batch);
    return NextResponse.json({ batch, configuration: resolved?.config ?? null });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/internal-exam-marks/[id] GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember("PANEL_MEMBER", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN");
    const isPrincipalTier = PRINCIPAL_TIER_ROLES.includes(session.role);
    const body = (await readJsonBody(request)) as {
      entries?: { studentId: string; componentMarks: Record<string, number | null>; questionMarks?: Record<string, unknown>; absent?: Record<string, unknown> }[];
      submit?: boolean;
    };

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const ref = collegeRef.collection("internalExamMarks").doc(id);
    // Read, check and write in one transaction: the marks live in one `entries` list, so a second save (another tab,
    // an Exam Cell upload, a CIE sync) or a submit landing meanwhile would otherwise be overwritten.
    const outcome = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    // The loops below rewrite the entries sent, and a contended transaction runs again: work on a copy.
    const sent = structuredClone(body.entries);
    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }

    const existing = snap.data() as InternalExamMarksBatch;

    // Two entirely separate write paths share this endpoint:
    //  - the owning faculty, editing their own still-in-progress (DRAFT) batch
    //    and optionally submitting it — unchanged from before.
    //  - Principal/VP/Super Admin, correcting a batch the faculty has ALREADY
    //    submitted. HOD is never in PRINCIPAL_TIER_ROLES and has no path here
    //    at all — their access (see GET above) is read-only by construction,
    //    not by a check that could be bypassed.
    // The College Admin entering a faculty member's DRAFT marks on their behalf (a stalled section,
    // lib/exams/onBehalf.ts): the faculty's own path - save, submit - recorded as on behalf.
    const onBehalf = isPrincipalTier && isCollegeAdminSession(session) && existing.status === "DRAFT";
    if (isPrincipalTier && !onBehalf) {
      if (existing.status !== "SUBMITTED") {
        return NextResponse.json({ error: "Only already-submitted marks can be corrected here" }, { status: 409 });
      }
    } else if (!onBehalf) {
      if (existing.facultyId !== session.uid) {
        return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      }
      if (existing.status === "SUBMITTED") {
        return NextResponse.json({ error: "Marks have already been submitted and cannot be edited" }, { status: 409 });
      }
    }

    // The Exam Cell's configuration (shared by every subject in this course+
    // year) is re-fetched live on every save — it's the single source of
    // truth for which components exist and their maximums, so a stale client
    // can never write a value the current configuration wouldn't allow.
    const resolved = await resolveExamConfigForBatch(db, collegeRef, existing);
    if (!resolved) {
      return NextResponse.json(
        { error: "This course/year/branch's internal exam configuration is no longer available. Contact your Exam Cell." },
        { status: 404 }
      );
    }
    const { config } = resolved;
    const componentsById = new Map(config.components.map((c) => [c.id, c]));

    // A submitted sheet stays complete: a correction changes a mark, it never empties one.
    if (existing.status === "SUBMITTED" && (body.entries ?? []).some((e) => Object.values(e.componentMarks ?? {}).some((v) => v === null))) {
      return NextResponse.json({ error: "Unable to clear submitted marks. Enter the corrected mark." }, { status: 400 });
    }

    let entries: InternalExamMarkEntry[] = existing.entries;
    // Per-student, per-component before/after values — only populated (and
    // only meaningful) for a Principal-tier correction of already-submitted
    // marks; a faculty member filling in their own draft has no prior value
    // worth auditing.
    const changes: { studentId: string; studentName: string; componentId: string; componentName: string; from: number | null; to: number | null }[] = [];
    // A component taken from a Mid question paper: the marks per question are checked against the paper and the
    // component's total is worked out here (never trusted from the client).
    const { sheets, states: midEntry } = await midEntryFor(db, session.collegeId, existing, config);
    // A Mid's marks: the faculty enter them question by question, only while it's theirs to enter (FACULTY mode and
    // the Exam Cell has finalized the paper or set the questions); never as a typed total. The Exam Cell's uploads
    // go through mid-marks-upload, not here. Principal-tier corrections of submitted marks are unchanged.
    if (!isPrincipalTier || onBehalf) {
      for (const e of sent ?? []) {
        for (const cid of new Set([...Object.keys(e.componentMarks ?? {}), ...Object.keys(e.questionMarks ?? {}), ...Object.keys(e.absent ?? {})])) {
          const state = midEntry[cid] && onBehalf ? onBehalfState(midEntry[cid], !!sheets[cid]) : midEntry[cid];
          if (!state) continue;
          if (!state.facultyCanEdit) {
            const name = componentsById.get(cid)?.name ?? "This Mid";
            return NextResponse.json({ error: `${name}: ${state.note ?? "not open for entry."}` }, { status: 409 });
          }
          // Worked out from the question marks below - a typed total is ignored.
          if (e.componentMarks) delete e.componentMarks[cid];
        }
      }
    }
    const questionUpdates = new Map<string, Record<string, Record<string, number | null>>>();
    for (const e of sent ?? []) {
      if (!e.questionMarks) continue;
      for (const [cid, raw] of Object.entries(e.questionMarks)) {
        const sheet = sheets[cid];
        const comp = componentsById.get(cid);
        if (!sheet || !comp) continue;
        const values = cleanQuestionValues(sheet, raw);
        const bad = questionMarksError(sheet, values);
        if (bad) return NextResponse.json({ error: `${comp.name}: ${bad}` }, { status: 400 });
        const total = paperTotal(sheet, values);
        e.componentMarks = { ...(e.componentMarks ?? {}), [cid]: total == null ? null : scaleToComponent(total, sheet.paperMax, comp.maxMarks) };
        questionUpdates.set(e.studentId, { ...(questionUpdates.get(e.studentId) ?? {}), [cid]: values });
      }
    }
    // Absent in a Mid (question-wise components): counted as 0, its question marks cleared, shown "AB".
    const absentUpdates = new Map<string, Record<string, boolean>>();
    for (const e of sent ?? []) {
      for (const [cid, v] of Object.entries(e.absent ?? {})) {
        if (!sheets[cid] || !componentsById.has(cid)) continue;
        absentUpdates.set(e.studentId, { ...(absentUpdates.get(e.studentId) ?? {}), [cid]: v === true });
        if (v === true) {
          e.componentMarks = { ...(e.componentMarks ?? {}), [cid]: 0 };
          questionUpdates.set(e.studentId, { ...(questionUpdates.get(e.studentId) ?? {}), [cid]: {} });
        }
      }
    }
    if (sent) {
      const updates = new Map(sent.map((e) => [e.studentId, e.componentMarks]));
      for (const componentMarks of updates.values()) {
        for (const [componentId, marks] of Object.entries(componentMarks ?? {})) {
          if (marks === null) continue;
          const component = componentsById.get(componentId);
          // A component that's since been removed/renamed by the Exam Cell —
          // drop it below rather than trusting a stale client-sent value.
          if (!component) continue;
          if (typeof marks !== "number" || !Number.isFinite(marks) || marks < 0 || marks > component.maxMarks) {
            return NextResponse.json(
              { error: `${component.name} marks must be between 0 and ${component.maxMarks}` },
              { status: 400 }
            );
          }
        }
      }
      entries = existing.entries.map((e) => {
        const update = updates.get(e.studentId);
        if (!update) return e;
        // Only keep marks for components that still exist in the live config.
        const merged: Record<string, number | null> = { ...e.componentMarks };
        for (const [componentId, marks] of Object.entries(update)) {
          if (!componentsById.has(componentId)) continue;
          if (isPrincipalTier && !onBehalf && (e.componentMarks[componentId] ?? null) !== marks) {
            changes.push({
              studentId: e.studentId,
              studentName: e.name,
              componentId,
              componentName: componentsById.get(componentId)!.name,
              from: e.componentMarks[componentId] ?? null,
              to: marks,
            });
          }
          merged[componentId] = marks;
        }
        const q = questionUpdates.get(e.studentId);
        const ab = absentUpdates.get(e.studentId);
        let absentIn = e.absentIn;
        if (ab) {
          absentIn = { ...(e.absentIn ?? {}) };
          for (const [cid, v] of Object.entries(ab)) { if (v) absentIn[cid] = true; else delete absentIn[cid]; }
        }
        return {
          ...e, componentMarks: merged,
          ...(q ? { questionMarks: { ...(e.questionMarks ?? {}), ...q } } : {}),
          ...(absentIn ? { absentIn } : {}),
        };
      });
    }
    // R26 CEA: the component linked to CEA is worked out from the submitted CEA units - never typed.
    const cea = await ceaValuesForBatch(db, session.collegeId, existing, config);
    if (cea) entries = entries.map((e) => ({ ...e, componentMarks: { ...e.componentMarks, [cea.componentId]: cea.values.get(e.studentId) ?? null } }));
    const enteredCount = countEntered(entries, config);

    const now = new Date();
    const update: Record<string, unknown> = { entries, enteredCount, updatedAt: now };

    let actorName = "";
    if (onBehalf) {
      actorName = await resolveUserName(db, session.collegeId, session.uid);
      update.enteredOnBehalf = { byUid: session.uid, byName: actorName, at: now };
    }
    if (isPrincipalTier && !onBehalf && changes.length > 0) {
      actorName = await resolveUserName(db, session.collegeId, session.uid);
      update.lastModifiedBy = session.uid;
      update.lastModifiedByName = actorName;
      update.lastModifiedAt = now;
    } else if ((!isPrincipalTier || onBehalf) && body.submit) {
      if (enteredCount < existing.totalStudents || existing.totalStudents === 0) {
        return NextResponse.json(
          { error: "Enter marks for all students before submitting" },
          { status: 400 }
        );
      }
      update.status = "SUBMITTED";
      update.submittedAt = now;
      // Marks kept for students who left the section while it was a draft are not part of the submitted record.
      update.departedEntries = FieldValue.delete();
    }

    tx.update(ref, update);
    return { existing, config, update, changes, actorName, onBehalf, now };
    });
    if (outcome instanceof NextResponse) return outcome;
    const { existing, config, update, changes, actorName, onBehalf, now } = outcome;
    delete update.departedEntries;

    // Audit trail for Principal-tier corrections — reuses this college's
    // existing auditLogs collection (see e.g. budget-requests, faculty
    // routes) rather than a new mechanism. One entry per save, carrying the
    // full before/after diff so a silent overwrite is never possible to miss.
    if (onBehalf) {
      await writeAuditLogSafe(db, session.collegeId, {
        action: body.submit ? "INTERNAL_MARKS_SUBMITTED_ON_BEHALF" : "INTERNAL_MARKS_ENTERED_ON_BEHALF", performedBy: session.uid, performedByName: actorName, targetId: id,
        details: { subjectName: existing.subjectName, sectionName: existing.sectionName, facultyName: existing.facultyName },
      });
      if (body.submit) {
        await notify(db, session.collegeId, existing.facultyId, "INTERNAL_MARKS_ON_BEHALF", "Internal marks submitted for you",
          `${actorName} (College Admin) entered and submitted the internal marks of ${existing.subjectName}, section ${existing.sectionName}.`, "/panel/internal-exam");
      }
    }
    if (isPrincipalTier && !onBehalf && changes.length > 0) {
      await collegeRef.collection("auditLogs").add({
        collegeId: session.collegeId,
        action: "INTERNAL_EXAM_MARKS_CORRECTED",
        performedBy: session.uid,
        performedByName: actorName,
        targetId: id,
        details: {
          subjectName: existing.subjectName,
          sectionName: existing.sectionName,
          facultyName: existing.facultyName,
          changes,
        },
        timestamp: now,
      });
    }

    return NextResponse.json({
      batch: { ...existing, ...update, id },
      configuration: config,
    });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/internal-exam-marks/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
