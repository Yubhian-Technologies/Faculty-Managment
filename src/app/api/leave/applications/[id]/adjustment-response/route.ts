export const dynamic = "force-dynamic";

import { autoApproveLeadershipLeave } from "@/lib/leave/autoApprove";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { approverOf, awaitingApprovalText } from "@/lib/leave/approvalWaiting";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { allAdjustmentsAccepted, deriveSubstituteStatus, notifyPendingApprover } from "@/lib/leave/adjustmentRequests";
import { loadUnavailability, findSubstituteConflicts, describeSubstituteConflict } from "@/lib/leave/availability";
import { notify } from "@/lib/notify";
import { invalidateSubstitutionCache } from "@/lib/leave/periodCoverage";
import { LEAVE_EXPIRED_MESSAGE, expireLeaveRequests, isExpiredPending } from "@/lib/leave/expiry";
import type { LeaveRequest, PeriodSubstitution } from "@/types/leave";

// The named substitute/handover person's own accept/decline on ONE
// LeaveRequest - see types/leave.ts's AdjustmentRequest and PENDING_ACCEPTANCE.
// Accepting is what actually lets the request move on to its real approver
// once every other named person has also accepted; declining sends it back
// to the requester to pick someone else (see REVISE_ADJUSTMENT in
// applications/[id]/route.ts) rather than forwarding it anywhere.
//
// A SUBSTITUTE assignee covering several periods can respond PARTIAL - accept
// the rest, decline only the ones listed in `declinedPeriods` - instead of an
// all-or-nothing ACCEPT/DECLINE of the whole bundle. HANDOVER has no periods
// to split, so only ACCEPT/DECLINE apply there.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const body = (await readJsonBody(request)) as {
      response?: "ACCEPT" | "DECLINE" | "PARTIAL";
      declinedPeriods?: { date: string; timetableSlotId: string }[];
      declineReason?: string;
      /** College Admin only: answer the named person's pending request on their behalf. */
      assigneeUid?: string;
    };
    if (body.response !== "ACCEPT" && body.response !== "DECLINE" && body.response !== "PARTIAL") {
      return NextResponse.json({ error: "response must be ACCEPT, DECLINE or PARTIAL" }, { status: 400 });
    }

    const db = getAdminDb();
    const ref = REQUESTS_COL(session.collegeId, db).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    const seen = { id: snap.id, ...snap.data() } as LeaveRequest;

    // Never decided before its first leave day: expired, nothing left to accept.
    if (isExpiredPending(seen)) {
      await expireLeaveRequests(db, session.collegeId, [seen]);
      return NextResponse.json({ error: LEAVE_EXPIRED_MESSAGE }, { status: 409 });
    }
    // Recorded in ONE transaction on a fresh read: two people answering together must not overwrite each other, and an
    // answer must never put back a request that was cancelled or decided meanwhile.
    const outcome = await db.runTransaction(async (tx) => {
      const current = await tx.get(ref);
      if (!current.exists) return { refused: NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 }) };
      const req = { id: current.id, ...current.data() } as LeaveRequest;

      // PENDING_ACCEPTANCE: the requester's own original submission (or a
      // still-pending revise) - see applications/route.ts POST. PENDING_HOD /
      // APPROVED: a HOD/Principal's own later PROPOSE_COVERAGE, which never
      // moves the request's overall status - only the entry lookup below
      // (must actually have a PENDING entry for this caller) gates it.
      if (req.status !== "PENDING_ACCEPTANCE" && req.status !== "PENDING_HOD" && req.status !== "APPROVED") {
        return { refused: NextResponse.json({ error: "This request is no longer awaiting acceptance" }, { status: 400 }) };
      }
      const list = req.adjustmentRequests ?? [];
      // The College Admin may answer for the named person (a stalled leave): recorded as on behalf, and they are told.
      const onBehalf = session.realRole === "COLLEGE_ADMIN" && typeof body.assigneeUid === "string" && body.assigneeUid !== session.uid;
      if (onBehalf && req.uid === session.uid) return { refused: NextResponse.json({ error: "You can't answer for your own leave." }, { status: 400 }) };
      const answeringFor = onBehalf ? (body.assigneeUid as string) : session.uid;
      const idx = list.findIndex((a) => a.assigneeUid === answeringFor && a.status === "PENDING");
      if (idx === -1) {
        return { refused: NextResponse.json({ error: "You have no pending adjustment request on this leave" }, { status: 404 }) };
      }
      const entry = list[idx];
      if (body.response === "PARTIAL" && entry.kind !== "SUBSTITUTE") {
        return { refused: NextResponse.json({ error: "PARTIAL only applies to a substitute's individual periods" }, { status: 400 }) };
      }

      const now = new Date();
      const nowTs = now as unknown as LeaveRequest["createdAt"];
      const updated = [...list];
      let declinedCount = 0;

      if (entry.kind === "SUBSTITUTE") {
        const declinedKeys = new Set((body.declinedPeriods ?? []).map((p) => `${p.date}|${p.timetableSlotId}`));
        const periods = (entry.periods ?? []).map((p) => {
          const key = `${p.date}|${p.timetableSlotId}`;
          const status = body.response === "ACCEPT" ? "ACCEPTED"
            : body.response === "DECLINE" ? "DECLINED"
            : declinedKeys.has(key) ? "DECLINED" : "ACCEPTED"; // PARTIAL
          if (status === "DECLINED") declinedCount++;
          return { ...p, status } as typeof p;
        });
        updated[idx] = {
          ...entry, periods, status: deriveSubstituteStatus(periods), respondedAt: nowTs,
          ...(onBehalf ? { respondedOnBehalfBy: session.uid } : {}),
          ...(declinedCount > 0 && body.declineReason?.trim() ? { declineReason: body.declineReason.trim() } : {}),
        };
      } else {
        declinedCount = body.response === "DECLINE" ? 1 : 0;
        updated[idx] = {
          ...entry,
          status: body.response === "ACCEPT" ? "ACCEPTED" : "DECLINED",
          respondedAt: nowTs,
          ...(onBehalf ? { respondedOnBehalfBy: session.uid } : {}),
          ...(body.response === "DECLINE" && body.declineReason?.trim() ? { declineReason: body.declineReason.trim() } : {}),
        };
      }

      // If any of the periods just responded to were a HOD/Principal PROPOSE_COVERAGE
      // proposal (not the requester's own original picks), commit the ACCEPTED
      // ones into the real periodSubstitutions now and drop every one of them -
      // accepted or declined - from pendingPeriodSubstitutions; a decline just
      // needs the HOD/Principal to propose someone else for that period.
      let periodSubstitutions = req.periodSubstitutions;
      let pendingPeriodSubstitutions = req.pendingPeriodSubstitutions;
      // Everything this acceptance is about to move from "proposed" to "really
      // covering" - re-checked against live data below before it is written.
      const committing: PeriodSubstitution[] = [];
      if (entry.kind === "SUBSTITUTE" && pendingPeriodSubstitutions?.length) {
        const thisEntryKeys = new Set((entry.periods ?? []).map((p) => `${p.date}|${p.timetableSlotId}`));
        const acceptedKeys = new Set(
          (updated[idx].periods ?? []).filter((p) => p.status === "ACCEPTED").map((p) => `${p.date}|${p.timetableSlotId}`)
        );
        const currentByKey = new Map((periodSubstitutions ?? []).map((p) => [`${p.date}|${p.timetableSlotId}`, p]));
        const remainingPending = [];
        let touched = false;
        for (const p of pendingPeriodSubstitutions) {
          const key = `${p.date}|${p.timetableSlotId}`;
          if (!thisEntryKeys.has(key)) { remainingPending.push(p); continue; }
          touched = true;
          if (acceptedKeys.has(key)) { currentByKey.set(key, p); committing.push(p); }
        }
        if (touched) {
          periodSubstitutions = Array.from(currentByKey.values());
          pendingPeriodSubstitutions = remainingPending;
        }
      }

      // The proposal was checked for clashes when it was MADE. Between then and
      // now the same person can have been given this exact period by a different
      // leave request or adjustment - and accepting used to commit it regardless,
      // leaving two people booked for one class. Re-check against live data, with
      // this request excluded so its own pending picks don't look like a clash.
      if (committing.length > 0) {
        const dates = committing.map((p) => p.date).sort();
        const unavailability = await loadUnavailability(
          db, session.collegeId, dates[0], dates[dates.length - 1], { excludeRequestId: id }
        );
        const conflicts = findSubstituteConflicts(
          committing.map((p) => ({
            substituteFacultyId: p.substituteFacultyId,
            substituteFacultyName: p.substituteFacultyName,
            date: p.date,
            periodNumber: p.periodNumber,
            subjectName: p.subjectName,
            subjectId: p.subjectId,
            sectionId: p.sectionId,
          })),
          { isCoveringAt: (facultyId, date, period) => unavailability.isCoveringAt(facultyId, date, period, req.uid) }
        );
        if (conflicts.length > 0) {
          return { refused: NextResponse.json({ error: describeSubstituteConflict(conflicts[0]) }, { status: 409 }) };
        }
      }

      const nowAllAccepted = req.status === "PENDING_ACCEPTANCE" && updated[idx].status === "ACCEPTED" && allAdjustmentsAccepted(updated);
      tx.update(ref, {
        adjustmentRequests: updated,
        updatedAt: now,
        ...(periodSubstitutions !== req.periodSubstitutions ? { periodSubstitutions } : {}),
        ...(pendingPeriodSubstitutions !== req.pendingPeriodSubstitutions ? { pendingPeriodSubstitutions } : {}),
        ...(nowAllAccepted ? { status: req.postAcceptanceStatus } : {}),
      });

      return { req, entry, updated, declinedCount, nowAllAccepted, onBehalf, answeringFor, idx };
    });
    if (outcome.refused) return outcome.refused;
    const { req, entry, updated, declinedCount, nowAllAccepted, onBehalf, answeringFor, idx } = outcome;

    // The last acceptance on a leadership post holder's leave approves it (lib/leave/autoApprove.ts).
    const autoApproved = nowAllAccepted && await autoApproveLeadershipLeave(db, session.collegeId, id);

    const what = entry.kind === "SUBSTITUTE" ? "cover your class(es)" : "be your handover contact";
    if (declinedCount === 0) {
      // Accepting is not approving: say who still has to decide, and by when.
      const stage = autoApproved ? "APPROVED" : nowAllAccepted ? req.postAcceptanceStatus : req.status;
      const waiting = awaitingApprovalText(stage, req.fromDate, req.unitRoute, req.approverStages, undefined, req.approverPost, req);
      const then = stage === "PENDING_ACCEPTANCE" ? approverOf(req.postAcceptanceStatus, req.unitRoute, req.approverStages, req.approverPost) : null;
      await notify(
        db, session.collegeId, req.uid, "ADJUSTMENT_ACCEPTED", waiting ? `Adjustment Accepted - ${approverOf(stage, req.unitRoute, req.approverStages, req.approverPost)} Approval Needed` : "Adjustment Accepted",
        `${entry.assigneeName} accepted your request to ${what} during your leave.` +
          (waiting ? ` ${waiting}` : then ? ` ${then} approval is needed once everyone has accepted.` : ""),
        "/panel/leave"
      );
      if (nowAllAccepted && !autoApproved && req.postAcceptanceStatus) {
        await notifyPendingApprover(db, session.collegeId, req.postAcceptanceStatus, req);
      }
    } else {
      const partial = entry.kind === "SUBSTITUTE" && declinedCount < (entry.periods?.length ?? 0);
      await notify(
        db, session.collegeId, req.uid, "ADJUSTMENT_DECLINED", "Adjustment Declined",
        `${entry.assigneeName} declined ${partial ? `${declinedCount} of ${entry.periods?.length} period(s)` : `your request to ${what}`} during your leave` +
          (updated[idx].declineReason ? ` (${updated[idx].declineReason})` : "") + " - pick someone else to continue.",
        "/panel/leave"
      );
    }

    if (onBehalf) {
      const adminName = ((await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "College Admin";
      const what = body.response === "ACCEPT" ? "accepted" : body.response === "DECLINE" ? "declined" : "answered (some periods declined)";
      await writeAuditLogSafe(db, session.collegeId, {
        action: "LEAVE_ADJUSTMENT_ANSWERED_ON_BEHALF", performedBy: session.uid, performedByName: adminName, targetId: id,
        details: { assignee: entry.assigneeName, kind: entry.kind, response: body.response, applicant: req.employeeName },
      });
      await notify(db, session.collegeId, answeringFor, "LEAVE_ADJUSTMENT_ON_BEHALF", "Leave adjustment answered for you",
        `${adminName} (College Admin) ${what} the ${entry.kind === "SUBSTITUTE" ? "class adjustment" : "handover"} asked of you for ${req.employeeName}'s leave.`, "/leave/adjustments");
    }
    // An accepted period is in force at once (even before the leave is approved): today's classes show it now.
    if (entry.kind === "SUBSTITUTE") invalidateSubstitutionCache(session.collegeId);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/applications/[id]/adjustment-response POST]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
