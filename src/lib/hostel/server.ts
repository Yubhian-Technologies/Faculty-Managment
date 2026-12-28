import { compareRollNumbers } from "@/lib/students/listOrder";
import type { Firestore } from "firebase-admin/firestore";
import { batchNotify } from "@/lib/notify";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import type { StudentRecord } from "@/types";
import type { CampusLocation } from "@/lib/attendance/geofence";
import { isValidCampusLocation } from "@/lib/attendance/geofence";
import type { HostelAllotment, HostelAllotmentEvent, HostelBlock, HostelRep, HostelRoom } from "@/types/hostel";
import {
  HostelRefused, allotmentId, bedLockId, bedProblem, blockGenderOf, canWorkOnBlock, checkAllotable, cleanBlockInput, cleanCollegeIdsInput, cleanRoomInput,
  minBedsAllowed, roomDocId, type Actor,
} from "./rules";

export interface HostelActor extends Actor { name: string }

export const hostelCol = (db: Firestore, locationId: string, name: string) => db.collection("locations").doc(locationId).collection(name);

const NOT_FOUND = (what: string) => new HostelRefused("NOT_FOUND", `${what} not found. It may have been deleted.`, 404);
const NO_ACCESS = () => new HostelRefused("NO_ACCESS", "You can only work on the blocks assigned to you.", 403);

/** Firestore's "too much contention" abort becomes a try-again answer instead of a 500. */
async function runTx<T>(db: Firestore, fn: Parameters<Firestore["runTransaction"]>[0] extends (tx: infer X) => Promise<infer _R> ? (tx: X) => Promise<T> : never): Promise<T> {
  try {
    return await db.runTransaction(fn as never) as T;
  } catch (e) {
    const code = (e as { code?: number | string }).code;
    if (code === 10 || code === 4 || code === "aborted") throw new HostelRefused("BUSY", "Many changes are happening at once. Try again in a moment.", 409);
    throw e;
  }
}

const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

// ─── Blocks ────────────────────────────────────────────────────────────────────

