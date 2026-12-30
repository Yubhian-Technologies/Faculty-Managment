export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { notify } from "@/lib/notify";
import { transferBlockers } from "@/lib/faculty/transfer";
import { canClaimTransfer, releaseClaim } from "@/lib/transferClaim";
import { executeTransfer, finishTransfer } from "@/lib/faculty/executeTransfer";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { applyHandover, sourceDepartments, type TransferRequest } from "@/lib/faculty/transferRequests";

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
    const ref = college.collection("facultyTransferRequests").doc(id);
    const r = (await ref.get()).data() as TransferRequest | undefined;
    if (!r) return NextResponse.json({ error: "Request not found. It may have been deleted." }, { status: 404 });

    const { scope, names } = await sourceDepartments(db, session.collegeId, session.uid);
    const allowed = action === "cancel" ? names.includes(r.fromDepartment) : scope.ownDepartmentNames.includes(r.toDepartment);
    if (!allowed) {
      return NextResponse.json({ error: action === "cancel" ? "Only the HOD who sends the faculty member can cancel this request." : `Only the HOD of ${r.toDepartment} can decide this request.` }, { status: 403 });
    }

    // Claim it, so two people (or a double click) can't both act.
    let resumed = false; // Accept run again on a request left in PROCESSING
    let handoverLeft: string[] = []; // what the earlier attempt could not hand over
    const claimed = await db.runTransaction(async (tx) => {
      const cur = (await tx.get(ref)).data() ?? {};
      if (!canClaimTransfer(cur, action)) return false;
      resumed = cur.status === "PROCESSING";
      handoverLeft = (cur.notMoved as string[] | undefined) ?? [];
      tx.update(ref, { status: action === "accept" ? "PROCESSING" : action === "reject" ? "REJECTED" : "CANCELLED", decidedBy: session.uid, decidedAt: new Date(), ...(note ? { decisionNote: note } : {}) });
      return true;
    });
    if (!claimed) return NextResponse.json({ error: "This request was already decided. Reload to see it." }, { status: 409 });

    try {
      const actor = ((await college.collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
      await ref.update({ decidedByName: actor });

      if (action !== "accept") {
        await writeAuditLogSafe(db, session.collegeId, {
          action: action === "reject" ? "FACULTY_TRANSFER_REJECTED" : "FACULTY_TRANSFER_CANCELLED", performedBy: session.uid, performedByName: actor, targetId: r.facultyId,
          details: { name: r.facultyName, from: r.fromDepartment, to: r.toDepartment, note },
        });
        if (action === "reject") {
          await notify(db, session.collegeId, r.requestedBy, "FACULTY_TRANSFERRED", "Transfer Rejected", `${r.toDepartment} did not accept ${r.facultyName}${note ? `: ${note}` : "."}`, "/hod/faculty/transfer").catch(() => undefined);
        }
        return NextResponse.json({ ok: true });
      }

      const fac = (await college.collection("facultyMembers").doc(r.facultyId).get()).data() as { department?: string; departmentId?: string; userUid?: string } | undefined;
      // The earlier attempt moved them and stopped: finish what follows the move.
      if (resumed && fac && (fac.department ?? "") === r.toDepartment) {
        await finishTransfer({
          db, collegeId: session.collegeId, facultyId: r.facultyId, from: { department: r.fromDepartment },
          to: { department: r.toDepartment, departmentId: r.toDepartmentId }, effectiveDate: istDateKey(), reason: r.reason,
          actor: { uid: session.uid, name: actor },
        });
        await ref.update({ status: "ACCEPTED" });
        return NextResponse.json({ ok: true, notMoved: handoverLeft });
      }
      if (!fac || (fac.department ?? "") !== r.fromDepartment) {
        await ref.update({ status: "CANCELLED", decisionNote: `No longer in ${r.fromDepartment}.` });
        return NextResponse.json({ error: `${r.facultyName} is no longer in ${r.fromDepartment}. The request is cancelled.` }, { status: 409 });
      }
      const blockers = await transferBlockers(db, session.collegeId, fac.userUid ?? null, r.fromDepartment, fac.departmentId);
      if (blockers.length) {
        await ref.update({ status: "PENDING" });
        return NextResponse.json({ error: `${r.facultyName} now holds a post in ${r.fromDepartment}. Change it in Role Assignments first, then accept.` }, { status: 409 });
      }
      const notMoved = await applyHandover(db, session, r, actor);
      await ref.update({ notMoved });
      await executeTransfer({
        db, collegeId: session.collegeId, facultyId: r.facultyId, from: { department: r.fromDepartment },
        to: { department: r.toDepartment, departmentId: r.toDepartmentId }, effectiveDate: istDateKey(), reason: r.reason,
        actor: { uid: session.uid, name: actor },
      });
      await ref.update({ status: "ACCEPTED", notMoved });
      if (notMoved.length) {
        await notify(db, session.collegeId, r.requestedBy, "FACULTY_TRANSFERRED", "Some Handovers Did Not Move", `${r.facultyName} moved to ${r.toDepartment}, but these stayed with them: ${notMoved.join(" ")}`, "/hod/faculty/transfer").catch(() => undefined);
      }
      return NextResponse.json({ ok: true, notMoved });
    } catch (err) {
      // Handovers already made stay made; accepting again finishes the rest.
      if (action === "accept") await releaseClaim(ref, college.collection("facultyMembers").doc(r.facultyId), r.toDepartment);
      throw err;
    }
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[faculty/transfer-requests/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
