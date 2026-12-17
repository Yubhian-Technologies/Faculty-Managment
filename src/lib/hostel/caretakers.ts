import type { Firestore } from "firebase-admin/firestore";
import type { HostelBlock, HostelCaretaker, HostelCaretakerLeave } from "@/types/hostel";
import {
  HostelRefused, canWorkOnBlock, cleanCaretakerAssignment, cleanCaretakerInput, cleanCaretakerLeaveInput,
} from "./rules";
import { hostelCol, listBlocks, listRooms, type HostelActor } from "./server";

const NOT_FOUND = (what: string) => new HostelRefused("NOT_FOUND", `${what} not found.`, 404);
const WARDEN_ONLY = () => new HostelRefused("NO_ACCESS", "Only the assigned Warden can manage caretakers and ayahs.", 403);
const NO_BLOCK_ACCESS = () => new HostelRefused("NO_ACCESS", "You can only manage caretakers for blocks assigned to you.", 403);

const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

async function requireWardenBlock(db: Firestore, locationId: string, actor: HostelActor, blockId: string): Promise<HostelBlock> {
  if (actor.role !== "WARDEN") throw WARDEN_ONLY();
  const snap = await hostelCol(db, locationId, "hostelBlocks").doc(blockId).get();
  if (!snap.exists) throw NOT_FOUND("Block");
  const block = withId<HostelBlock>(snap);
  if (!canWorkOnBlock(actor, block)) throw NO_BLOCK_ACCESS();
  return block;
}

export async function listCaretakers(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  blockId?: string,
): Promise<HostelCaretaker[]> {
  const [blocks, snap] = await Promise.all([
    actor.role === "WARDEN" ? listBlocks(db, locationId) : Promise.resolve(null),
    hostelCol(db, locationId, "hostelCaretakers").get(),
  ]);
  const allowed = blocks ? new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id)) : null;
  if (blockId && allowed && !allowed.has(blockId)) throw NO_BLOCK_ACCESS();

  return snap.docs
    .map((d) => withId<HostelCaretaker>(d))
    .filter((c) => (!allowed || allowed.has(c.blockId)) && (!blockId || c.blockId === blockId))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function createCaretaker(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelCaretaker> {
  const clean = cleanCaretakerInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const block = await requireWardenBlock(db, locationId, actor, clean.value.blockId);

  let initialAssignment = { scope: "BLOCK" as const, floors: [] as number[], roomIds: [] as string[] };
  if (raw.assignment && typeof raw.assignment === "object") {
    const rooms = await listRooms(db, locationId, clean.value.blockId);
    const validRoomIds = new Set(rooms.filter((r) => r.active).map((r) => r.id));
    const cleanedAssign = cleanCaretakerAssignment(raw.assignment as Record<string, unknown>, block.floors, validRoomIds);
    if (!cleanedAssign.ok) throw new HostelRefused("BAD_INPUT", cleanedAssign.error, 400);
    initialAssignment = cleanedAssign.value as typeof initialAssignment;
  }

  const ref = hostelCol(db, locationId, "hostelCaretakers").doc();
  const doc: Omit<HostelCaretaker, "id"> = {
    name: clean.value.name,
    role: clean.value.role,
    mobile: clean.value.mobile,
    aadharNumber: clean.value.aadharNumber,
    ...(clean.value.photoUrl ? { photoUrl: clean.value.photoUrl } : {}),
    ...(clean.value.fatherName ? { fatherName: clean.value.fatherName } : {}),
    ...(clean.value.dateOfJoining ? { dateOfJoining: clean.value.dateOfJoining } : {}),
    ...(clean.value.address ? { address: clean.value.address } : {}),
    ...(clean.value.spouseGuardianName ? { spouseGuardianName: clean.value.spouseGuardianName } : {}),
    ...(clean.value.spouseGuardianPhone ? { spouseGuardianPhone: clean.value.spouseGuardianPhone } : {}),
    blockId: clean.value.blockId,
    assignment: {
      ...initialAssignment,
      updatedAtMs: now,
      updatedByUid: actor.uid,
      updatedByName: actor.name,
    },
    active: true,
    createdByUid: actor.uid,
    createdByName: actor.name,
    createdAtMs: now,
    updatedAtMs: now,
  };
  await ref.set(doc);
  return { ...doc, id: ref.id };
}

export async function updateCaretaker(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelCaretaker> {
  if (actor.role !== "WARDEN") throw WARDEN_ONLY();
  const ref = hostelCol(db, locationId, "hostelCaretakers").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Caretaker");
  const cur = withId<HostelCaretaker>(snap);
  await requireWardenBlock(db, locationId, actor, cur.blockId);

  const patch: Record<string, unknown> = { updatedAtMs: now };

  // Dynamic room / floor / block assignment (separate from profile edits).
  if (raw.assignment && typeof raw.assignment === "object") {
    const targetBlockId = typeof raw.blockId === "string" && raw.blockId.trim() ? raw.blockId.trim() : cur.blockId;
    const block = await requireWardenBlock(db, locationId, actor, targetBlockId);
    const rooms = await listRooms(db, locationId, targetBlockId);
    const validRoomIds = new Set(rooms.filter((r) => r.active).map((r) => r.id));
    const cleaned = cleanCaretakerAssignment(raw.assignment as Record<string, unknown>, block.floors, validRoomIds);
    if (!cleaned.ok) throw new HostelRefused("BAD_INPUT", cleaned.error, 400);
    patch.blockId = targetBlockId;
    patch.assignment = {
      ...cleaned.value,
      updatedAtMs: now,
      updatedByUid: actor.uid,
      updatedByName: actor.name,
    };
  }

  // Profile fields update (when provided).
  if (
    raw.name !== undefined || raw.role !== undefined || raw.mobile !== undefined
    || raw.aadharNumber !== undefined || raw.photoUrl !== undefined
    || raw.fatherName !== undefined || raw.dateOfJoining !== undefined
    || raw.address !== undefined || raw.spouseGuardianName !== undefined || raw.spouseGuardianPhone !== undefined
    || (raw.blockId !== undefined && !raw.assignment)
  ) {
    const merged = {
      name: raw.name ?? cur.name,
      role: raw.role ?? cur.role,
      mobile: raw.mobile ?? cur.mobile,
      aadharNumber: raw.aadharNumber ?? cur.aadharNumber,
      photoUrl: raw.photoUrl ?? cur.photoUrl ?? "",
      fatherName: raw.fatherName ?? cur.fatherName ?? "",
      dateOfJoining: raw.dateOfJoining ?? cur.dateOfJoining ?? "",
      address: raw.address ?? cur.address ?? "",
      spouseGuardianName: raw.spouseGuardianName ?? cur.spouseGuardianName ?? "",
      spouseGuardianPhone: raw.spouseGuardianPhone ?? cur.spouseGuardianPhone ?? "",
      blockId: raw.blockId ?? cur.blockId,
    };
    const clean = cleanCaretakerInput(merged);
    if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
    if (clean.value.blockId !== cur.blockId) {
      await requireWardenBlock(db, locationId, actor, clean.value.blockId);
      // Block changed: reset floor/room assignment to the whole new block so old roomIds don't dangle.
      if (!raw.assignment) {
        patch.assignment = {
          scope: "BLOCK",
          floors: [],
          roomIds: [],
          updatedAtMs: now,
          updatedByUid: actor.uid,
          updatedByName: actor.name,
        };
      }
    }
    patch.name = clean.value.name;
    patch.role = clean.value.role;
    patch.mobile = clean.value.mobile;
    patch.aadharNumber = clean.value.aadharNumber;
    patch.photoUrl = clean.value.photoUrl;
    patch.fatherName = clean.value.fatherName;
    patch.dateOfJoining = clean.value.dateOfJoining;
    patch.address = clean.value.address;
    patch.spouseGuardianName = clean.value.spouseGuardianName;
    patch.spouseGuardianPhone = clean.value.spouseGuardianPhone;
    patch.blockId = clean.value.blockId;
  }

  if (typeof raw.active === "boolean") patch.active = raw.active;

  await ref.update(patch);
  return { ...cur, ...patch } as HostelCaretaker;
}

export async function listCaretakerLeaves(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  blockId?: string,
): Promise<HostelCaretakerLeave[]> {
  const [blocks, snap] = await Promise.all([
    actor.role === "WARDEN" ? listBlocks(db, locationId) : Promise.resolve(null),
    hostelCol(db, locationId, "hostelCaretakerLeaves").get(),
  ]);
  const allowed = blocks ? new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id)) : null;
  if (blockId && allowed && !allowed.has(blockId)) throw NO_BLOCK_ACCESS();

  return snap.docs
    .map((d) => withId<HostelCaretakerLeave>(d))
    .filter((l) => (!allowed || allowed.has(l.blockId)) && (!blockId || l.blockId === blockId))
    .sort((a, b) => b.createdAtMs - a.createdAtMs);
}