export async function listBlocks(db: Firestore, locationId: string): Promise<HostelBlock[]> {
  const snap = await hostelCol(db, locationId, "hostelBlocks").get();
  return snap.docs.map((d) => withId<HostelBlock>(d)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

async function filterLocationCollegeIds(db: Firestore, locationId: string, rawIds: string[]): Promise<string[]> {
  if (rawIds.length === 0) return [];
  const snap = await db.collection("colleges").where("locationId", "==", locationId).get();
  const allowed = new Set(snap.docs.map((d) => d.id));
  return rawIds.filter((id) => allowed.has(id));
}

export async function createBlock(db: Firestore, locationId: string, raw: Record<string, unknown>, now: number): Promise<HostelBlock> {
  const c = cleanBlockInput(raw);
  if (!c.ok) throw new HostelRefused("BAD_INPUT", c.error, 400);
  const col = hostelCol(db, locationId, "hostelBlocks");
  const clash = await col.where("code", "==", c.value.code).limit(1).get();
  if (!clash.empty) throw new HostelRefused("DUPLICATE", `A block with the code ${c.value.code} already exists.`);
  const collegeIds = c.value.collegeIds ? await filterLocationCollegeIds(db, locationId, c.value.collegeIds) : undefined;
  const ref = col.doc();
  const block: Omit<HostelBlock, "id"> = {
    name: c.value.name,
    code: c.value.code,
    gender: c.value.gender,
    floors: c.value.floors,
    ...(c.value.area ? { area: c.value.area } : {}),
    ...(collegeIds && collegeIds.length > 0 ? { collegeIds } : {}),
    wardenUids: [],
    active: true,
    createdAtMs: now,
    updatedAtMs: now,
  };
  await ref.set(block);
  return { ...block, id: ref.id };
}

export async function updateBlock(db: Firestore, locationId: string, id: string, raw: Record<string, unknown>, now: number): Promise<void> {
  const ref = hostelCol(db, locationId, "hostelBlocks").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Block");
  const cur = snap.data() as HostelBlock;
  const patch: Record<string, unknown> = { updatedAtMs: now };
  if (raw.name !== undefined) {
    const name = String(raw.name).trim().replace(/\s+/g, " ").slice(0, 40);
    if (!name) throw new HostelRefused("BAD_INPUT", "Enter the block name.", 400);
    patch.name = name;
  }
  if (raw.area !== undefined) {
    patch.area = String(raw.area ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  }
  if (raw.collegeIds !== undefined) {
    const cleaned = cleanCollegeIdsInput(raw.collegeIds) ?? [];
    patch.collegeIds = await filterLocationCollegeIds(db, locationId, cleaned);
  }
  if (raw.floors !== undefined) {
    const floors = Number(raw.floors);
    const c = cleanBlockInput({ name: "x", code: "x", gender: cur.gender, floors });
    if (!c.ok) throw new HostelRefused("BAD_INPUT", c.error, 400);
    const rooms = await hostelCol(db, locationId, "hostelRooms").where("blockId", "==", id).get();
    const top = Math.max(-1, ...rooms.docs.map((d) => (d.data() as HostelRoom).floor));
    if (floors <= top) throw new HostelRefused("FLOORS_IN_USE", `Floor ${top} has rooms. Remove them before reducing the floors.`);
    patch.floors = floors;
  }
  if (raw.geofence !== undefined) {
    const g = raw.geofence as CampusLocation | null;
    if (!isValidCampusLocation(g)) {
      throw new HostelRefused("BAD_INPUT", "Enter a valid circle or polygon location boundary.", 400);
    }
    patch.geofence = g;
  }
  await ref.update(patch);
}

export async function setBlockActive(db: Firestore, locationId: string, id: string, active: boolean, now: number): Promise<void> {
  const ref = hostelCol(db, locationId, "hostelBlocks").doc(id);
  if (!(await ref.get()).exists) throw NOT_FOUND("Block");
  if (!active) {
    const live = await hostelCol(db, locationId, "hostelAllotments").where("blockId", "==", id).where("status", "==", "ACTIVE").limit(1).get();
    if (!live.empty) throw new HostelRefused("OCCUPIED", "Students still live in this block. Move or vacate them first.");
  }
  await ref.update({ active, updatedAtMs: now });
}

/** Give a block its wardens (replaces the list). Only logins that really are Wardens of this location are kept. */
export async function setBlockWardens(db: Firestore, locationId: string, blockId: string, wardenUids: string[], now: number): Promise<void> {
  const ref = hostelCol(db, locationId, "hostelBlocks").doc(blockId);
  if (!(await ref.get()).exists) throw NOT_FOUND("Block");
  const users = await hostelCol(db, locationId, "locationUsers").where("role", "==", "WARDEN").get();
  const real = new Set(users.docs.filter((d) => (d.data() as { isActive?: boolean }).isActive !== false).map((d) => d.id));
  await ref.update({ wardenUids: [...new Set(wardenUids)].filter((u) => real.has(u)), updatedAtMs: now });
}

// ─── Rooms ─────────────────────────────────────────────────────────────────────

export async function listRooms(db: Firestore, locationId: string, blockId?: string): Promise<HostelRoom[]> {
  const col = hostelCol(db, locationId, "hostelRooms");
  const snap = await (blockId ? col.where("blockId", "==", blockId) : col).get();
  return snap.docs.map((d) => withId<HostelRoom>(d)).sort((a, b) => a.floor - b.floor || a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true }));
}

/** Add rooms to a block (up to 100 at once). A room number is unique in its block; a duplicate refuses the whole request. */
export async function addRooms(db: Firestore, locationId: string, blockId: string, rawRooms: unknown[], now: number): Promise<number> {
  if (!Array.isArray(rawRooms) || rawRooms.length === 0) throw new HostelRefused("BAD_INPUT", "Add at least one room.", 400);
  if (rawRooms.length > 100) throw new HostelRefused("BAD_INPUT", "Add at most 100 rooms at a time.", 400);
  const blockSnap = await hostelCol(db, locationId, "hostelBlocks").doc(blockId).get();
  if (!blockSnap.exists) throw NOT_FOUND("Block");
  const block = blockSnap.data() as HostelBlock;
  const clean = rawRooms.map((r) => {
    const c = cleanRoomInput((r ?? {}) as Record<string, unknown>, block.floors);
    if (!c.ok) throw new HostelRefused("BAD_INPUT", c.error, 400);
    return c.value;
  });
  const seen = new Set<string>();
  for (const r of clean) {
    if (seen.has(r.roomNo)) throw new HostelRefused("DUPLICATE", `Room ${r.roomNo} is listed twice.`, 400);
    seen.add(r.roomNo);
  }
  await runTx(db, async (tx) => {
    const refs = clean.map((r) => hostelCol(db, locationId, "hostelRooms").doc(roomDocId(blockId, r.roomNo)));
    const snaps = await Promise.all(refs.map((r) => tx.get(r)));
    const taken = snaps.findIndex((s) => s.exists);
    if (taken >= 0) throw new HostelRefused("DUPLICATE", `Room ${clean[taken].roomNo} already exists in ${block.name}.`);
    clean.forEach((r, i) => tx.set(refs[i], { blockId, ...r, active: true, createdAtMs: now }));
  });
  return clean.length;
}

export async function updateRoom(db: Firestore, locationId: string, roomId: string, raw: Record<string, unknown>): Promise<string> {
  const ref = hostelCol(db, locationId, "hostelRooms").doc(roomId);
  return runTx(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw NOT_FOUND("Room");
    const room = snap.data() as HostelRoom;

    const newRoomNo = raw.roomNo !== undefined
      ? (() => {
          const c = cleanRoomInput({ floor: room.floor, roomNo: raw.roomNo, beds: room.beds }, room.floor + 1);
          if (!c.ok) throw new HostelRefused("BAD_INPUT", c.error, 400);
          return c.value.roomNo;
        })()
      : room.roomNo;
    const isRenaming = newRoomNo !== room.roomNo;

    const newBeds = raw.beds !== undefined
      ? (() => {
          const c = cleanRoomInput({ floor: room.floor, roomNo: newRoomNo, beds: raw.beds }, room.floor + 1);
          if (!c.ok) throw new HostelRefused("BAD_INPUT", c.error, 400);
          return c.value.beds;
        })()
      : room.beds;
    const newAc = raw.ac !== undefined ? raw.ac === true : room.ac;
    const newActive = raw.active !== undefined ? raw.active === true : room.active;

    const allotsSnap = await tx.get(hostelCol(db, locationId, "hostelAllotments").where("roomId", "==", roomId));
    const occupied = allotsSnap.docs
      .filter((d) => (d.data() as HostelAllotment).status === "ACTIVE")
      .map((d) => (d.data() as HostelAllotment).bedNo);

    if (raw.beds !== undefined && newBeds < minBedsAllowed(occupied)) {
      throw new HostelRefused("BEDS_IN_USE", `Bed ${minBedsAllowed(occupied)} is in use. Move that student before reducing the beds.`);
    }
    if (raw.active === false && occupied.length > 0) {
      throw new HostelRefused("OCCUPIED", "Students still live in this room. Move or vacate them first.");
    }

    if (!isRenaming) {
      const patch: Record<string, unknown> = {};
      if (raw.ac !== undefined) patch.ac = newAc;
      if (raw.beds !== undefined) patch.beds = newBeds;
      if (raw.active !== undefined) patch.active = newActive;
      if (Object.keys(patch).length > 0) tx.update(ref, patch);
      return roomId;
    }

    const newId = roomDocId(room.blockId, newRoomNo);
    const newRef = hostelCol(db, locationId, "hostelRooms").doc(newId);
    const lockRefs = Array.from({ length: room.beds }, (_, i) =>
      hostelCol(db, locationId, "hostelBedLocks").doc(bedLockId(roomId, i + 1)),
    );
    const [
      newSnap,
      blockRoomsSnap,
      caretakersSnap,
      assetsSnap,
      incidentsSnap,
      ...lockSnaps
    ] = await Promise.all([
      tx.get(newRef),
      tx.get(hostelCol(db, locationId, "hostelRooms").where("blockId", "==", room.blockId)),
      tx.get(hostelCol(db, locationId, "hostelCaretakers").where("blockId", "==", room.blockId)),
      tx.get(hostelCol(db, locationId, "hostelAssets").where("roomId", "==", roomId)),
      tx.get(hostelCol(db, locationId, "hostelIncidents").where("roomId", "==", roomId)),
      ...lockRefs.map((r) => tx.get(r)),
    ]);

    if (newSnap.exists || blockRoomsSnap.docs.some((d) => d.id !== roomId && (d.data() as HostelRoom).roomNo === newRoomNo)) {
      throw new HostelRefused("DUPLICATE", `Room ${newRoomNo} already exists in this block.`);
    }

    tx.set(newRef, {
      blockId: room.blockId,
      floor: room.floor,
      roomNo: newRoomNo,
      ac: newAc,
      beds: newBeds,
      active: newActive,
      createdAtMs: room.createdAtMs,
    });
    tx.delete(ref);

    for (const d of allotsSnap.docs) tx.update(d.ref, { roomId: newId });
    lockSnaps.forEach((lSnap, idx) => {
      if (!lSnap.exists) return;
      tx.set(hostelCol(db, locationId, "hostelBedLocks").doc(bedLockId(newId, idx + 1)), lSnap.data()!);
      tx.delete(lSnap.ref);
    });
    for (const d of caretakersSnap.docs) {
      const data = d.data() as { assignment?: { roomIds?: string[] } };
      const rIds = data.assignment?.roomIds;
      if (Array.isArray(rIds) && rIds.includes(roomId)) {
        tx.update(d.ref, { "assignment.roomIds": rIds.map((id) => (id === roomId ? newId : id)) });
      }
    }
    for (const d of assetsSnap.docs) tx.update(d.ref, { roomId: newId, roomNo: newRoomNo });
    for (const d of incidentsSnap.docs) tx.update(d.ref, { roomId: newId, roomNo: newRoomNo });

    return newId;
  });
}

