import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError, assertSameVersion } from "@/lib/approvals";
import { appendPermissionAuditInTx } from "./audit";
import {
  applyOnDutyToExistingSessions, presentSourceId, releaseOnDutyFromSessions, removeOnDutyInTx, swapOnDutyInTx,
} from "@/lib/studentAttendance/onDuty";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { notify } from "@/lib/notify";
import { loadYearRules, yearOwnerOf } from "@/lib/departments/yearOwnership";
import { headsRequest } from "./directory";
import { datesByPeriods, liveSessionTargets, sourceOf } from "./kind";
import { isOwnProofUrl, ownProofBucket } from "./rules";
import { isStudentOnly, oversees } from "./roles";
import {
  PERMISSION_KIND,
  type ActingUser,
  type PermissionPayload,
  type PermissionProof,
  type PermissionRequest,
} from "./types";
import { createPermissionEventSink, summary } from "./notifications";
import { ctxOf, engine, store } from "./wiring";

export type ProofReviewDecision = "VERIFY" | "RETURN" | "RECEIVED" | "REJECT";

const requesterLink = (type: string) => (type === "STUDENT" ? "/student/permissions" : "/panel/student-permissions");

async function notifyProofSubmitted(db: Firestore, collegeId: string, req: PermissionRequest) {
  try {
    const uids = new Set<string>();
    const owner = req.payload.students[0] ? yearOwnerOf(await loadYearRules(db, collegeId), req.scope, req.payload.students[0]) : req.scope;
    const dept = await db.collection("colleges").doc(collegeId).collection("departments").where("name", "==", owner).limit(1).get();
    const hodUid = (dept.docs[0]?.data() as { hodUid?: string } | undefined)?.hodUid;
    if (hodUid) uids.add(hodUid);
    for (const doc of await findUsersByRoles(db, collegeId, ["HOD", "DEPARTMENT_OFFICE"])) {
      const u = doc.data() as { department?: string; departments?: string[] };
      if (u.department === owner || u.departments?.includes(owner)) uids.add(doc.id);
    }
    const msg = `${req.requesterName} uploaded proof for ${summary(req.payload)}. Review it to mark attendance Present.`;
    for (const uid of uids) {
      if (uid === req.requesterUid) continue;
      await notify(db, collegeId, uid, "STUDENT_PERMISSION_PROOF_SUBMITTED", "Permission proof submitted", msg, "/hod/student-permissions");
    }
    for (const doc of await findUsersByRoles(db, collegeId, ["VICE_PRINCIPAL", "PRINCIPAL", "COLLEGE_ADMIN", "DIRECTOR"])) {
      if (doc.id === req.requesterUid) continue;
      await notify(db, collegeId, doc.id, "STUDENT_PERMISSION_PROOF_SUBMITTED", "Permission proof submitted", msg, "/principal/student-permissions");
    }
  } catch { /* best-effort */ }
}

async function notifyProofReviewed(db: Firestore, collegeId: string, req: PermissionRequest, decision: ProofReviewDecision, remark?: string) {
  try {
    const type = decision === "RETURN"
      ? "STUDENT_PERMISSION_PROOF_RETURNED"
      : decision === "REJECT"
        ? "STUDENT_PERMISSION_PROOF_REJECTED"
        : "STUDENT_PERMISSION_PROOF_VERIFIED";
    const title = decision === "RETURN"
      ? "Permission proof returned"
      : decision === "REJECT"
        ? "Permission proof rejected"
        : "Permission proof accepted";
    const verb = decision === "RETURN"
      ? `proof was returned${remark ? `: ${remark}` : ""}. Upload a new document`
      : decision === "REJECT"
        ? `proof was rejected${remark ? `: ${remark}` : ""} - attendance has been marked Absent`
        : decision === "RECEIVED"
          ? "documents were marked as received - attendance is now marked Present"
          : "proof was verified - attendance is now marked Present";
    const message = `${summary(req.payload)}: ${verb}.`;
    await notify(db, collegeId, req.requesterUid, type, title, message, requesterLink(req.requesterType));
    if (req.requesterType !== "STUDENT") {
      for (const s of req.payload.students) {
        if (s.uid && s.uid !== req.requesterUid) await notify(db, collegeId, s.uid, type, title, message, "/student/permissions");
      }
    }
  } catch { /* best-effort */ }
}

