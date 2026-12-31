// Faculty lent to an office unit (Exam Cell, Library ...): My Unit > Faculty. The office unit itself
// (lib/officeUnits) holds its supporting staff; the faculty it borrows are members of a college Functional Unit that the
// office's head heads, so the HOD release, leave / permission routing and attendance are the Functional Unit's.
// The first time the head opens it, that unit is made for them (named after the office, tied to their office seat, no
// staff unit - the office's staff keep their shifts and their leave route).

import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { decidingOfficeUnits, headRoleOfUnit } from "@/lib/officeUnits/server";
import { cleanUnitBasics, UnitError } from "./rules";
import { getUnit, membershipOf, setHead, unitsCol, type Actor } from "./server";
import type { FunctionalUnit } from "@/types/functionalUnit";

type Db = FirebaseFirestore.Firestore;
type CollegeActor = Extract<Actor, { kind: "STAFF" }>;

async function mustHeadOffice(db: Db, actor: Actor, office: string): Promise<CollegeActor> {
  if (actor.kind !== "STAFF") throw new UnitError("You do not have access to this.", 403, "FORBIDDEN");
  const { headed } = await decidingOfficeUnits(db, actor.collegeId, actor.uid);
  if (!headed.includes(office)) throw new UnitError("Only the head of this unit can request faculty.", 403, "FORBIDDEN");
  return actor;
}

/** The active college unit this login heads (one unit per person), or null. */
async function headedCollegeUnit(db: Db, actor: CollegeActor): Promise<FunctionalUnit | null> {
  const m = await membershipOf(db, actor.collegeId, actor.uid);
  const a = m?.active;
  if (!a) return null;
  if (a.role !== "HEAD" || a.parentId) {
    throw new UnitError(`You are ${a.role === "HEAD" ? "the head of a sub-unit" : "a member"} of ${a.unitName}, so you can't request faculty here. A person can be in one unit only.`, 409, "IN_ANOTHER_UNIT");
  }
  const unit = await getUnit(db, actor.locationId, a.unitId);
  if (!unit.active) return null;
  if (unit.collegeId !== actor.collegeId) {
    throw new UnitError(`You head ${unit.name}, a campus unit. Request faculty there; a person can head one unit only.`, 409, "IN_ANOTHER_UNIT");
  }
  return unit;
}

/** My Unit > Faculty: the unit behind it, if there is one yet. */
export async function officeFacultyUnit(db: Db, actor: Actor, office: string): Promise<FunctionalUnit | null> {
  return headedCollegeUnit(db, await mustHeadOffice(db, actor, office));
}

/** The unit behind My Unit > Faculty, made now if the head has none (the head = this login, at once). */
export async function ensureOfficeFacultyUnit(db: Db, actor: Actor, office: string): Promise<FunctionalUnit> {
  const me = await mustHeadOffice(db, actor, office);
  const have = await headedCollegeUnit(db, me);
  if (have) return have;
  // Tied to the office's seat when this login holds it, so a new holder takes the unit over (syncSeatUnitHeads).
  const role = headRoleOfUnit(office);
  const seats = role ? await db.collection("colleges").doc(me.collegeId).collection("roleSeats").where("holderUid", "==", me.uid).get() : null;
  const seatDoc = seats?.docs.find((d) => d.get("role") === role && d.get("isActive") !== false);
  if (seatDoc) {
    const taken = await unitsCol(db, me.locationId).where("seatId", "==", seatDoc.id).get();
    if (taken.docs.some((d) => d.get("active"))) throw new UnitError(`The ${seatDoc.get("label") ?? office} seat already heads another unit.`, 409, "SEAT_TAKEN");
  }
  const basics = cleanUnitBasics({ name: office });
  const ref = unitsCol(db, me.locationId).doc();
  const now = new Date();
  await db.runTransaction(async (tx) => {
    const same = await tx.get(unitsCol(db, me.locationId).where("code", "==", basics.code));
    const code = same.docs.some((d) => d.get("active")) ? `${basics.code}-${ref.id.slice(0, 4).toUpperCase()}` : basics.code;
    const unit: Omit<FunctionalUnit, "id"> = {
      locationId: me.locationId, name: basics.name, code, parentId: null, collegeId: me.collegeId,
      ...(seatDoc ? { seatId: seatDoc.id, seatLabel: String(seatDoc.get("label") ?? office) } : {}),
      head: null, pendingHead: null, active: true, createdAt: now, createdBy: { uid: me.uid, name: me.name }, updatedAt: now, version: 1,
    };
    tx.set(ref, unit);
  });
  await writeAuditLogSafe(db, me.collegeId, {
    action: "FUNCTIONAL_UNIT_CREATED", performedBy: me.uid, performedByName: me.name, targetId: ref.id,
    details: { name: basics.name, from: "My Unit", office, ...(seatDoc ? { seatId: seatDoc.id } : {}) },
  });
  return setHead(db, null, ref.id, { collegeId: me.collegeId, uid: me.uid }, { locationId: me.locationId });
}