/** Update ac, beds, or active status across multiple rooms at once. */
export async function bulkUpdateRooms(
  db: Firestore,
  locationId: string,
  roomIds: string[],
  raw: Record<string, unknown>,
): Promise<number> {
  const ids = [...new Set(roomIds.map((id) => String(id).trim()).filter(Boolean))];
  if (ids.length === 0) throw new HostelRefused("BAD_INPUT", "Select at least one room.", 400);
  if (ids.length > 200) throw new HostelRefused("BAD_INPUT", "Update at most 200 rooms at a time.", 400);

  const patch: Record<string, unknown> = {};
  if (raw.ac !== undefined) patch.ac = raw.ac === true;
  if (raw.beds !== undefined) {
    const c = cleanRoomInput({ floor: 0, roomNo: "X", beds: raw.beds }, 1);
    if (!c.ok) throw new HostelRefused("BAD_INPUT", c.error, 400);
    patch.beds = c.value.beds;
  }
  if (raw.active !== undefined) patch.active = raw.active === true;
  if (Object.keys(patch).length === 0) throw new HostelRefused("BAD_INPUT", "Choose a setting to apply.", 400);

  const needsOccupancyCheck = patch.beds !== undefined || patch.active === false;

  await runTx(db, async (tx) => {
    const refs = ids.map((id) => hostelCol(db, locationId, "hostelRooms").doc(id));
    const snaps = await Promise.all(refs.map((r) => tx.get(r)));
    const missing = snaps.findIndex((s) => !s.exists);
    if (missing >= 0) throw NOT_FOUND("Room");

    const rooms = snaps.map((s) => ({ ...(s.data() as HostelRoom), id: s.id }));
    if (needsOccupancyCheck) {
      const blockIds = [...new Set(rooms.map((r) => r.blockId))];
      const liveSnaps = await Promise.all(
        blockIds.map((bid) => tx.get(hostelCol(db, locationId, "hostelAllotments").where("blockId", "==", bid).where("status", "==", "ACTIVE"))),
      );
      const occupiedByRoom = new Map<string, number[]>();
      for (const snap of liveSnaps) {
        for (const d of snap.docs) {
          const a = d.data() as HostelAllotment;
          occupiedByRoom.set(a.roomId, [...(occupiedByRoom.get(a.roomId) ?? []), a.bedNo]);
        }
      }
      for (const room of rooms) {
        const occupied = occupiedByRoom.get(room.id) ?? [];
        if (typeof patch.beds === "number" && patch.beds < minBedsAllowed(occupied)) {
          throw new HostelRefused(
            "BEDS_IN_USE",
            `Room ${room.roomNo}: Bed ${minBedsAllowed(occupied)} is in use. Move that student before reducing the beds.`,
          );
        }
        if (patch.active === false && occupied.length > 0) {
          throw new HostelRefused("OCCUPIED", `Room ${room.roomNo}: Students still live in this room. Move or vacate them first.`);
        }
      }
    }

    for (const ref of refs) tx.update(ref, patch);
  });

  return ids.length;
}

