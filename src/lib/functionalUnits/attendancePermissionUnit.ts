// Attendance Permissions (standing check-in-by / check-out-from) for Functional Unit members: their unit head gives,
// accepts, edits and ends them, like the HOD does for their department (lib/attendance/attendancePermissionAccess.ts).
// Who may is read live from the unit (canDecideUnitRoute, the same rule as the members' leave). The HOD sees a lent
// member's permissions read-only; the Principal / VP keep their override. Only members of the caller's own college
// (the permissions live per college).

import type { Firestore } from "firebase-admin/firestore";
import type { FunctionalUnit, UnitMember } from "@/types/functionalUnit";
import { canDecideUnitRoute, resolveUnitRoute } from "./leaveRoute";
import { rosterRoleOf } from "./roster";
import { UnitError } from "./rules";
import { getUnit, membersCol, staffActor, unitsCol } from "./server";

type Db = Firestore;
type Session = { uid: string; role: string; realRole?: string; roles?: string[]; collegeId: string };
export interface UnitPermissionPerson { uid: string; name: string; department: string; role: string }

/** Does the caller head (now) the unit that decides this person's requests? Never for oneself. */
export async function headsPersonsUnit(db: Db, session: Session, uid: string): Promise<boolean> {
  if (!uid || uid === session.uid) return false;
  const route = await resolveUnitRoute(db, session.collegeId, uid);
  if (!route) return false;
  try {
    return await canDecideUnitRoute(db, await staffActor(db, session), route);
  } catch {
    return false;
  }
}

/** Of these logins, the ones whose requests a unit head decides (the HOD only views theirs). */
export async function unitRoutedUids(db: Db, collegeId: string, uids: readonly string[]): Promise<Set<string>> {
  const unique = [...new Set(uids.filter(Boolean))];
  const routes = await Promise.all(unique.map((u) => resolveUnitRoute(db, collegeId, u).catch(() => null)));
  return new Set(unique.filter((_, i) => !!routes[i]));
}

/**
 * The people of a unit the caller heads whose permissions they handle: its members (a main unit: also every sub-unit's
 * head and members) who are faculty or supporting staff of the caller's college, with a login.
 */
export async function unitPermissionPeople(db: Db, session: Session, unitId: string): Promise<UnitPermissionPerson[]> {
  const actor = await staffActor(db, session);
  const unit = await getUnit(db, actor.locationId, unitId);
  const parent = unit.parentId ? await getUnit(db, actor.locationId, unit.parentId).catch(() => null) : null;
  if (rosterRoleOf(actor, unit, parent) === null || actor.kind !== "STAFF") throw new UnitError("You do not have access to this unit.", 403, "FORBIDDEN");
  const subs: FunctionalUnit[] = unit.parentId ? [] : (await unitsCol(db, actor.locationId).where("parentId", "==", unit.id).get()).docs
    .map((d) => ({ ...(d.data() as Omit<FunctionalUnit, "id">), id: d.id })).filter((u) => u.active);
  const ids = [unit.id, ...subs.map((s) => s.id)];
  const snaps = await Promise.all(Array.from({ length: Math.ceil(ids.length / 30) }, (_, i) => membersCol(db, actor.locationId).where("unitId", "in", ids.slice(i * 30, i * 30 + 30)).get()));
  const people = new Map<string, { uid: string; name: string; department: string }>();
  for (const m of snaps.flatMap((s) => s.docs.map((d) => d.data() as UnitMember))) {
    const p = m.person;
    if (m.active && p.kind !== "STUDENT" && p.uid && p.collegeId === actor.collegeId && p.uid !== actor.uid) people.set(p.uid, { uid: p.uid, name: p.name, department: p.department });
  }
  for (const s of subs) {
    const h = s.head;
    if (h && h.collegeId === actor.collegeId && h.uid !== actor.uid) people.set(h.uid, { uid: h.uid, name: h.name, department: h.department });
  }
  if (people.size === 0) return [];
  const users = db.collection("colleges").doc(actor.collegeId).collection("users");
  const list = [...people.values()];
  const docs = await db.getAll(...list.map((p) => users.doc(p.uid)));
  return list
    .map((p, i) => ({ ...p, role: String((docs[i].data() as { role?: string; isActive?: boolean } | undefined)?.role ?? ""), active: (docs[i].data() as { isActive?: boolean } | undefined)?.isActive !== false && docs[i].exists }))
    .filter((p) => p.active)
    .map(({ active: _a, ...p }) => { void _a; return p; })
    .sort((a, b) => a.name.localeCompare(b.name));
}