export async function recordCaretakerLeave(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelCaretakerLeave> {
  if (actor.role !== "WARDEN") throw WARDEN_ONLY();
  const clean = cleanCaretakerLeaveInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);

  const [cSnap, rSnap] = await Promise.all([
    hostelCol(db, locationId, "hostelCaretakers").doc(clean.value.caretakerId).get(),
    hostelCol(db, locationId, "hostelCaretakers").doc(clean.value.replacementId).get(),
  ]);
  if (!cSnap.exists) throw NOT_FOUND("Caretaker");
  if (!rSnap.exists) throw NOT_FOUND("Replacement caretaker");

  const caretaker = withId<HostelCaretaker>(cSnap);
  const replacement = withId<HostelCaretaker>(rSnap);

  await requireWardenBlock(db, locationId, actor, caretaker.blockId);
  if (!replacement.active) throw new HostelRefused("BAD_INPUT", "Replacement caretaker or ayah must be active.", 400);
  if (replacement.blockId !== caretaker.blockId) {
    await requireWardenBlock(db, locationId, actor, replacement.blockId);
  }

  const ref = hostelCol(db, locationId, "hostelCaretakerLeaves").doc();
  const leave: Omit<HostelCaretakerLeave, "id"> = {
    blockId: caretaker.blockId,
    caretakerId: caretaker.id,
    caretakerName: caretaker.name,
    caretakerRole: caretaker.role,
    replacementId: replacement.id,
    replacementName: replacement.name,
    fromDate: clean.value.fromDate,
    toDate: clean.value.toDate,
    reason: clean.value.reason,
    status: "ACTIVE",
    recordedByUid: actor.uid,
    recordedByName: actor.name,
    createdAtMs: now,
  };
  await ref.set(leave);
  return { ...leave, id: ref.id };
}

export async function endCaretakerLeave(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  leaveId: string,
  now: number,
): Promise<void> {
  if (actor.role !== "WARDEN") throw WARDEN_ONLY();
  const ref = hostelCol(db, locationId, "hostelCaretakerLeaves").doc(leaveId);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Leave record");
  const leave = withId<HostelCaretakerLeave>(snap);
  await requireWardenBlock(db, locationId, actor, leave.blockId);
  await ref.update({ status: "ENDED", endedAtMs: now });
}
