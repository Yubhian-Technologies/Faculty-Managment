export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { actingName } from "@/lib/auth/adminActor";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveEmployeeIdentity } from "@/lib/leave/identity";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { excuseLateCheckInByPermission } from "@/lib/attendance/shortPermissionLate";
import { notifyPermissionDecision } from "@/lib/leave/permissionNotify";
import { withUnitHeadMessage } from "@/lib/functionalUnits/leaveRoute";
import { canDecideStage, waitingStages } from "@/lib/leave/approvalRouting";
import { LEAVE_APPROVER_STAGE_LABELS } from "@/types/leave";
import { PENDING_PERMISSION_STATUSES, type PermissionRequest } from "@/types/permission";

const COL = "permissionRequests";

const ROLES = [
  "PANEL_MEMBER", "HOD", "VICE_PRINCIPAL", "PRINCIPAL", "MANAGEMENT",
  "COLLEGE_OFFICE", "COLLEGE_STAFF", "ACCOUNTS", "FINANCE", "ACADEMICS", "IQAC_COORDINATOR",
  "T_AND_P", "R_AND_D", "LIBRARY", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT",
] as const;

/** APPROVE / REJECT by the approver, or CANCEL by the requester. */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const { id } = await params;
    const body = (await readJsonBody(request)) as { action?: string; note?: string };
    const action = body.action;
    const note = (body.note ?? "").trim();

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection(COL).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    const req = { id, ...snap.data() } as PermissionRequest & { id: string };

    // Terminal guard - a decided request is never re-decided, the same rule
    // the hiring and leave flows apply.
    if (!PENDING_PERMISSION_STATUSES.includes(req.status)) {
      return NextResponse.json({ error: "This request has already been decided" }, { status: 409 });
    }

    if (action === "CANCEL") {
      if (req.uid !== session.uid) {
        return NextResponse.json({ error: "You can only cancel your own request" }, { status: 403 });
      }
      const cancelled = await db.runTransaction(async (tx) => {
        const now = (await tx.get(ref)).data() as PermissionRequest | undefined;
        if (!now || !PENDING_PERMISSION_STATUSES.includes(now.status)) return false;
        tx.update(ref, { status: "CANCELLED", pendingKey: null, updatedAt: new Date() });
        return true;
      });
      if (!cancelled) return NextResponse.json({ error: "This request has already been decided" }, { status: 409 });
      return NextResponse.json({ ok: true });
    }

    if (action !== "APPROVE" && action !== "REJECT") {
      return NextResponse.json({ error: "action must be APPROVE, REJECT or CANCEL" }, { status: 400 });
    }

    // Nobody decides their own, whatever role they hold.
    if (req.uid === session.uid) {
      return NextResponse.json({ error: "You can't decide your own permission request" }, { status: 403 });
    }

    // Whoever it was routed to decides it - any one of them when there are several.
    const stages = waitingStages(req);
    const senior = session.role === "PRINCIPAL" || session.role === "VICE_PRINCIPAL";
    if (stages.includes("HOD") && req.unitRoute) {
      // A Functional Unit member's permission: the unit head decides (api/college/functional-units/permissions); the HOD views it.
      if (!senior) return NextResponse.json({ error: withUnitHeadMessage(req.unitRoute), code: "WITH_UNIT_HEAD" }, { status: 403 });
    } else if (!canDecideStage(session.role, stages)) {
      const names = stages.map((s) => (s === "HOD" ? "the department's HOD" : `the ${LEAVE_APPROVER_STAGE_LABELS[s]}`));
      return NextResponse.json({ error: `This request is waiting on ${names.join(" or ")}` }, { status: 403 });
    } else if (session.role === "HOD") {
      const mine = await resolveEmployeeIdentity(db, session.collegeId, session.uid);
      const depts = await resolveHodDepartments(db, session.collegeId, session.uid);
      if (!req.department || (mine?.department !== req.department && !depts.includes(req.department))) {
        return NextResponse.json({ error: "That request belongs to another department" }, { status: 403 });
      }
    }

    if (action === "REJECT" && !note) {
      return NextResponse.json({ error: "A reason is required to reject" }, { status: 400 });
    }

    const deciderName = actingName(session, session.email) || "Approver";
    const updates = {
      status: action === "APPROVE" ? "APPROVED" : "REJECTED",
      pendingKey: null,
      decidedByUid: session.uid,
      decidedByName: deciderName,
      decidedAt: new Date(),
      ...(note ? { decisionNote: note } : {}),
      updatedAt: new Date(),
    };
    // Cancelled, decided or re-routed since it was read: nothing is written.
    const decided = await db.runTransaction(async (tx) => {
      const now = (await tx.get(ref)).data() as PermissionRequest | undefined;
      if (now?.status !== req.status) return false;
      tx.update(ref, updates);
      return true;
    });
    if (!decided) return NextResponse.json({ error: "This request was just cancelled or changed. Refresh and review it again." }, { status: 409 });

    // Approved after they checked in: the day is no longer late.
    if (action === "APPROVE") {
      try {
        await excuseLateCheckInByPermission(db, session.collegeId, req.uid, req.date);
      } catch (lateErr) {
        console.error("[leave/permissions PATCH] late excuse failed:", lateErr);
      }
    }

    try {
      await notifyPermissionDecision(
        db, session.collegeId,
        { ...req, decisionNote: note || undefined },
        action === "APPROVE",
        deciderName
      );
    } catch (notifyErr) {
      // The decision is recorded; a failed notification must not undo it.
      console.error("[leave/permissions PATCH] notify failed:", notifyErr);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/permissions PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
