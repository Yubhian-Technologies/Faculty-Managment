export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { getAdminDb } from "@/lib/firebase/admin";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { istDateKey } from "@/lib/attendance/istTime";
import { sendWindow } from "@/lib/attendance/regularization";
import { approverOf, listInbox, listMine, loadLeaveChoices, loadPerson, pendingDaysOf, personDaysForApprover, sendRegularization } from "@/lib/attendance/regularizationServer";
import { findMissedDays, reasonSenderOf } from "@/lib/attendance/checkInReasonsServer";
import { REGULARIZATION_ROLES, regularizationErrorResponse, regularizationViewer } from "./http";

// A pending attendance day (Not Checked In / Not Checked Out) put right - lib/attendance/regularization.ts.
// GET ?view=mine (default) = the caller's own requests + the leave types + the days still open to send;
// GET ?view=inbox = the requests the caller decides (HOD: their departments; Principal / VP; unit heads).
// GET ?view=check-in = { days }: the caller's days not checked out that the check-in screen asks a reason for first.
// GET ?view=person&uid= = one person's pending days + requests, for someone who decides them (else canDecide false).
// POST { date, ask: { type: REASON | LEAVE, reason, leaveTypeCode?, half?, claimedCheckIn?, claimedCheckOut? } } = send one
// for the caller's own day (the uid always comes from the session).
export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    const { session, viewer } = await regularizationViewer(db, await requireCollegeMember(...REGULARIZATION_ROLES));
    const view = new URL(request.url).searchParams.get("view") ?? "mine";
    if (view === "inbox") {
      const [rows, leaveTypes] = await Promise.all([listInbox(db, session.collegeId, viewer), loadLeaveChoices(db, session.collegeId)]);
      return NextResponse.json({ rows, leaveTypes });
    }
    if (view === "check-in") {
      const today = istDateKey(new Date());
      const days = await findMissedDays(db, session.collegeId, session.uid, today);
      const sender = days.length > 0 ? await reasonSenderOf(db, session.collegeId, session.uid) : null;
      return NextResponse.json({ days: sender ? days : [] });
    }
    if (view === "person") {
      const uid = new URL(request.url).searchParams.get("uid") ?? "";
      const found = uid ? await personDaysForApprover(db, session.collegeId, viewer, uid) : null;
      if (!found) return NextResponse.json({ pendingDays: [], rows: [], canDecide: false });
      return NextResponse.json({ ...found, canDecide: true, leaveTypes: await loadLeaveChoices(db, session.collegeId) });
    }
    const window = sendWindow(istDateKey(new Date()));
    const person = await loadPerson(db, session.collegeId, session.uid);
    const [rows, leaveTypes, pendingDays] = await Promise.all([
      listMine(db, session.collegeId, session.uid),
      loadLeaveChoices(db, session.collegeId),
      person && approverOf(person) ? pendingDaysOf(db, session.collegeId, person, window) : Promise.resolve([]),
    ]);
    return NextResponse.json({ rows, leaveTypes, window, pendingDays });
  } catch (err) {
    return regularizationErrorResponse(err, "college/attendance/regularizations GET");
  }
}

export async function POST(request: Request) {
  try {
    const db = getAdminDb();
    const session = await requireCollegeMember(...REGULARIZATION_ROLES);
    const body = (await readJsonBody(request)) as { date?: unknown; ask?: unknown };
    const doc = await sendRegularization(db, session.collegeId, session.uid, body);
    return NextResponse.json({ regularization: doc });
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    return regularizationErrorResponse(err, "college/attendance/regularizations POST");
  }
}
