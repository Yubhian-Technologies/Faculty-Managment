export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { facultyManageableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import { notify } from "@/lib/notify";
import { transferBlockers } from "@/lib/faculty/transfer";
import { canClaimTransfer, releaseClaim } from "@/lib/transferClaim";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { executeStaffTransfer, finishStaffTransfer, isTransferableStaff, type StaffTransferRec, type StaffTransferRequest } from "@/lib/supportingStaff/transfer";

// PATCH { action: "accept" | "reject" | "cancel", note? }
// accept / reject: the HOD of the target department. cancel: the HOD of the department the person is in.

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD");
    const { id } = await params;
    const body = (await readJsonBody(request)) as { action?: unknown; note?: unknown };
    const action = body.action;
    if (action !== "accept" && action !== "reject" && action !== "cancel") return NextResponse.json({ error: "Select Accept, Reject or Cancel." }, { status: 400 });
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const ref = college.collection("supportingStaffTransferRequests").doc(id);
    const r = (await ref.get()).data() as StaffTransferRequest | undefined;
    if (!r) return NextResponse.json({ error: "Request not found. It may have been deleted." }, { status: 404 });

    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
    const names = facultyManageableDepartmentNames(scope);
    const allowed = action === "cancel" ? names.includes(r.fromDepartment) : scope.ownDepartmentNames.includes(r.toDepartment);
    if (!allowed) {
      return NextResponse.json({ error: action === "cancel" ? "Only the HOD who sends the staff member can cancel this request." : `Only the HOD of ${r.toDepartment} can decide this request.` }, { status: 403 });
    }

    // Claim it, so two people (or a double click) can't both act.
    let resumed = false; // Accept run again on a request left in PROCESSING
    const claimed = await db.runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data() ?? {};
      if (!canClaimTransfer(cur, action)) return false;
      resumed = cur.status === "PROCESSING";
      tx.update(ref, { status: action === "accept" ? "PROCESSING" : action === "reject" ? "REJECTED" : "CANCELLED", decidedBy: session.uid, decidedAt: new Date(), ...(note ? { decisionNote: note } : {}) });
      return true;
    });
    if (!claimed) return NextResponse.json({ error: "This request was already decided. Reload to see it." }, { status: 409 });

    try {
      const actor = ((await college.collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
      await ref.update({ decidedByName: actor });

      if (action !== "accept") {
        await writeAuditLogSafe(db, session.collegeId, {
          action: action === "reject" ? "STAFF_TRANSFER_REJECTED" : "STAFF_TRANSFER_CANCELLED", performedBy: session.uid, performedByName: actor, targetId: r.staffId,
          details: { name: r.staffName, from: r.fromDepartment, to: r.toDepartment, note },
        });
        if (action === "reject") {
          await notify(db, session.collegeId, r.requestedBy, "STAFF_TRANSFERRED", "Transfer Rejected", `${r.toDepartment} did not accept ${r.staffName}${note ? `: ${note}` : "."}`, "/hod/supporting-staff/transfer").catch(() => undefined);
        }
        return NextResponse.json({ ok: true });
      }

      const rec = (await college.collection("supportingStaff").doc(r.staffId).get()).data() as StaffTransferRec | undefined;
      // The earlier attempt moved them and stopped: finish what follows the move.
      if (resumed && rec && (rec.department ?? "") === r.toDepartment) {
        await finishStaffTransfer({
          db, collegeId: session.collegeId, staffId: r.staffId, from: { department: r.fromDepartment },
          to: { department: r.toDepartment, departmentId: r.toDepartmentId }, effectiveDate: istDateKey(), reason: r.reason,
          actor: { uid: session.uid, name: actor },
        });
        await ref.update({ status: "ACCEPTED" });
        return NextResponse.json({ ok: true });
      }
      if (!rec || (rec.department ?? "") !== r.fromDepartment || !isTransferableStaff(rec)) {
        await ref.update({ status: "CANCELLED", decisionNote: `No longer in ${r.fromDepartment}.` });
        return NextResponse.json({ error: `${r.staffName} is no longer in ${r.fromDepartment}. The request is cancelled.` }, { status: 409 });
      }
      const blockers = await transferBlockers(db, session.collegeId, rec.userUid ?? null, r.fromDepartment, rec.departmentId);
      if (blockers.length) {
        await ref.update({ status: "PENDING" });
        return NextResponse.json({ error: `${r.staffName} now holds a post in ${r.fromDepartment}. Change it in Role Assignments first, then accept.` }, { status: 409 });
      }
      await executeStaffTransfer({
        db, collegeId: session.collegeId, staffId: r.staffId, from: { department: r.fromDepartment },
        to: { department: r.toDepartment, departmentId: r.toDepartmentId }, effectiveDate: istDateKey(), reason: r.reason,
        actor: { uid: session.uid, name: actor },
      });
      await ref.update({ status: "ACCEPTED" });
      return NextResponse.json({ ok: true });
    } catch (err) {
      // Accepting again finishes whatever did not complete.
      if (action === "accept") await releaseClaim(ref, college.collection("supportingStaff").doc(r.staffId), r.toDepartment);
      throw err;
    }
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    if (err instanceof Error && err.message === "CHANGED") return NextResponse.json({ error: "Someone changed this meanwhile. Reload and try again." }, { status: 409 });
    console.error("[supporting-staff/transfer-requests/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
