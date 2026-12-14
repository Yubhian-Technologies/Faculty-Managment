import type { Firestore } from "firebase-admin/firestore";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { checkCampusGeofence } from "@/lib/attendance/geofence";
import { istDateKey } from "@/lib/attendance/istTime";
import { listPasskeys, removeAllPasskeys, verifyAttendancePasskey } from "@/lib/attendance/passkeys";
import { COMPUTER_COPY_MESSAGE, deviceKindOf, passkeyRouteOf } from "@/lib/attendance/passkeyDevice";
import type {
  HostelAllotment, HostelAttendanceRecord, HostelAttendanceStatus, HostelBlock, HostelCaretaker, HostelRoom,
} from "@/types/hostel";
import { HostelRefused, allotmentId, canWorkOnBlock, hostelAttendanceDocId } from "./rules";
import { hostelCol, listAllotments, listBlocks, listRooms, type HostelActor } from "./server";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

function cleanDate(raw?: string | null): string {
  const d = (raw ?? "").trim();
  if (!d) return istDateKey();
  if (!DATE_RE.test(d)) throw new HostelRefused("BAD_INPUT", "Invalid date (expected YYYY-MM-DD).", 400);
  return d;
}

export async function resolveCollegeLocation(db: Firestore, collegeId: string): Promise<string> {
  const cSnap = await db.collection("colleges").doc(collegeId).get();
  const locationId = (cSnap.data() as { locationId?: string } | undefined)?.locationId;
  if (!cSnap.exists || !locationId) throw new HostelRefused("NO_LOCATION", "College location is not configured.", 400);
  return locationId;
}

export async function getStudentHostelAttendanceView(
  db: Firestore,
  collegeId: string,
  studentId: string,
  uid: string,
) {
  const locationId = await resolveCollegeLocation(db, collegeId);
  const allotSnap = await hostelCol(db, locationId, "hostelAllotments").doc(allotmentId(collegeId, studentId)).get();
  const allotment = allotSnap.exists ? withId<HostelAllotment>(allotSnap) : null;
  if (!allotment || allotment.status !== "ACTIVE") {
    return { allotted: false as const };
  }

  const today = istDateKey();
  const [blockSnap, roomSnap, todaySnap, historySnap, passkeys] = await Promise.all([
    hostelCol(db, locationId, "hostelBlocks").doc(allotment.blockId).get(),
    hostelCol(db, locationId, "hostelRooms").doc(allotment.roomId).get(),
    hostelCol(db, locationId, "hostelAttendance").doc(hostelAttendanceDocId(today, collegeId, studentId)).get(),
    hostelCol(db, locationId, "hostelAttendance")
      .where("collegeId", "==", collegeId)
      .where("studentId", "==", studentId)
      .get(),
    listPasskeys(db, collegeId, uid),
  ]);

  const block = blockSnap.exists ? withId<HostelBlock>(blockSnap) : null;
  const room = roomSnap.exists ? withId<HostelRoom>(roomSnap) : null;
  const todayRecord = todaySnap.exists ? withId<HostelAttendanceRecord>(todaySnap) : null;
  const history = historySnap.docs
    .map((d) => withId<HostelAttendanceRecord>(d))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 14);

  return {
    allotted: true as const,
    today,
    locationId,
    allotment: { blockId: allotment.blockId, roomId: allotment.roomId, bedNo: allotment.bedNo },
    block: block ? { id: block.id, name: block.name, code: block.code, geofence: block.geofence ?? null } : null,
    room: room ? { id: room.id, roomNo: room.roomNo, floor: room.floor, ac: room.ac } : null,
    todayRecord,
    history,
    passkeys,
  };
}

