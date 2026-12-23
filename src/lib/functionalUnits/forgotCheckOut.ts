// Functional Units - the unit head's Forgot Check-Out list and decisions (lib/attendance/forgotCheckOut.ts). The
// requests live in each member's own college (forgotCheckOuts with `unitRoute`, one `in` query per campus college, as
// the leave / permission inbox); the HOD only views them.

import type { Firestore } from "firebase-admin/firestore";
import { ForgotError, decideForgot, toRow, type ForgotCheckOutRequest, type ForgotRow } from "@/lib/attendance/forgotCheckOutServer";
import { FORGOT_COLLECTION, cleanDecision } from "@/lib/attendance/forgotCheckOut";
import { locationColleges } from "@/lib/visitorPasses/server";
import { UnitError } from "./rules";
import { canDecideUnitRoute } from "./leaveRoute";
import { decidingUnitIds, routed } from "./inbox";
import type { Actor } from "./server";

type Db = Firestore;

export interface UnitForgotRow extends ForgotRow { collegeId: string; collegeName: string; approverUnitName: string }

const DECIDED_DAYS = 60;

export async function unitForgotInbox(db: Db, actor: Actor, unitId: string | null, now = new Date()): Promise<UnitForgotRow[]> {
  const ids = await decidingUnitIds(db, actor, unitId);
  const rows = await routed<ForgotCheckOutRequest>(db, actor, FORGOT_COLLECTION, ids);
  const since = new Date(now.getTime() - DECIDED_DAYS * 86_400_000).toISOString().slice(0, 10);
  return rows
    .filter((r) => r.status === "PENDING" || r.date >= since)
    .map((r) => ({
      ...toRow(r.id, r, r.status === "PENDING" && r.uid !== actor.uid),
      collegeId: r.collegeId, collegeName: r.collegeName, approverUnitName: r.unitRoute?.approverUnitName ?? "",
    }))
    .sort((a, b) => (a.canDecide === b.canDecide ? b.date.localeCompare(a.date) : a.canDecide ? -1 : 1));
}

export async function decideUnitForgot(
  db: Db, actor: Actor, collegeId: string, id: string, body: { action?: unknown; remark?: unknown },
): Promise<void> {
  if (actor.kind !== "STAFF") throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
  const input = cleanDecision(body);
  if (!input.ok) throw new UnitError(input.error);
  if (!(await locationColleges(db, actor.locationId)).some((c) => c.id === collegeId)) {
    throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
  }
  if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
  const snap = await db.collection("colleges").doc(collegeId).collection(FORGOT_COLLECTION).doc(id).get();
  const route = (snap.data() as ForgotCheckOutRequest | undefined)?.unitRoute;
  if (!snap.exists) throw new UnitError("Request not found. It may have been deleted.", 404, "NOT_FOUND");
  if (!route || !(await canDecideUnitRoute(db, actor, route))) throw new UnitError("You do not have access to this request.", 403, "FORBIDDEN");
  try {
    // Authorized just above (live from the unit documents); the transaction re-checks it is still waiting.
    await decideForgot(db, collegeId, id, { uid: actor.uid, name: `${actor.name} (Unit Head, ${route.approverUnitName})` }, input, () => true);
  } catch (e) {
    if (e instanceof ForgotError) throw new UnitError(e.message, e.status);
    throw e;
  }
}