/** Delete unoccupied rooms (up to 200 at once). Refuses the whole batch if any room still has active students. */
export async function deleteRooms(db: Firestore, locationId: string, roomIds: string[]): Promise<number> {
  const ids = [...new Set(roomIds.map((id) => String(id).trim()).filter(Boolean))];
  if (ids.length === 0) throw new HostelRefused("BAD_INPUT", "Select at least one room.", 400);
  if (ids.length > 200) throw new HostelRefused("BAD_INPUT", "Remove at most 200 rooms at a time.", 400);

  await runTx(db, async (tx) => {
    const refs = ids.map((id) => hostelCol(db, locationId, "hostelRooms").doc(id));
    const snaps = await Promise.all(refs.map((r) => tx.get(r)));
    const missing = snaps.findIndex((s) => !s.exists);
    if (missing >= 0) throw NOT_FOUND("Room");

    const rooms = snaps.map((s) => ({ ...(s.data() as HostelRoom), id: s.id }));
    const blockIds = [...new Set(rooms.map((r) => r.blockId))];
    const liveSnaps = await Promise.all(
      blockIds.map((bid) => tx.get(hostelCol(db, locationId, "hostelAllotments").where("blockId", "==", bid).where("status", "==", "ACTIVE"))),
    );
    const occupiedRoomIds = new Set<string>();
    for (const snap of liveSnaps) {
      for (const d of snap.docs) occupiedRoomIds.add((d.data() as HostelAllotment).roomId);
    }
    const busyRoom = rooms.find((r) => occupiedRoomIds.has(r.id));
    if (busyRoom) {
      throw new HostelRefused("OCCUPIED", `Room ${busyRoom.roomNo}: Students still live in this room. Move or vacate them first.`);
    }

    for (const ref of refs) tx.delete(ref);
  });

  return ids.length;
}

// ─── Allotments ────────────────────────────────────────────────────────────────

interface StudentDoc { name?: string; rollNumber?: string; gender?: string; hosteller?: unknown; status?: string; uid?: string }

async function collegeBelongs(db: Firestore, locationId: string, collegeId: string): Promise<void> {
  const c = await db.collection("colleges").doc(collegeId).get();
  if (!c.exists || (c.data() as { locationId?: string }).locationId !== locationId) throw new HostelRefused("BAD_COLLEGE", "That college is not part of this location.", 400);
}

async function loadStudent(db: Firestore, collegeId: string, studentId: string): Promise<StudentDoc> {
  const s = await db.collection("colleges").doc(collegeId).collection("students").doc(studentId).get();
  if (!s.exists) throw NOT_FOUND("Student");
  return s.data() as StudentDoc;
}

export async function listAllotments(db: Firestore, locationId: string, f: { blockId?: string; collegeId?: string; roomId?: string } = {}): Promise<HostelAllotment[]> {
  let q = hostelCol(db, locationId, "hostelAllotments").where("status", "==", "ACTIVE");
  if (f.blockId) q = q.where("blockId", "==", f.blockId);
  if (f.collegeId) q = q.where("collegeId", "==", f.collegeId);
  if (f.roomId) q = q.where("roomId", "==", f.roomId);
  const snap = await q.get();
  return snap.docs.map((d) => withId<HostelAllotment>(d)).sort((a, b) => compareRollNumbers(a.regdNo, b.regdNo) || a.name.localeCompare(b.name));
}