export async function markStudentSelfHostelAttendance(
  db: Firestore,
  collegeId: string,
  studentId: string,
  uid: string,
  studentName: string,
  input: {
    latitude?: unknown;
    longitude?: unknown;
    passkeyResponse?: AuthenticationResponseJSON;
    touchPoints?: unknown;
    screenShort?: unknown;
  },
  request: Request,
  now: number,
): Promise<HostelAttendanceRecord> {
  const locationId = await resolveCollegeLocation(db, collegeId);
  const allotSnap = await hostelCol(db, locationId, "hostelAllotments").doc(allotmentId(collegeId, studentId)).get();
  const allotment = allotSnap.exists ? withId<HostelAllotment>(allotSnap) : null;
  if (!allotment || allotment.status !== "ACTIVE") {
    throw new HostelRefused("NOT_ALLOTTED", "You do not have an active hostel room allotment.", 403);
  }

  const blockSnap = await hostelCol(db, locationId, "hostelBlocks").doc(allotment.blockId).get();
  if (!blockSnap.exists) throw new HostelRefused("NOT_FOUND", "Hostel block not found.", 404);
  const block = withId<HostelBlock>(blockSnap);
  if (!block.geofence) {
    throw new HostelRefused("NO_GEOFENCE", "Your hostel block's location boundary is not set yet. Ask Administration to configure it.", 409);
  }

  const lat = Number(input.latitude);
  const lng = Number(input.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw new HostelRefused("BAD_LOCATION", "Location coordinates are required to mark hostel attendance.", 400);
  }
  const geo = checkCampusGeofence(lat, lng, block.geofence);
  if (!geo.withinBounds) {
    throw new HostelRefused("OUTSIDE_GEOFENCE", geo.message ?? "You are outside the hostel boundary.", 403);
  }

  if (!input.passkeyResponse?.id) {
    throw new HostelRefused("PASSKEY_REQUIRED", "Verify with your registered phone's fingerprint or screen lock.", 400);
  }
  const kind = deviceKindOf(request.headers, input.touchPoints, input.screenShort);
  if (!passkeyRouteOf(input.passkeyResponse.authenticatorAttachment, kind)) {
    throw new HostelRefused("PASSKEY_COMPUTER", COMPUTER_COPY_MESSAGE, 403);
  }

  await verifyAttendancePasskey(db, collegeId, uid, input.passkeyResponse, request);

  const date = istDateKey(new Date(now));
  const docId = hostelAttendanceDocId(date, collegeId, studentId);
  const ref = hostelCol(db, locationId, "hostelAttendance").doc(docId);

  return db.runTransaction(async (tx) => {
    const existing = await tx.get(ref);
    if (existing.exists) {
      throw new HostelRefused("ALREADY_MARKED", "Your hostel attendance for today has already been recorded.", 409);
    }
    const record: HostelAttendanceRecord = {
      id: docId,
      date,
      collegeId,
      studentId,
      name: allotment.name || studentName,
      regdNo: allotment.regdNo,
      blockId: allotment.blockId,
      roomId: allotment.roomId,
      bedNo: allotment.bedNo,
      status: "IN",
      source: "PASSKEY",
      markedAtMs: now,
      markedByUid: uid,
      markedByName: allotment.name || studentName,
      markedByRole: "STUDENT",
      coords: { latitude: lat, longitude: lng },
    };
    tx.set(ref, record);
    return record;
  });
}

export interface BlockAttendanceRow {
  collegeId: string;
  collegeName: string;
  studentId: string;
  name: string;
  regdNo: string;
  roomId: string;
  roomNo: string;
  floor: number;
  bedNo: number;
  record: HostelAttendanceRecord | null;
}

