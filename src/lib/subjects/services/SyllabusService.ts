import type { Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb, getAdminStorage } from "@/lib/firebase/admin";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { outcomeConflicts } from "@/lib/midBank/outcomes";
import { usedOutcomeRefs } from "@/lib/midBank/server";
import {
  HISTORY_MAX,
  cleanSyllabus,
  syllabusChanges,
  syllabusOutcomesId,
  syllabusStep,
  type SyllabusAction,
  type SyllabusActor,
} from "@/lib/subjects/syllabus";
import {
  ACADEMICS_ROLES,
  notifyAcademics,
  notifyHods,
  syllabusCol,
  syllabusRoleOf,
} from "@/lib/subjects/syllabusServer";
import { SubjectRequestError } from "./SubjectMasterService";
import type { Subject, SubjectSyllabus, SyllabusHistoryEntry } from "@/types";

export interface SyllabusActorContext {
  uid: string;
  role: string;
  collegeId: string;
  name: string;
}

/** Extracts the GCS object path from a Firebase Storage download URL for this bucket, or null. */
export function storagePathFromDownloadUrl(url: string | null | undefined, bucketName: string): string | null {
  if (!url) return null;
  const prefix = `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/`;
  if (!url.startsWith(prefix)) return null;
  const rest = url.slice(prefix.length);
  const qIdx = rest.indexOf("?");
  const encoded = qIdx >= 0 ? rest.slice(0, qIdx) : rest;
  try {
    const decoded = decodeURIComponent(encoded);
    return decoded.startsWith("subject-syllabi/") ? decoded : null;
  } catch {
    return null;
  }
}

/**
 * Cohesive service for Subject Syllabus (outcomes + workflow + PDF document).
 * All state transitions, optimistic concurrency checks, and PDF+history updates
 * execute inside a single Firestore transaction so HOD and Academics never race.
 */
export class SyllabusService {
  constructor(private db: Firestore = getAdminDb()) {}

  private subjectRef(collegeId: string, subjectId: string) {
    return this.db.collection("colleges").doc(collegeId).collection("subjects").doc(subjectId);
  }

  async getDetails(session: { uid: string; role: string; collegeId: string }, subjectId: string) {
    const [subjSnap, sylSnap] = await Promise.all([
      this.subjectRef(session.collegeId, subjectId).get(),
      syllabusCol(this.db, session.collegeId).doc(subjectId).get(),
    ]);
    if (!subjSnap.exists) throw new SubjectRequestError("Subject not found. It may have been deleted.", 404);
    const subject = { id: subjSnap.id, ...(subjSnap.data() as Omit<Subject, "id">) } as Subject;
    const { owners, isHod, isAcademics } = await syllabusRoleOf(this.db, session, subject);
    const syllabus = sylSnap.exists ? (sylSnap.data() as SubjectSyllabus) : null;
    const status = syllabus?.status ?? null;
    return {
      subject: {
        id: subject.id,
        name: subject.name,
        code: subject.code,
        courseName: subject.courseName ?? "",
        regulation: subject.regulation ?? "",
        syllabusUrl: subject.syllabusUrl ?? null,
        syllabusFileName: subject.syllabusFileName ?? null,
      },
      subjectDepartments: owners,
      syllabus,
      can: {
        hodEdit: isHod && (status === null || status === "DRAFT" || status === "RETURNED"),
        decide: isAcademics && status === "SUBMITTED",
        editFrozen: isAcademics && status === "FROZEN",
        isHod,
        isAcademics,
      },
    };
  }