type Placement = { collegeId: string; studentId: string; roomId: string; bedNo: number };

async function readPlacement(db: Firestore, locationId: string, tx: Parameters<Parameters<Firestore["runTransaction"]>[0]>[0], p: Placement) {
  const roomRef = hostelCol(db, locationId, "hostelRooms").doc(p.roomId);
  const room = await tx.get(roomRef);
  if (!room.exists) throw NOT_FOUND("Room");
  const r = room.data() as HostelRoom;
  const blockSnap = await tx.get(hostelCol(db, locationId, "hostelBlocks").doc(r.blockId));
  if (!blockSnap.exists) throw NOT_FOUND("Block");
  const block = { ...(blockSnap.data() as HostelBlock), id: blockSnap.id };
  const lockRef = hostelCol(db, locationId, "hostelBedLocks").doc(bedLockId(p.roomId, p.bedNo));
  const lock = await tx.get(lockRef);
  return { room: r, block, lockRef, lockTaken: lock.exists && (lock.data() as { allotmentId?: string }).allotmentId !== allotmentId(p.collegeId, p.studentId) };
}

function notifyStudent(db: Firestore, collegeId: string, uid: string | undefined, title: string, message: string) {
  if (!uid) return Promise.resolve();
  return batchNotify(db, collegeId, [uid], "HOSTEL_ROOM", title, message, "/student").catch(() => undefined);
}

export async function allotStudent(db: Firestore, locationId: string, actor: HostelActor, p: Placement, now: number): Promise<HostelAllotment> {
  await collegeBelongs(db, locationId, p.collegeId);
  const student = await loadStudent(db, p.collegeId, p.studentId);
  const id = allotmentId(p.collegeId, p.studentId);
  const allotRef = hostelCol(db, locationId, "hostelAllotments").doc(id);
  const result = await runTx(db, async (tx) => {
    const prior = await tx.get(allotRef);
    if (prior.exists && (prior.data() as HostelAllotment).status === "ACTIVE") throw new HostelRefused("ALREADY_ALLOTTED", "This student already has a bed. Use Move to change it.");
    const { room, block, lockRef, lockTaken } = await readPlacement(db, locationId, tx, p);
    if (!canWorkOnBlock(actor, block)) throw NO_ACCESS();
    const bad = checkAllotable(student, block, p.collegeId);
    if (!bad.ok) throw new HostelRefused("NOT_ALLOWED", bad.error);
    const bedErr = bedProblem(room, p.bedNo);
    if (bedErr) throw new HostelRefused("BAD_BED", bedErr, 400);
    if (lockTaken) throw new HostelRefused("BED_TAKEN", "That bed was just given to another student. Pick a different bed.");
    const ev: HostelAllotmentEvent = { atMs: now, byUid: actor.uid, byName: actor.name, action: "ALLOTTED", detail: `${block.name} ${room.roomNo} bed ${p.bedNo}` };
    const a: HostelAllotment = {
      id, collegeId: p.collegeId, studentId: p.studentId, name: student.name ?? "", regdNo: student.rollNumber ?? "", gender: String(student.gender ?? ""),
      blockId: block.id, roomId: p.roomId, bedNo: Number(p.bedNo), status: "ACTIVE", sinceMs: now,
      history: [...((prior.exists ? (prior.data() as HostelAllotment).history : []) ?? []), ev],
    };
    tx.set(allotRef, a);
    tx.set(lockRef, { allotmentId: id });
    return { a, block, room };
  });
  await writeAuditLogSafe(db, p.collegeId, { action: "HOSTEL_ROOM_ALLOTTED", performedBy: actor.uid, performedByName: actor.name, targetId: p.studentId, details: { block: result.block.name, room: result.room.roomNo, bed: p.bedNo } });
  await notifyStudent(db, p.collegeId, student.uid, "Hostel Room Allotted", `You have been given ${result.block.name}, room ${result.room.roomNo}, bed ${p.bedNo}.`);
  return result.a;
}