export async function getBlockHostelAttendance(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  params: { date?: string | null; blockId?: string | null },
) {
  const date = cleanDate(params.date);
  const blocks = await listBlocks(db, locationId);
  const visibleBlocks = blocks.filter((b) => canWorkOnBlock(actor, b));
  const blockId = params.blockId || visibleBlocks[0]?.id || "";
  if (!blockId) {
    return { date, blockId: "", rows: [] as BlockAttendanceRow[], caretakers: [] as { id: string; name: string; role: string }[], summary: { total: 0, inCount: 0, outCount: 0, unmarkedCount: 0 } };
  }
  const block = blocks.find((b) => b.id === blockId);
  if (!block) throw new HostelRefused("NOT_FOUND", "Hostel block not found.", 404);
  if (!canWorkOnBlock(actor, block)) {
    throw new HostelRefused("NO_ACCESS", "You can only view attendance for blocks assigned to you.", 403);
  }

  const [rooms, allots, attSnap, caretakersSnap, collegesSnap] = await Promise.all([
    listRooms(db, locationId, blockId),
    listAllotments(db, locationId, { blockId }),
    hostelCol(db, locationId, "hostelAttendance").where("date", "==", date).where("blockId", "==", blockId).get(),
    hostelCol(db, locationId, "hostelCaretakers").where("blockId", "==", blockId).get(),
    db.collection("colleges").where("locationId", "==", locationId).get(),
  ]);

  const roomMap = new Map(rooms.map((r) => [r.id, r]));
  const collegeMap = new Map(collegesSnap.docs.map((d) => [d.id, (d.data() as { name?: string }).name ?? d.id]));
  const recordMap = new Map(attSnap.docs.map((d) => {
    const rec = withId<HostelAttendanceRecord>(d);
    return [`${rec.collegeId}__${rec.studentId}`, rec];
  }));

  const rows: BlockAttendanceRow[] = allots
    .map((a) => {
      const r = roomMap.get(a.roomId);
      return {
        collegeId: a.collegeId,
        collegeName: collegeMap.get(a.collegeId) ?? a.collegeId,
        studentId: a.studentId,
        name: a.name,
        regdNo: a.regdNo,
        roomId: a.roomId,
        roomNo: r?.roomNo ?? "",
        floor: r?.floor ?? 0,
        bedNo: a.bedNo,
        record: recordMap.get(`${a.collegeId}__${a.studentId}`) ?? null,
      };
    })
    .sort((a, b) => a.floor - b.floor || a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true }) || a.bedNo - b.bedNo);

  const caretakers = caretakersSnap.docs
    .map((d) => withId<HostelCaretaker>(d))
    .filter((c) => c.active)
    .map((c) => ({ id: c.id, name: c.name, role: c.role }))
    .sort((a, b) => a.name.localeCompare(b.name));

  let inCount = 0;
  let outCount = 0;
  for (const row of rows) {
    if (row.record?.status === "IN") inCount++;
    else if (row.record?.status === "OUT") outCount++;
  }

  return {
    date,
    blockId,
    rows,
    caretakers,
    summary: { total: rows.length, inCount, outCount, unmarkedCount: rows.length - inCount - outCount },
  };
}

export async function markBlockHostelAttendance(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  input: {
    date?: string;
    blockId?: string;
    entries?: { collegeId: string; studentId: string; status: HostelAttendanceStatus; note?: string }[];
    onBehalfOfCaretakerId?: string;
  },
  now: number,
): Promise<{ saved: number }> {
  if (actor.role !== "WARDEN") {
    throw new HostelRefused("NO_ACCESS", "Only the assigned Warden can mark or update hostel attendance.", 403);
  }
  const date = cleanDate(input.date);
  const blockId = String(input.blockId ?? "").trim();
  if (!blockId) throw new HostelRefused("BAD_INPUT", "Select a hostel block.", 400);

  const blockSnap = await hostelCol(db, locationId, "hostelBlocks").doc(blockId).get();
  if (!blockSnap.exists) throw new HostelRefused("NOT_FOUND", "Block not found.", 404);
  const block = withId<HostelBlock>(blockSnap);
  if (!canWorkOnBlock(actor, block)) {
    throw new HostelRefused("NO_ACCESS", "You can only mark attendance for blocks assigned to you.", 403);
  }

  const entries = Array.isArray(input.entries) ? input.entries : [];
  if (entries.length === 0) throw new HostelRefused("BAD_INPUT", "Mark at least one student.", 400);
  if (entries.length > 500) throw new HostelRefused("BAD_INPUT", "Mark at most 500 students at a time.", 400);

  let caretakerName: string | undefined;
  let caretakerId: string | undefined;
  if (input.onBehalfOfCaretakerId) {
    const cSnap = await hostelCol(db, locationId, "hostelCaretakers").doc(input.onBehalfOfCaretakerId).get();
    if (!cSnap.exists) throw new HostelRefused("BAD_INPUT", "Selected caretaker/ayah was not found.", 400);
    const c = withId<HostelCaretaker>(cSnap);
    if (!c.active || c.blockId !== blockId) {
      throw new HostelRefused("BAD_INPUT", "Selected caretaker/ayah does not belong to this block.", 400);
    }
    caretakerId = c.id;
    caretakerName = `${c.name} (${c.role === "CARETAKER" ? "Caretaker" : "Ayah"})`;
  }

  const activeAllots = await listAllotments(db, locationId, { blockId });
  const allotMap = new Map(activeAllots.map((a) => [`${a.collegeId}__${a.studentId}`, a]));

  const batch = db.batch();
  let saved = 0;
  for (const e of entries) {
    if (e.status !== "IN" && e.status !== "OUT") {
      throw new HostelRefused("BAD_INPUT", "Attendance status must be IN or OUT.", 400);
    }
    const a = allotMap.get(`${e.collegeId}__${e.studentId}`);
    if (!a) {
      throw new HostelRefused("BAD_INPUT", "One or more students do not have an active bed in this block.", 400);
    }
    const id = hostelAttendanceDocId(date, a.collegeId, a.studentId);
    const note = String(e.note ?? "").trim().slice(0, 200);
    const record: HostelAttendanceRecord = {
      id,
      date,
      collegeId: a.collegeId,
      studentId: a.studentId,
      name: a.name,
      regdNo: a.regdNo,
      blockId: a.blockId,
      roomId: a.roomId,
      bedNo: a.bedNo,
      status: e.status,
      source: "WARDEN",
      markedAtMs: now,
      markedByUid: actor.uid,
      markedByName: actor.name,
      markedByRole: "WARDEN",
      ...(caretakerId ? { onBehalfOfCaretakerId: caretakerId, onBehalfOfCaretakerName: caretakerName } : {}),
      ...(note ? { note } : {}),
    };
    batch.set(hostelCol(db, locationId, "hostelAttendance").doc(id), record);
    saved++;
  }
  await batch.commit();
  return { saved };
}