  async saveOutcomes(p: {
    actor: SyllabusActorContext;
    subjectId: string;
    body: Record<string, unknown> & { baseVersion?: number };
  }): Promise<{ syllabus: SubjectSyllabus }> {
    const { actor, subjectId, body } = p;
    const subjSnap = await this.subjectRef(actor.collegeId, subjectId).get();
    if (!subjSnap.exists) throw new SubjectRequestError("Subject not found. It may have been deleted.", 404);
    const subject = { id: subjSnap.id, ...(subjSnap.data() as Omit<Subject, "id">) } as Subject;
    const { owners, isHod, isAcademics } = await syllabusRoleOf(this.db, actor, subject);
    if (owners.length === 0) throw new SubjectRequestError("Academics hasn't set this subject's Subject Department yet", 409);

    const sylActor: SyllabusActor | null = isAcademics ? "ACADEMICS" : isHod ? "HOD" : null;
    if (!sylActor) throw new SubjectRequestError("Only the HOD of this subject's department prepares its syllabus", 403);

    const { value, errors } = cleanSyllabus(body, sylActor === "ACADEMICS");
    if (errors.length) throw new SubjectRequestError(errors[0], 400);

    // Check Mid question-bank references for Academics edits on frozen syllabus.
    const usedRefs = sylActor === "ACADEMICS"
      ? await usedOutcomeRefs(this.db, actor.collegeId, syllabusOutcomesId(subjectId))
      : null;
    if (usedRefs) {
      const conflicts = outcomeConflicts(value, usedRefs);
      if (conflicts.length) throw new SubjectRequestError(conflicts[0], 409);
    }

    const ref = syllabusCol(this.db, actor.collegeId).doc(subjectId);
    const res = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap.exists ? (snap.data() as SubjectSyllabus) : null;
      if ((cur?.version ?? 0) !== Number(body.baseVersion ?? 0)) return { kind: "conflict" } as const;
      const step = syllabusStep(cur?.status ?? null, sylActor, "SAVE");
      if ("error" in step) return { kind: "refused", error: step.error } as const;

      const now = new Date().toISOString();
      const changes = cur && sylActor === "ACADEMICS" ? syllabusChanges(cur, value) : [];
      if (cur && sylActor === "ACADEMICS" && changes.length === 0) return { kind: "ok", saved: cur, changes } as const;

      const entry: SyllabusHistoryEntry = sylActor === "ACADEMICS"
        ? { at: now, byUid: actor.uid, byName: actor.name, role: "ACADEMICS", action: "EDITED_AFTER_FREEZE", changes }
        : { at: now, byUid: actor.uid, byName: actor.name, role: "HOD", action: "SAVED" };
      const history = sylActor === "ACADEMICS" ? [...(cur?.history ?? []), entry] : (cur?.history ?? []);
      const data: SubjectSyllabus = {
        subjectId,
        subjectName: subject.name,
        subjectCode: subject.code,
        courseName: subject.courseName ?? "",
        regulation: subject.regulation ?? "",
        ...value,
        unitCount: value.units.length,
        coCount: value.cos.length,
        status: step.status,
        version: (cur?.version ?? 0) + 1,
        returnRemarks: cur?.returnRemarks ?? null,
        submittedAt: cur?.submittedAt ?? null,
        submittedByName: cur?.submittedByName ?? null,
        frozenAt: cur?.frozenAt ?? null,
        frozenByName: cur?.frozenByName ?? null,
        updatedAt: now,
        updatedByUid: actor.uid,
        updatedByName: actor.name,
        history: history.slice(-HISTORY_MAX),
      };
      tx.set(ref, data);
      return { kind: "ok", saved: data, changes } as const;
    });

    if (res.kind === "conflict") throw new SubjectRequestError("Someone else saved this syllabus meanwhile - reload to see their version", 409);
    if (res.kind === "refused") throw new SubjectRequestError(res.error, 409);

    if (sylActor === "ACADEMICS" && res.changes.length) {
      await Promise.all([
        writeAuditLogSafe(this.db, actor.collegeId, {
          action: "SYLLABUS_CHANGED",
          performedBy: actor.uid,
          performedByName: actor.name,
          targetId: subjectId,
          details: { subject: `${subject.name} (${subject.code})`, changes: res.changes.map((x) => `${x.field}: ${x.before} -> ${x.after}`).slice(0, 50) },
        }),
        notifyHods(
          this.db,
          actor.collegeId,
          owners,
          "SYLLABUS_CHANGED",
          `Syllabus changed - ${subject.name}`,
          `${actor.name} (Academics) changed ${res.changes.length} item${res.changes.length === 1 ? "" : "s"} of the frozen syllabus of ${subject.name} (${subject.code}).`,
          subjectId,
        ),
      ]);
    }
    return { syllabus: res.saved };
  }

  async transition(p: {
    actor: SyllabusActorContext;
    subjectId: string;
    action: SyllabusAction;
    remarks?: string;
    baseVersion?: number;
  }): Promise<{ syllabus: SubjectSyllabus }> {
    const { actor, subjectId, action, baseVersion } = p;
    if (!["SUBMIT", "FREEZE", "RETURN"].includes(action)) {
      throw new SubjectRequestError("This action is not recognised. Reload the page and try again.", 400);
    }
    const subjSnap = await this.subjectRef(actor.collegeId, subjectId).get();
    if (!subjSnap.exists) throw new SubjectRequestError("Subject not found. It may have been deleted.", 404);
    const subject = { id: subjSnap.id, ...(subjSnap.data() as Omit<Subject, "id">) } as Subject;
    const { owners, isHod, isAcademics } = await syllabusRoleOf(this.db, actor, subject);

    const sylActor: SyllabusActor | null = action === "SUBMIT" ? (isHod ? "HOD" : null) : (isAcademics ? "ACADEMICS" : null);
    if (!sylActor) {
      throw new SubjectRequestError(
        action === "SUBMIT" ? "Only the HOD of this subject's department submits its syllabus" : "Only Academics freezes or returns a syllabus",
        403,
      );
    }
    const remarks = String(p.remarks ?? "").trim().slice(0, 1000);
    if (action === "RETURN" && !remarks) throw new SubjectRequestError("Say what needs changing", 400);

    const ref = syllabusCol(this.db, actor.collegeId).doc(subjectId);
    const res = await this.db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const cur = snap.exists ? (snap.data() as SubjectSyllabus) : null;
      if (!cur) return { kind: "refused", error: "Save the syllabus first" } as const;
      if (cur.version !== Number(baseVersion ?? 0)) return { kind: "conflict" } as const;
      const step = syllabusStep(cur.status, sylActor, action);
      if ("error" in step) return { kind: "refused", error: step.error } as const;
      if (action !== "RETURN") {
        const { errors } = cleanSyllabus(cur, true);
        if (errors.length) return { kind: "refused", error: errors[0] } as const;
      }
      const now = new Date().toISOString();
      const entry: SyllabusHistoryEntry = {
        at: now,
        byUid: actor.uid,
        byName: actor.name,
        role: sylActor,
        action: action === "SUBMIT" ? "SUBMITTED" : action === "FREEZE" ? "FROZEN" : "RETURNED",
        ...(remarks ? { remarks } : {}),
      };
      const next: SubjectSyllabus = {
        ...cur,
        unitCount: cur.units?.length ?? 0,
        coCount: cur.cos?.length ?? 0,
        status: step.status,
        version: cur.version + 1,
        updatedAt: now,
        updatedByUid: actor.uid,
        updatedByName: actor.name,
        ...(action === "SUBMIT" ? { submittedAt: now, submittedByName: actor.name, returnRemarks: null } : {}),
        ...(action === "FREEZE" ? { frozenAt: now, frozenByName: actor.name } : {}),
        ...(action === "RETURN" ? { returnRemarks: remarks } : {}),
        history: [...(cur.history ?? []), entry].slice(-HISTORY_MAX),
      };
      tx.set(ref, next);
      return { kind: "ok", saved: next } as const;
    });

    if (res.kind === "conflict") throw new SubjectRequestError("Someone else updated this syllabus meanwhile - reload to see it", 409);
    if (res.kind === "refused") throw new SubjectRequestError(res.error, 409);

    const label = `${subject.name} (${subject.code})`;
    const auditAction = action === "SUBMIT" ? "SYLLABUS_SUBMITTED" : action === "FREEZE" ? "SYLLABUS_FROZEN" : "SYLLABUS_RETURNED";
    await writeAuditLogSafe(this.db, actor.collegeId, {
      action: auditAction,
      performedBy: actor.uid,
      performedByName: actor.name,
      targetId: subjectId,
      details: { subject: label, ...(remarks ? { remarks } : {}) },
    });

    if (action === "SUBMIT") {
      await notifyAcademics(
        this.db,
        actor.collegeId,
        "SYLLABUS_SUBMITTED",
        `Syllabus submitted - ${subject.name}`,
        `${actor.name} submitted the syllabus of ${label} for freezing.`,
        subjectId,
      );
    } else if (action === "FREEZE") {
      await notifyHods(
        this.db,
        actor.collegeId,
        owners,
        "SYLLABUS_FROZEN",
        `Syllabus frozen - ${subject.name}`,
        `${actor.name} froze the syllabus of ${label}.`,
        subjectId,
      );
    } else {
      await notifyHods(
        this.db,
        actor.collegeId,
        owners,
        "SYLLABUS_RETURNED",
        `Syllabus returned - ${subject.name}`,
        `${actor.name} returned the syllabus of ${label}: ${remarks}`,
        subjectId,
      );
    }

    return { syllabus: res.saved };
  }

  /**
   * Atomically verifies role + syllabus freeze state and updates `subjects/{id}` PDF metadata
   * AND `subjectSyllabus/{id}` history (if frozen) in a single transaction.
   * Returns `previousUrl` so caller can clean up the superseded Storage object best-effort.
   */
  async setPdfDocument(p: {
    actor: SyllabusActorContext;
    subjectId: string;
    file: { url: string; fileName: string } | null;
  }): Promise<{ previousUrl: string | null }> {
    const { actor, subjectId, file } = p;
    const subjRef = this.subjectRef(actor.collegeId, subjectId);
    const sylRef = syllabusCol(this.db, actor.collegeId).doc(subjectId);

    // Pre-check ownership once outside tx (departments/HOD scope is slow-changing); status is re-checked INSIDE tx.
    const preSnap = await subjRef.get();
    if (!preSnap.exists) throw new SubjectRequestError("Subject not found. It may have been deleted.", 404);
    const preSubject = { id: preSnap.id, ...(preSnap.data() as Omit<Subject, "id">) } as Subject;
    if (!preSubject.courseId) throw new SubjectRequestError("Only Curriculum subjects have a syllabus here", 400);
    if (actor.role === "HOD") {
      const { isHod } = await syllabusRoleOf(this.db, actor, preSubject);
      if (!isHod) throw new SubjectRequestError("Only the HOD of this subject's department can change its syllabus", 403);
    }

    const result = await this.db.runTransaction(async (tx) => {
      const [sSnap, ySnap] = await Promise.all([tx.get(subjRef), tx.get(sylRef)]);
      if (!sSnap.exists) throw new SubjectRequestError("Subject not found. It may have been deleted.", 404);
      const curSubject = sSnap.data() as Subject;
      const curSyl = ySnap.exists ? (ySnap.data() as SubjectSyllabus) : null;
      const isAcademics = ACADEMICS_ROLES.includes(actor.role);
      if ((curSyl?.status === "SUBMITTED" || curSyl?.status === "FROZEN") && !isAcademics) {
        throw new SubjectRequestError(
          curSyl.status === "FROZEN"
            ? "The syllabus is frozen - only Academics can change it"
            : "The syllabus is with Academics for freezing - it can't be changed meanwhile",
          409,
        );
      }

      const now = new Date();
      tx.update(
        subjRef,
        file
          ? {
              syllabusUrl: file.url,
              syllabusFileName: file.fileName,
              syllabusUpdatedAt: now,
              syllabusUpdatedByName: actor.name,
              updatedAt: now,
            }
          : {
              syllabusUrl: FieldValue.delete(),
              syllabusFileName: FieldValue.delete(),
              syllabusUpdatedAt: FieldValue.delete(),
              syllabusUpdatedByName: FieldValue.delete(),
              updatedAt: now,
            },
      );

      if (curSyl?.status === "FROZEN") {
        const entry: SyllabusHistoryEntry = {
          at: now.toISOString(),
          byUid: actor.uid,
          byName: actor.name,
          role: "ACADEMICS",
          action: "PDF_CHANGED",
          changes: [{ field: "Syllabus PDF", before: curSubject.syllabusFileName || "-", after: file?.fileName ?? "(removed)" }],
        };
        tx.update(sylRef, { history: [...(curSyl.history ?? []), entry].slice(-HISTORY_MAX) });
      }

      return {
        previousUrl: curSubject.syllabusUrl ?? null,
        code: curSubject.code,
        name: curSubject.name,
        regulation: curSubject.regulation,
      };
    });

    await writeAuditLogSafe(this.db, actor.collegeId, {
      action: "SUBJECT_SYLLABUS_CHANGED",
      performedBy: actor.uid,
      performedByName: actor.name,
      targetId: subjectId,
      details: { code: result.code, name: result.name, regulation: result.regulation, file: file?.fileName ?? null },
    });

    // Best-effort cleanup of the superseded Storage blob so orphaned PDFs don't accumulate.
    const bucket = getAdminStorage().bucket();
    const oldPath = storagePathFromDownloadUrl(result.previousUrl, bucket.name);
    if (oldPath && (!file || !file.url.includes(encodeURIComponent(oldPath)))) {
      await bucket.file(oldPath).delete({ ignoreNotFound: true }).catch(() => {});
    }

    return { previousUrl: result.previousUrl };
  }
}