export async function transferStudent(db: Firestore, locationId: string, actor: HostelActor, p: Placement, now: number): Promise<void> {
  const student = await loadStudent(db, p.collegeId, p.studentId);
  const id = allotmentId(p.collegeId, p.studentId);
  const allotRef = hostelCol(db, locationId, "hostelAllotments").doc(id);
  const out = await runTx(db, async (tx) => {
    const cur = await tx.get(allotRef);
    if (!cur.exists || (cur.data() as HostelAllotment).status !== "ACTIVE") throw new HostelRefused("NOT_ALLOTTED", "This student has no bed to move from.");
    const a = cur.data() as HostelAllotment;
    const fromBlockSnap = await tx.get(hostelCol(db, locationId, "hostelBlocks").doc(a.blockId));
    const fromBlock = fromBlockSnap.data() as HostelBlock;
    const oldLockRef = hostelCol(db, locationId, "hostelBedLocks").doc(bedLockId(a.roomId, a.bedNo));
    const { room, block, lockRef, lockTaken } = await readPlacement(db, locationId, tx, p);
    if (!canWorkOnBlock(actor, fromBlock) || !canWorkOnBlock(actor, block)) throw NO_ACCESS();
    if (a.roomId === p.roomId && a.bedNo === Number(p.bedNo)) throw new HostelRefused("NO_CHANGE", "The student is already in that bed.");
    const bad = checkAllotable(student, block, p.collegeId);
    if (!bad.ok) throw new HostelRefused("NOT_ALLOWED", bad.error);
    const bedErr = bedProblem(room, p.bedNo);
    if (bedErr) throw new HostelRefused("BAD_BED", bedErr, 400);
    if (lockTaken) throw new HostelRefused("BED_TAKEN", "That bed was just given to another student. Pick a different bed.");
    const ev: HostelAllotmentEvent = { atMs: now, byUid: actor.uid, byName: actor.name, action: "TRANSFERRED", detail: `${fromBlock.name} -> ${block.name} ${room.roomNo} bed ${p.bedNo}` };
    tx.delete(oldLockRef);
    tx.set(lockRef, { allotmentId: id });
    tx.update(allotRef, { blockId: block.id, roomId: p.roomId, bedNo: Number(p.bedNo), history: [...a.history, ev] });
    return { block, room };
  });
  await writeAuditLogSafe(db, p.collegeId, { action: "HOSTEL_ROOM_CHANGED", performedBy: actor.uid, performedByName: actor.name, targetId: p.studentId, details: { block: out.block.name, room: out.room.roomNo, bed: p.bedNo } });
  await notifyStudent(db, p.collegeId, student.uid, "Hostel Room Changed", `You have been moved to ${out.block.name}, room ${out.room.roomNo}, bed ${p.bedNo}.`);
}

export async function vacateStudent(db: Firestore, locationId: string, actor: HostelActor, p: { collegeId: string; studentId: string; reason?: string }, now: number): Promise<void> {
  const id = allotmentId(p.collegeId, p.studentId);
  const allotRef = hostelCol(db, locationId, "hostelAllotments").doc(id);
  const uid = (await db.collection("colleges").doc(p.collegeId).collection("students").doc(p.studentId).get()).data() as StudentDoc | undefined;
  await runTx(db, async (tx) => {
    const cur = await tx.get(allotRef);
    if (!cur.exists || (cur.data() as HostelAllotment).status !== "ACTIVE") throw new HostelRefused("NOT_ALLOTTED", "This student has no bed.");
    const a = cur.data() as HostelAllotment;
    const blockSnap = await tx.get(hostelCol(db, locationId, "hostelBlocks").doc(a.blockId));
    if (!canWorkOnBlock(actor, blockSnap.data() as HostelBlock)) throw NO_ACCESS();
    const repRef = hostelCol(db, locationId, "hostelReps").doc(id);
    const ev: HostelAllotmentEvent = { atMs: now, byUid: actor.uid, byName: actor.name, action: "VACATED", detail: String(p.reason ?? "").trim().slice(0, 200) };
    tx.delete(hostelCol(db, locationId, "hostelBedLocks").doc(bedLockId(a.roomId, a.bedNo)));
    tx.delete(repRef); // a representative who leaves the hostel is no longer one
    tx.update(allotRef, { status: "VACATED", vacatedAtMs: now, history: [...a.history, ev] });
  });
  await writeAuditLogSafe(db, p.collegeId, { action: "HOSTEL_ROOM_VACATED", performedBy: actor.uid, performedByName: actor.name, targetId: p.studentId, details: { reason: p.reason ?? "" } });
  await notifyStudent(db, p.collegeId, uid?.uid, "Hostel Room Vacated", "Your hostel bed was released.");
}

// ─── Hostel representatives ────────────────────────────────────────────────────

export async function listReps(db: Firestore, locationId: string, blockIds?: string[]): Promise<HostelRep[]> {
  const snap = await hostelCol(db, locationId, "hostelReps").get();
  return snap.docs.map((d) => withId<HostelRep>(d)).filter((r) => !blockIds || blockIds.includes(r.blockId)).sort((a, b) => a.name.localeCompare(b.name));
}

export async function appointRep(db: Firestore, locationId: string, actor: HostelActor, p: { collegeId: string; studentId: string }, now: number): Promise<void> {
  const id = allotmentId(p.collegeId, p.studentId);
  await runTx(db, async (tx) => {
    const aSnap = await tx.get(hostelCol(db, locationId, "hostelAllotments").doc(id));
    const a = aSnap.exists ? (aSnap.data() as HostelAllotment) : null;
    if (!a || a.status !== "ACTIVE") throw new HostelRefused("NOT_ALLOTTED", "Only a student who has a hostel bed can be a representative.");
    const blockSnap = await tx.get(hostelCol(db, locationId, "hostelBlocks").doc(a.blockId));
    if (!canWorkOnBlock(actor, blockSnap.data() as HostelBlock)) throw NO_ACCESS();
    const rep: HostelRep = { id, collegeId: p.collegeId, studentId: p.studentId, name: a.name, regdNo: a.regdNo, blockId: a.blockId, appointedByUid: actor.uid, appointedByName: actor.name, atMs: now };
    tx.set(hostelCol(db, locationId, "hostelReps").doc(id), rep);
  });
  await writeAuditLogSafe(db, p.collegeId, { action: "HOSTEL_REP_APPOINTED", performedBy: actor.uid, performedByName: actor.name, targetId: p.studentId });
}