export async function resetHostelStudentPasskey(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  collegeId: string,
  studentId: string,
): Promise<{ removed: number }> {
  const cSnap = await db.collection("colleges").doc(collegeId).get();
  if (!cSnap.exists || (cSnap.data() as { locationId?: string }).locationId !== locationId) {
    throw new HostelRefused("BAD_COLLEGE", "That college is not part of this location.", 400);
  }
  const allotSnap = await hostelCol(db, locationId, "hostelAllotments").doc(allotmentId(collegeId, studentId)).get();
  const allot = allotSnap.exists ? withId<HostelAllotment>(allotSnap) : null;
  if (!allot || allot.status !== "ACTIVE") {
    throw new HostelRefused("NOT_ALLOTTED", "Student has no active hostel allotment.", 404);
  }
  if (actor.role === "WARDEN") {
    const bSnap = await hostelCol(db, locationId, "hostelBlocks").doc(allot.blockId).get();
    if (!bSnap.exists || !canWorkOnBlock(actor, bSnap.data() as HostelBlock)) {
      throw new HostelRefused("NO_ACCESS", "You can only reset passkeys for students in your assigned blocks.", 403);
    }
  }
  const sSnap = await db.collection("colleges").doc(collegeId).collection("students").doc(studentId).get();
  const uid = (sSnap.data() as { uid?: string } | undefined)?.uid;
  if (!uid) return { removed: 0 };
  return { removed: await removeAllPasskeys(db, collegeId, uid) };
}

export async function getCollegeHostelAttendance(
  db: Firestore,
  locationId: string,
  collegeId: string,
  rawDate?: string | null,
) {
  const date = cleanDate(rawDate);
  const [blocks, rooms, allots, attSnap] = await Promise.all([
    listBlocks(db, locationId),
    listRooms(db, locationId),
    listAllotments(db, locationId, { collegeId }),
    hostelCol(db, locationId, "hostelAttendance").where("date", "==", date).where("collegeId", "==", collegeId).get(),
  ]);
  const blockMap = new Map(blocks.map((b) => [b.id, b]));
  const roomMap = new Map(rooms.map((r) => [r.id, r]));
  const recordMap = new Map(attSnap.docs.map((d) => {
    const rec = withId<HostelAttendanceRecord>(d);
    return [rec.studentId, rec];
  }));

  const rows = allots
    .map((a) => {
      const r = roomMap.get(a.roomId);
      return {
        studentId: a.studentId,
        name: a.name,
        regdNo: a.regdNo,
        block: blockMap.get(a.blockId)?.name ?? "",
        room: r?.roomNo ?? "",
        bedNo: a.bedNo,
        ac: r?.ac === true,
        record: recordMap.get(a.studentId) ?? null,
      };
    })
    .sort((a, b) => a.block.localeCompare(b.block) || a.room.localeCompare(b.room, undefined, { numeric: true }) || a.bedNo - b.bedNo);

  let inCount = 0;
  let outCount = 0;
  for (const r of rows) {
    if (r.record?.status === "IN") inCount++;
    else if (r.record?.status === "OUT") outCount++;
  }
  return {
    date,
    rows,
    summary: { total: rows.length, inCount, outCount, unmarkedCount: rows.length - inCount - outCount },
  };
}
