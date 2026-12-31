import type { Firestore } from "firebase-admin/firestore";
import { currentStage, stageOptions } from "@/lib/approvals";
import type { ApprovalRequest, EngineEvent, EventSink, StageId } from "@/lib/approvals";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { resolveLoginUidForFacultyMember } from "@/lib/faculty/resolveFacultyMemberId";
import { batchNotify, notify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import { loadYearRules, yearOwnerOf } from "@/lib/departments/yearOwnership";
import { recipientsForModule } from "@/lib/departments/officeDelegateRecipients";
import { stageName, type PermissionPayload, type PermissionStage } from "./types";

// Turns engine events into in-app notifications. Best-effort by contract (the
// engine swallows anything thrown here), so a failing notification can never
// block or undo a decision.

const STAGE_LINK: Record<PermissionStage, string> = {
  CLASS_INCHARGE: "/panel/student-permissions",
  DELEGATED_FACULTY: "/panel/student-permissions",
  MENTOR: "/panel/student-permissions",
  HOD: "/hod/student-permissions",
  VICE_PRINCIPAL: "/principal/student-permissions",
  PRINCIPAL: "/principal/student-permissions",
};

export const requesterLink = (type: string) => (type === "STUDENT" ? "/student/permissions" : "/panel/student-permissions");

/** Login uids of whoever can act at `stage` for this request. */
export async function approversOf(db: Firestore, collegeId: string, stage: StageId, req: ApprovalRequest<PermissionPayload>): Promise<string[]> {
  if (stage === "CLASS_INCHARGE") {
    const id = req.payload.inchargeUid;
    return id ? [await resolveLoginUidForFacultyMember(db, collegeId, id)] : [];
  }
  if (stage === "MENTOR") return req.payload.mentorUid ? [req.payload.mentorUid] : [];
  if (stage === "DELEGATED_FACULTY" && req.payload.delegatedFacultyUid) return [req.payload.delegatedFacultyUid];
  if (stage === "HOD") {
    const uids = new Set<string>();
    const owner = req.payload.students[0] ? yearOwnerOf(await loadYearRules(db, collegeId), req.scope, req.payload.students[0]) : req.scope;
    const dept = await db.collection("colleges").doc(collegeId).collection("departments").where("name", "==", owner).limit(1).get();
    const hodUid = (dept.docs[0]?.data() as { hodUid?: string } | undefined)?.hodUid;
    if (hodUid) uids.add(hodUid);
    // Department Office heads and seat-holders aren't always recorded as hodUid - but a delegate is asked only when their
    // HOD gave them Student Permissions (someone given attendance editing alone is not).
    const found = await findUsersByRoles(db, collegeId, ["HOD", "DEPARTMENT_OFFICE"]);
    for (const uid of await recipientsForModule(db, collegeId, found, owner, "/hod/student-permissions")) uids.add(uid);
    return Array.from(uids);
  }
  if (stage === "VICE_PRINCIPAL") return (await findUsersByRoles(db, collegeId, ["VICE_PRINCIPAL"])).map((d) => d.id);
  if (stage === "PRINCIPAL") return (await findUsersByRoles(db, collegeId, ["PRINCIPAL", "COLLEGE_ADMIN", "DIRECTOR"])).map((d) => d.id);
  return [];
}

export const summary = (p: PermissionPayload) =>
  `${p.title} (${p.fromDate === p.toDate ? dmy(p.fromDate) : `${dmy(p.fromDate)} to ${dmy(p.toDate)}`}, ${p.students.length} student${p.students.length === 1 ? "" : "s"})`;

const GUIDE_EVENTS: Partial<Record<EngineEvent, string>> = {
  SUBMITTED: "was raised under your guidance", APPROVED: "was approved", REJECTED: "was rejected", REVOKED: "was revoked", CANCELLED: "was withdrawn",
};

export function createPermissionEventSink(db: Firestore): EventSink<PermissionPayload> {
  return async (collegeId: string, event: EngineEvent, req: ApprovalRequest<PermissionPayload>) => {
    const p = req.payload;
    const last = req.history[req.history.length - 1];

    // The faculty guide hears when it is raised and how it ends. They are only told - never asked to decide.
    if (p.guideUid && p.guideUid !== req.requesterUid && GUIDE_EVENTS[event]) {
      await notify(db, collegeId, p.guideUid, "STUDENT_PERMISSION_GUIDE", "Permission request under your guidance",
        `${req.requesterName}: ${summary(p)} ${GUIDE_EVENTS[event]}. See it under Permissions > Involving Me.`, "/panel/student-permissions");
    }

    if (event === "SUBMITTED" || event === "ADVANCED" || event === "ESCALATED") {
      const stage = currentStage(req);
      if (!stage) return;
      const who = req.requesterType === "STUDENT" ? req.requesterName : `${req.requesterName} (faculty)`;
      // Each approver of an either / or step is told once, with the page for the seat that reaches them.
      const links = new Map<string, string>();
      for (const option of stageOptions(stage)) {
        for (const uid of await approversOf(db, collegeId, option, req)) if (!links.has(uid)) links.set(uid, STAGE_LINK[option as PermissionStage] ?? "/principal/student-permissions");
      }
      for (const [uid, link] of links) {
        if (uid === req.requesterUid) continue;
        await notify(db, collegeId, uid, "STUDENT_PERMISSION_PENDING", "Permission request awaiting your decision",
          event === "ESCALATED"
            ? `${who}: ${summary(p)} - nobody at the level below answered in time, so it now waits for you (${stageName(stage)}).`
            : `${who}: ${summary(p)} - awaiting ${stageName(stage)}${p.late ? " (short notice)" : ""}.`, link);
      }
      return;
    }

    const approvedVerb = p.proofLater
      ? "approved (Permission / On Duty) - upload your proof after the event to mark attendance Present"
      : "approved - attendance will show Permission for the covered periods";
    const outcome: Record<string, { type: string; title: string; verb: string }> = {
      APPROVED: { type: "STUDENT_PERMISSION_APPROVED", title: "Permission approved", verb: approvedVerb },
      REJECTED: { type: "STUDENT_PERMISSION_REJECTED", title: "Permission rejected", verb: `rejected${last?.remark ? `: ${last.remark}` : ""}` },
      REVOKED: { type: "STUDENT_PERMISSION_REVOKED", title: "Permission withdrawn", verb: `withdrawn${p.revokedFrom ? ` from ${p.revokedFrom.time} on ${dmy(p.revokedFrom.date)}; ${p.revokedFrom.pastAttendance === "REMOVE" ? "attendance already recorded under it was removed" : "attendance already taken is unchanged"}` : ""}${last?.remark ? `: ${last.remark}` : ""}` },
      CANCELLED: { type: "STUDENT_PERMISSION_CANCELLED", title: "Permission request withdrawn", verb: last && last.actorUid !== req.requesterUid ? `withdrawn by ${last.actorName}${last.remark ? `: ${last.remark}` : ""}` : "withdrawn by the requester" },
    };
    const o = outcome[event];
    if (!o) return;
    const message = `${summary(p)} was ${o.verb}.`;
    await notify(db, collegeId, req.requesterUid, o.type, o.title, message, requesterLink(req.requesterType));
    // A faculty-raised request also tells each student it covers.
    // A withdrawal matters to them only if they had been told it was approved.
    const wasApproved = req.history.some((h) => h.action === "APPROVE");
    if (req.requesterType !== "STUDENT" && (event !== "CANCELLED" || wasApproved)) {
      // Batched: one write per student in turn kept a large group's approval waiting past the request time limit.
      const uids = p.students.flatMap((s) => (s.uid && s.uid !== req.requesterUid ? [s.uid] : []));
      await batchNotify(db, collegeId, uids, o.type, o.title, message, "/student/permissions");
    }
  };
}
