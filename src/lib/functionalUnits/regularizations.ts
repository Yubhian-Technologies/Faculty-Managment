// Functional Units - the unit head's attendance regularizations (lib/attendance/regularization.ts): the days a
// member did not check in / out, sent to the unit head (approver UNIT_HEAD, `unitRoute` on the request). The
// requests live in each member's own college; one `unitRoute.approverUnitId in` query per campus college, as the
// leave / permission inbox. A waiting request from the older Forgot Check-Out step is listed too. Who may decide is
// live (canDecideUnitRoute: the approving unit's head now, or its main unit's head).

import type { Firestore } from "firebase-admin/firestore";
import {
  RegularizationError, decideRegularization, fromForgot, loadLeaveChoices, regularizationsCol, returnRegularization, type Authorize,
} from "@/lib/attendance/regularizationServer";
import type { LeaveChoice } from "@/lib/attendance/regularization";
import type { AttendanceRegularization } from "@/types/attendanceRegularization";
import { locationColleges } from "@/lib/visitorPasses/server";
import { UnitError } from "./rules";
import { canDecideUnitRoute } from "./leaveRoute";
import { decidingUnitIds, routed } from "./inbox";
import type { Actor } from "./server";

export type UnitRegularizationRow = AttendanceRegularization & { collegeId: string; collegeName: string };

export async function unitRegularizationInbox(db: Firestore, actor: Actor, unitId: string | null): Promise<{ rows: UnitRegularizationRow[]; leaveTypes: Record<string, LeaveChoice[]> }> {
  const ids = await decidingUnitIds(db, actor, unitId);
  const [regs, legacy] = await Promise.all([
    routed<AttendanceRegularization>(db, actor, "attendanceRegularizations", ids),
    routed<Parameters<typeof fromForgot>[1]>(db, actor, "forgotCheckOuts", ids),
  ]);
  const rows: UnitRegularizationRow[] = regs.filter((r) => r.status === "PENDING" && r.uid !== actor.uid);
  const taken = new Set(regs.map((r) => `${r.collegeId}/${r.id}`));
  const older = legacy.filter((f) => f.status === "PENDING" && f.uid !== actor.uid && !taken.has(`${f.collegeId}/${f.id}`));
  if (older.length > 0) {
    // An older request may have been taken over by a regularization not routed to this unit any more.
    const snaps = await db.getAll(...older.map((f) => regularizationsCol(db, f.collegeId).doc(f.id)));
    older.forEach((f, i) => {
      if (!snaps[i].exists) rows.push({ ...fromForgot(f.id, f), collegeId: f.collegeId, collegeName: f.collegeName });
    });
  }
  const colleges = [...new Set(rows.map((r) => r.collegeId))];
  const choices = await Promise.all(colleges.map((c) => loadLeaveChoices(db, c)));
  return {
    rows: rows.sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name)),
    leaveTypes: Object.fromEntries(colleges.map((c, i) => [c, choices[i]])),
  };
}

/** DECIDE / RETURN a member's day in the member's college. */
export async function actOnUnitRegularization(db: Firestore, actor: Actor, collegeId: string, id: string, body: Record<string, unknown>): Promise<AttendanceRegularization | null> {
  if (actor.kind !== "STAFF") throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
  if (!/^[A-Za-z0-9_-]{1,140}_\d{4}-\d{2}-\d{2}$/.test(id) || !(await locationColleges(db, actor.locationId)).some((c) => c.id === collegeId)) {
    throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
  }
  let unitName = "";
  const authorize: Authorize = async (r) => {
    if (!r.unitRoute || !(await canDecideUnitRoute(db, actor, r.unitRoute))) return false;
    unitName = r.unitRoute.approverUnitName;
    return true;
  };
  // The name is settled once authorized; the viewer object is read after that by the decision / notification.
  const viewer = { uid: actor.uid, role: "UNIT_HEAD", get name() { return `${actor.name} (Unit Head${unitName ? `, ${unitName}` : ""})`; } };
  try {
    if (body.action === "DECIDE") return await decideRegularization(db, collegeId, viewer, { id, decision: body.decision, version: body.version }, authorize);
    if (body.action === "RETURN") {
      await returnRegularization(db, collegeId, viewer, id, typeof body.remarks === "string" ? body.remarks : "", authorize);
      return null;
    }
    throw new UnitError("Choose an action.");
  } catch (e) {
    if (e instanceof RegularizationError) throw new UnitError(e.message, e.status);
    throw e;
  }
}
