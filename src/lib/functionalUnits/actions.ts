import { unitRoster } from "./roster";
import { UnitError } from "./rules";
import {
  cancelRequest, createUnit, removeHead, removeMember, requestPerson, unitView, updateUnit, type Actor,
} from "./server";

// One unit's POST actions - the same for the campus Administration and a unit head (server.ts decides who may).
export async function unitAction(db: FirebaseFirestore.Firestore, actor: Actor, unitId: string, body: Record<string, unknown>) {
  switch (body.action) {
    case "REQUEST":
      return { request: await requestPerson(db, actor, unitId, body as Parameters<typeof requestPerson>[3]) };
    case "CANCEL_REQUEST":
      if (typeof body.collegeId !== "string" || typeof body.requestId !== "string") throw new UnitError("Select the request.");
      await cancelRequest(db, actor, body.collegeId, body.requestId);
      return { ok: true };
    case "REMOVE_MEMBER":
      if (typeof body.memberId !== "string") throw new UnitError("Select the member.");
      await removeMember(db, actor, unitId, body.memberId);
      return { ok: true };
    case "REMOVE_HEAD":
      await removeHead(db, actor, unitId);
      return { ok: true };
    case "CREATE_SUB_UNIT":
      return { unit: await createUnit(db, actor, { name: body.name, code: body.code, parentId: unitId }) };
    case "UPDATE":
      return { unit: await updateUnit(db, actor, unitId, body) };
    default:
      throw new UnitError("Choose an action.");
  }
}

/** GET one unit: the unit page (default) or `part=roster` - the head's workspace roster (lib/functionalUnits/roster.ts). */
export const viewUnit = (db: FirebaseFirestore.Firestore, actor: Actor, unitId: string, part?: string | null, date?: string | null) =>
  part === "roster" ? unitRoster(db, actor, unitId, new Date(), { date: date ?? undefined }) : unitView(db, actor, unitId);