/** Requester uploads proof for an approved proof-after-event permission. */
export async function submitProof(
  db: Firestore, user: ActingUser, id: string, files: PermissionProof[]
): Promise<PermissionRequest> {
  if (!Array.isArray(files) || files.length === 0 || files.length > 5) {
    throw new ApprovalError("INVALID", "Upload between 1 and 5 proof files", 400);
  }
  const cleanFiles: PermissionProof[] = [];
  for (const f of files) {
    const url = typeof f?.url === "string" ? f.url.trim() : "";
    const name = typeof f?.name === "string" ? f.name.trim().slice(0, 200) : "";
    if (!url || !name || !isOwnProofUrl(url, user.collegeId, user.uid, ownProofBucket())) {
      throw new ApprovalError("INVALID", "Proof must be uploaded through this form", 400);
    }
    cleanFiles.push({ url, name });
  }

  const nowIso = new Date().toISOString();
  const updated = await store(db).update<PermissionPayload, PermissionRequest>(user.collegeId, id, async (current, tx) => {
    if (!current || current.kind !== PERMISSION_KIND) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
    if (current.requesterUid !== user.uid) throw new ApprovalError("FORBIDDEN", "Only the requester can upload proof", 403);
    if (current.status !== "APPROVED" || !current.payload.proofLater) {
      throw new ApprovalError("INVALID", "This request is not awaiting post-approval proof", 400);
    }
    const status = current.payload.afterProof?.status ?? "PENDING";
    if (status === "VERIFIED" || status === "REJECTED") {
      throw new ApprovalError("INVALID", "Proof has already been decided", 400);
    }

    const next: PermissionRequest = {
      ...current,
      payload: {
        ...current.payload,
        // The deadline belongs to the permission, not to one upload: it stays, so a returned proof is still chased.
        afterProof: { status: "SUBMITTED", files: cleanFiles, submittedAt: nowIso, ...(current.payload.afterProof?.dueDate ? { dueDate: current.payload.afterProof.dueDate } : {}) },
      },
      history: [...current.history, { action: "PROOF_SUBMIT", at: nowIso, actorUid: user.uid, actorName: user.name }],
      version: current.version + 1,
      updatedAt: nowIso,
    };
    appendPermissionAuditInTx(tx, db, user.collegeId, {
      requestId: current.id, action: "PROOF_SUBMITTED", actorUid: user.uid, actorName: user.name, actorRoles: [...user.roles], at: nowIso,
      meta: { files: cleanFiles.map((f) => f.name) },
    });
    return { next, result: next };
  });

  await notifyProofSubmitted(db, user.collegeId, updated);
  return updated;
}