export async function revokeRep(db: Firestore, locationId: string, actor: HostelActor, p: { collegeId: string; studentId: string }): Promise<void> {
  const ref = hostelCol(db, locationId, "hostelReps").doc(allotmentId(p.collegeId, p.studentId));
  const snap = await ref.get();
  if (!snap.exists) return;
  const rep = snap.data() as HostelRep;
  const block = await hostelCol(db, locationId, "hostelBlocks").doc(rep.blockId).get();
  if (!block.exists || !canWorkOnBlock(actor, block.data() as HostelBlock)) throw NO_ACCESS();
  await ref.delete();
  await writeAuditLogSafe(db, p.collegeId, { action: "HOSTEL_REP_REMOVED", performedBy: actor.uid, performedByName: actor.name, targetId: p.studentId });
}

// ─── Numbers for the dashboards ────────────────────────────────────────────────

export interface BlockSummary { id: string; name: string; code: string; gender: string; area?: string; collegeIds?: string[]; floors: number; active: boolean; wardenUids: string[]; geofence?: CampusLocation | null; rooms: number; beds: number; occupied: number; acBeds: number }

/** Per-block room / bed / occupied counts. `blockIds` narrows to a Warden's blocks, `collegeId` counts only that college's students (AO). */
export async function summarize(db: Firestore, locationId: string, f: { blockIds?: string[]; collegeId?: string } = {}): Promise<BlockSummary[]> {
  const [blocks, rooms, allots] = await Promise.all([listBlocks(db, locationId), listRooms(db, locationId), listAllotments(db, locationId, f.collegeId ? { collegeId: f.collegeId } : {})]);
  const allAllots = f.collegeId ? await listAllotments(db, locationId) : allots;
  return blocks.filter((b) => !f.blockIds || f.blockIds.includes(b.id)).map((b) => {
    const rs = rooms.filter((r) => r.blockId === b.id && r.active);
    const occupiedAll = allAllots.filter((a) => a.blockId === b.id).length;
    return {
      id: b.id, name: b.name, code: b.code, gender: b.gender, ...(b.area ? { area: b.area } : {}), collegeIds: b.collegeIds ?? [], floors: b.floors, active: b.active, wardenUids: b.wardenUids,
      geofence: b.geofence ?? null,
      rooms: rs.length, beds: rs.reduce((n, r) => n + r.beds, 0), acBeds: rs.filter((r) => r.ac).reduce((n, r) => n + r.beds, 0),
      // Occupancy is the whole block's (a college AO still sees how full the block is), but `mine` below counts only its own students.
      occupied: occupiedAll,
    };
  });
}

// ─── Student detail & college overview ─────────────────────────────────────────

export interface HostelStudentDetail {
  student: StudentRecord;
  collegeName: string;
  allotment: HostelAllotment | null;
  block: { id: string; name: string; code: string; gender: string } | null;
  room: { id: string; roomNo: string; floor: number; ac: boolean; beds: number } | null;
}

/**
 * Full student dossier for hostel staff (Administration, DCW, Super Admin, or an assigned Warden).
 * Wardens may view students allotted to their blocks, or unallotted hostellers whose gender matches one of their blocks.
 */
export async function getHostelStudentDetail(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  collegeId: string,
  studentId: string,
): Promise<HostelStudentDetail> {
  const collegeSnap = await db.collection("colleges").doc(collegeId).get();
  if (!collegeSnap.exists || (collegeSnap.data() as { locationId?: string }).locationId !== locationId) {
    throw new HostelRefused("BAD_COLLEGE", "That college is not part of this location.", 400);
  }
  const collegeName = (collegeSnap.data() as { name?: string }).name ?? collegeId;

  const [studentSnap, allotSnap] = await Promise.all([
    db.collection("colleges").doc(collegeId).collection("students").doc(studentId).get(),
    hostelCol(db, locationId, "hostelAllotments").doc(allotmentId(collegeId, studentId)).get(),
  ]);
  if (!studentSnap.exists) throw NOT_FOUND("Student");

  const student = { ...(studentSnap.data() as StudentRecord), id: studentSnap.id, collegeId };
  const allotment = allotSnap.exists ? withId<HostelAllotment>(allotSnap) : null;
  const activeAllot = allotment?.status === "ACTIVE" ? allotment : null;

  let block: HostelBlock | null = null;
  let room: HostelRoom | null = null;
  if (activeAllot) {
    const [bSnap, rSnap] = await Promise.all([
      hostelCol(db, locationId, "hostelBlocks").doc(activeAllot.blockId).get(),
      hostelCol(db, locationId, "hostelRooms").doc(activeAllot.roomId).get(),
    ]);
    if (bSnap.exists) block = withId<HostelBlock>(bSnap);
    if (rSnap.exists) room = withId<HostelRoom>(rSnap);
  }

  if (actor.role === "WARDEN") {
    if (activeAllot) {
      if (!block || !canWorkOnBlock(actor, block)) throw NO_ACCESS();
    } else {
      const myBlocks = (await listBlocks(db, locationId)).filter((b) => b.active && b.wardenUids.includes(actor.uid));
      const g = blockGenderOf(student.gender);
      const isHosteller = student.hosteller === true || String(student.hosteller).toLowerCase() === "yes";
      const canSee = isHosteller && !!g && myBlocks.some((b) => b.gender === g);
      if (!canSee) throw NO_ACCESS();
    }
  }

  return {
    student,
    collegeName,
    allotment,
    block: block ? { id: block.id, name: block.name, code: block.code, gender: block.gender } : null,
    room: room ? { id: room.id, roomNo: room.roomNo, floor: room.floor, ac: room.ac, beds: room.beds } : null,
  };
}