/** HOD / Principal / Vice Principal reviews submitted proof, rejects it (-> Absent), or marks documents received (-> Present). */
export async function reviewProof(
  db: Firestore, user: ActingUser, id: string, decision: ProofReviewDecision, remark?: string, expectedVersion?: number
): Promise<PermissionRequest> {
  if (isStudentOnly(user.roles)) throw new ApprovalError("FORBIDDEN", "Unable to review this proof. You do not have access to it.", 403);
  const pre = await store(db).get<PermissionPayload>(user.collegeId, id);
  if (!pre || pre.kind !== PERMISSION_KIND) throw new ApprovalError("NOT_FOUND", "Request not found", 404);
  if (pre.requesterUid === user.uid) throw new ApprovalError("FORBIDDEN", "Unable to review the proof of your own request.", 403);
  const canReview = oversees(user.roles) || (await headsRequest(db, user.collegeId, user.uid, user.roles, pre));
  if (!canReview) throw new ApprovalError("FORBIDDEN", "Unable to review proof for this department. You do not have access to it.", 403);

  const trimmedRemark = remark?.trim();
  if ((decision === "RETURN" || decision === "REJECT") && !trimmedRemark) {
    throw new ApprovalError("REMARK_REQUIRED", decision === "RETURN" ? "Give a reason for returning the proof" : "Give a reason for rejecting the proof", 400);
  }

  const nowIso = new Date().toISOString();
  const updated = await store(db).update<PermissionPayload, PermissionRequest>(user.collegeId, id, async (current, tx) => {
    if (current.status !== "APPROVED" || !current.payload.proofLater) {
      throw new ApprovalError("INVALID", "This request is not awaiting post-approval proof", 400);
    }
    assertSameVersion(current, expectedVersion);
    const prev = current.payload.afterProof ?? { status: "PENDING" as const, files: [] };
    if (prev.status === "VERIFIED" || prev.status === "REJECTED") {
      throw new ApprovalError("INVALID", "Proof has already been decided", 400);
    }
    if ((decision === "RETURN" || decision === "REJECT") && prev.status !== "SUBMITTED") {
      throw new ApprovalError("INVALID", "No submitted proof to review", 400);
    }
    if (decision === "VERIFY" && (prev.status !== "SUBMITTED" || prev.files.length === 0)) {
      throw new ApprovalError("INVALID", "No proof has been uploaded yet. Mark documents as received instead.", 400);
    }

    const nextAfter = decision === "RETURN"
      ? { ...prev, status: "RETURNED" as const, decidedBy: { uid: user.uid, name: user.name }, decidedAt: nowIso, remark: trimmedRemark }
      : decision === "REJECT"
        ? { ...prev, status: "REJECTED" as const, decidedBy: { uid: user.uid, name: user.name }, decidedAt: nowIso, remark: trimmedRemark }
        : {
            ...prev,
            status: "VERIFIED" as const,
            decidedBy: { uid: user.uid, name: user.name },
            decidedAt: nowIso,
            ...(trimmedRemark ? { remark: trimmedRemark } : {}),
            ...(decision === "RECEIVED" ? { markedReceived: true } : {}),
          };

    const studentIds = current.payload.students.map((s) => s.id);
    if (decision === "REJECT") {
      removeOnDutyInTx(tx, db, user.collegeId, { sourceId: sourceOf(current.id), dates: current.payload.coverageDates, studentIds });
    } else if (decision !== "RETURN") {
      // Transition from mid-state ON_DUTY (Permission) -> PRESENT: one write per day (datesByPeriods covers every covered day).
      const presentSid = presentSourceId(sourceOf(current.id));
      for (const [periods, dates] of datesByPeriods(current.payload)) {
        swapOnDutyInTx(tx, db, user.collegeId, { fromSourceId: sourceOf(current.id), toSourceId: presentSid, dates, periods, studentIds });
      }
    }

    const [step, logged] = decision === "RETURN" ? ["PROOF_RETURN", "PROOF_RETURNED"] as const
      : decision === "REJECT" ? ["PROOF_REJECT", "PROOF_REJECTED"] as const
        : ["PROOF_VERIFY", "PROOF_VERIFIED"] as const;
    appendPermissionAuditInTx(tx, db, user.collegeId, {
      requestId: current.id, action: logged, actorUid: user.uid, actorName: user.name, actorRoles: [...user.roles], at: nowIso,
      ...(trimmedRemark ? { remark: trimmedRemark } : {}), ...(decision === "RECEIVED" ? { meta: { markedReceived: true } } : {}),
    });

    const next: PermissionRequest = {
      ...current,
      history: [...current.history, { action: step, at: nowIso, actorUid: user.uid, actorName: user.name, ...(trimmedRemark ? { remark: trimmedRemark } : {}) }],
      payload: { ...current.payload, afterProof: nextAfter, ...(decision !== "RETURN" ? { proofOpen: false } : {}) },
      ...(decision !== "RETURN" ? { effectStatus: "PENDING" as const, effectError: undefined } : {}),
      version: current.version + 1,
      updatedAt: nowIso,
    };
    return { next, result: next };
  });

  if (decision === "RETURN") {
    await notifyProofReviewed(db, user.collegeId, updated, decision, trimmedRemark);
    return updated;
  }

  let finished = updated;
  try {
    if (decision === "REJECT") {
      await releaseOnDutyFromSessions(db, user.collegeId, { dates: updated.payload.coverageDates, students: await liveSessionTargets(db, user.collegeId, updated.payload) });
    } else {
      for (const [periods, dates] of datesByPeriods(updated.payload)) {
        await applyOnDutyToExistingSessions(db, user.collegeId, { dates, periods, students: await liveSessionTargets(db, user.collegeId, updated.payload) });
      }
    }
    finished = await store(db).update<PermissionPayload, PermissionRequest>(user.collegeId, id, async (cur) => {
      const next: PermissionRequest = { ...cur, effectStatus: "APPLIED", effectError: undefined, version: cur.version + 1, updatedAt: new Date().toISOString() };
      return { next, result: next };
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    finished = await store(db).update<PermissionPayload, PermissionRequest>(user.collegeId, id, async (cur) => {
      const next: PermissionRequest = { ...cur, effectStatus: "FAILED", effectError: message.slice(0, 500), version: cur.version + 1, updatedAt: new Date().toISOString() };
      return { next, result: next };
    });
  }

  await notifyProofReviewed(db, user.collegeId, finished, decision, trimmedRemark);
  return finished;
}

/** The requester withdraws their APPROVED proof-later request before the proof is decided: it never counted, so all of it is released. */
export async function cancelApprovedAwaitingProof(
  db: Firestore, user: ActingUser, id: string
): Promise<PermissionRequest> {
  const nowIso = new Date().toISOString();
  const ctx = ctxOf(db, user);
  await store(db).update<PermissionPayload, PermissionRequest>(user.collegeId, id, async (current, tx) => {
    if (current.requesterUid !== user.uid) throw new ApprovalError("FORBIDDEN", "Only the person who raised a request can withdraw it", 403);
    const afterStatus = current.payload.afterProof?.status;
    if (current.status !== "APPROVED" || !current.payload.proofLater || afterStatus === "VERIFIED" || afterStatus === "REJECTED") {
      throw new ApprovalError("NOT_PENDING", "This request is no longer awaiting a decision", 409);
    }
    removeOnDutyInTx(tx, db, user.collegeId, {
      sourceId: sourceOf(current.id),
      dates: current.payload.coverageDates,
      studentIds: current.payload.students.map((s) => s.id),
    });
    const next: PermissionRequest = {
      ...current,
      status: "CANCELLED",
      payload: { ...current.payload, proofOpen: false },
      pendingKey: null,
      escalateAt: null,
      effectStatus: "PENDING",
      effectError: undefined,
      history: [...current.history, { action: "CANCEL", at: nowIso, actorUid: user.uid, actorName: user.name }],
      version: current.version + 1,
      updatedAt: nowIso,
    };
    return { next, result: next };
  });
  // Through the engine, so a release that fails or is cut off is recorded and retried like any other.
  const finished = await engine(db).retryEffects(ctx, { collegeId: user.collegeId, id });
  try { await createPermissionEventSink(db)(user.collegeId, "CANCELLED", finished); } catch { /* best-effort */ }
  return finished;
}