export interface CollegeHostelStudentRow {
  studentId: string;
  name: string;
  regdNo: string;
  gender: string;
  department: string;
  course: string;
  year: number | null;
  section: string;
  mobileNo: string;
  sinceMs: number;
  bedNo: number;
  blockId: string;
  block: string;
  room: string;
  floor: number | null;
  ac: boolean;
}

export interface CollegeUnallottedHostellerRow {
  studentId: string;
  name: string;
  regdNo: string;
  gender: string;
  department: string;
  course: string;
  year: number | null;
  section: string;
}

export interface CollegeHostelOverview {
  students: CollegeHostelStudentRow[];
  unallotted: CollegeUnallottedHostellerRow[];
  blocks: { id: string; name: string; gender: string; beds: number; occupied: number; mine: number; collegeIds?: string[] }[];
  totals: { students: number; unallotted: number };
}

/** Shared college-level hostel summary used by both the college Hostel AO login and Principal / Vice Principal. */
export async function getCollegeHostelOverview(db: Firestore, locationId: string, collegeId: string): Promise<CollegeHostelOverview> {
  const [blocks, rooms, mine, summary, hostellersSnap] = await Promise.all([
    listBlocks(db, locationId),
    listRooms(db, locationId),
    listAllotments(db, locationId, { collegeId }),
    summarize(db, locationId),
    db.collection("colleges").doc(collegeId).collection("students").where("hosteller", "==", true).get(),
  ]);

  const studentMap = new Map<string, Partial<StudentRecord>>();
  for (const d of hostellersSnap.docs) studentMap.set(d.id, d.data() as Partial<StudentRecord>);

  const missingIds = mine.map((a) => a.studentId).filter((id) => !studentMap.has(id));
  if (missingIds.length > 0) {
    const col = db.collection("colleges").doc(collegeId).collection("students");
    const extraSnaps = await Promise.all(missingIds.map((id) => col.doc(id).get()));
    for (const s of extraSnaps) {
      if (s.exists) studentMap.set(s.id, s.data() as Partial<StudentRecord>);
    }
  }

  const blockOf = new Map(blocks.map((b) => [b.id, b]));
  const roomOf = new Map(rooms.map((r) => [r.id, r]));

  const students: CollegeHostelStudentRow[] = mine.map((a) => {
    const rec = studentMap.get(a.studentId);
    const room = roomOf.get(a.roomId);
    return {
      studentId: a.studentId,
      name: rec?.name || a.name,
      regdNo: rec?.rollNumber || a.regdNo,
      gender: rec?.gender || a.gender,
      department: rec?.secondaryDepartment || rec?.department || "",
      course: rec?.course || "",
      year: typeof rec?.year === "number" ? rec.year : null,
      section: rec?.section || "",
      mobileNo: rec?.mobileNo || "",
      sinceMs: a.sinceMs,
      bedNo: a.bedNo,
      blockId: a.blockId,
      block: blockOf.get(a.blockId)?.name ?? "",
      room: room?.roomNo ?? "",
      floor: room ? room.floor : null,
      ac: room?.ac === true,
    };
  });

  const allottedIds = new Set(mine.map((a) => a.studentId));
  const unallotted: CollegeUnallottedHostellerRow[] = hostellersSnap.docs
    .map((d) => ({ id: d.id, ...(d.data() as Partial<StudentRecord>) }))
    .filter((s) => !allottedIds.has(s.id) && !["DISCONTINUED", "GRADUATED"].includes(String(s.status ?? "").toUpperCase()))
    .sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber))
    .map((s) => ({
      studentId: s.id,
      name: s.name ?? "",
      regdNo: s.rollNumber ?? "",
      gender: s.gender ?? "",
      department: s.secondaryDepartment || s.department || "",
      course: s.course ?? "",
      year: typeof s.year === "number" ? s.year : null,
      section: s.section ?? "",
    }));

  const perBlock = summary.map((b) => ({
    id: b.id,
    name: b.name,
    gender: b.gender,
    beds: b.beds,
    occupied: b.occupied,
    mine: mine.filter((a) => a.blockId === b.id).length,
    collegeIds: b.collegeIds ?? [],
  }));

  return {
    students,
    unallotted,
    blocks: perBlock,
    totals: { students: students.length, unallotted: unallotted.length },
  };
}
