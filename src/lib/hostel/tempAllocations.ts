import type { Firestore } from "firebase-admin/firestore";
import type { HostelAllotment, HostelBlock, HostelRoom, HostelTempAllocation } from "@/types/hostel";
import {
  HostelRefused,
  canWorkOnBlock,
  cleanTempAllocationInput,
  cleanTempAllocationStatusPatch,
  tempAllocationIntervalsOverlap,
} from "./rules";
import { notifyLocationUsers } from "./notifyHostel";
import { hostelCol, listBlocks, type HostelActor } from "./server";

const NOT_FOUND = (what: string) => new HostelRefused("NOT_FOUND", `${what} not found.`, 404);
const DCW_ONLY = () =>
  new HostelRefused("NO_ACCESS", "Only the Deputy Chief Warden can allocate or update transit & temporary rooms.", 403);
const NO_ACCESS = () =>
  new HostelRefused("NO_ACCESS", "You do not have permission to view transit & temporary room allocations.", 403);
const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

export async function listTempAllocations(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
): Promise<HostelTempAllocation[]> {
  const isViewer =
    actor.role === "DEPUTY_CHIEF_WARDEN" ||
    actor.role === "ADMINISTRATION" ||
    actor.role === "SUPER_ADMIN" ||
    actor.role === "WARDEN";
  if (!isViewer) throw NO_ACCESS();

  const [blocks, snap] = await Promise.all([
    actor.role === "WARDEN" ? listBlocks(db, locationId) : Promise.resolve(null),
    hostelCol(db, locationId, "hostelTempAllocations").get(),
  ]);
  const allowedBlocks = blocks
    ? new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id))
    : null;

  const statusOrder = { ACTIVE: 0, COMPLETED: 1, CANCELLED: 2 } as const;
  return snap.docs
    .map((d) => withId<HostelTempAllocation>(d))
    .filter((a) => {
      if (!allowedBlocks) return true;
      return a.roomSource === "HOSTEL_ROOM" && a.blockId !== "" && allowedBlocks.has(a.blockId);
    })
    .sort((a, b) => {
      const sDiff = (statusOrder[a.status] ?? 9) - (statusOrder[b.status] ?? 9);
      if (sDiff !== 0) return sDiff;
      return b.createdAtMs - a.createdAtMs;
    });
}

export async function createTempAllocation(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelTempAllocation> {
  if (actor.role !== "DEPUTY_CHIEF_WARDEN") throw DCW_ONLY();
  const clean = cleanTempAllocationInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  let collegeName = "";
  let studentName = v.studentName;
  let studentRegdNo = v.studentRegdNo;

  if (v.collegeId) {
    const colSnap = await db.collection("colleges").doc(v.collegeId).get();
    if (!colSnap.exists || (colSnap.data() as { locationId?: string }).locationId !== locationId) {
      throw new HostelRefused("BAD_COLLEGE", "Selected college does not belong to this location.", 400);
    }
    collegeName = (colSnap.data() as { name?: string }).name ?? v.collegeId;

    if (v.studentId) {
      const stuSnap = await db.collection("colleges").doc(v.collegeId).collection("students").doc(v.studentId).get();
      if (stuSnap.exists) {
        const s = stuSnap.data() as { name?: string; rollNumber?: string };
        if (!studentName && s.name) studentName = s.name;
        if (!studentRegdNo && s.rollNumber) studentRegdNo = s.rollNumber;
      }
    }
  }

  let notifyWardenUids: string[] = [];

  const created = await db.runTransaction(async (tx) => {
    const activeTempSnap = await tx.get(
      hostelCol(db, locationId, "hostelTempAllocations").where("status", "==", "ACTIVE"),
    );

    let blockName = "";
    let roomNo = v.roomNo;

    if (v.roomSource === "HOSTEL_ROOM") {
      const blockRef = hostelCol(db, locationId, "hostelBlocks").doc(v.blockId);
      const roomRef = hostelCol(db, locationId, "hostelRooms").doc(v.roomId);
      const permAllotsQuery = hostelCol(db, locationId, "hostelAllotments")
        .where("roomId", "==", v.roomId)
        .where("status", "==", "ACTIVE");

      const [blockSnap, roomSnap, permSnap] = await Promise.all([
        tx.get(blockRef),
        tx.get(roomRef),
        tx.get(permAllotsQuery),
      ]);

      if (!blockSnap.exists) throw NOT_FOUND("Hostel block");
      const block = blockSnap.data() as HostelBlock;
      if (!block.active) throw new HostelRefused("INACTIVE", "Selected hostel block is inactive.", 400);

      if (!roomSnap.exists) throw NOT_FOUND("Hostel room");
      const room = roomSnap.data() as HostelRoom;
      if (room.blockId !== v.blockId || !room.active) {
        throw new HostelRefused("BAD_ROOM", "Selected room is not active in that hostel block.", 400);
      }

      if (v.bedNo !== null && v.bedNo > room.beds) {
        throw new HostelRefused("BAD_BED", `Room ${room.roomNo} only has ${room.beds} bed(s).`, 400);
      }

      const activePerm = permSnap.docs.map((d) => d.data() as HostelAllotment);
      if (activePerm.length >= room.beds) {
        throw new HostelRefused("NO_VACANT_BEDS", `Room ${room.roomNo} in ${block.name} has no vacant beds.`, 409);
      }
      if (v.bedNo === null && activePerm.length > 0) {
        throw new HostelRefused(
          "ROOM_HAS_RESIDENTS",
          `Room ${room.roomNo} currently has regular hostel resident(s). Select a specific vacant bed instead of the whole room.`,
          409,
        );
      }
      if (v.bedNo !== null) {
        const resident = activePerm.find((a) => a.bedNo === v.bedNo);
        if (resident) {
          throw new HostelRefused(
            "BED_OCCUPIED",
            `Bed ${v.bedNo} in Room ${room.roomNo} is occupied by ${resident.name}. Choose a vacant bed.`,
            409,
          );
        }
      }

      for (const doc of activeTempSnap.docs) {
        const cur = withId<HostelTempAllocation>(doc);
        if (cur.roomSource !== "HOSTEL_ROOM" || cur.roomId !== v.roomId) continue;
        const bedClash = !cur.bedNo || !v.bedNo || cur.bedNo === v.bedNo;
        if (
          bedClash &&
          tempAllocationIntervalsOverlap(
            cur.checkInDate,
            cur.checkInTime,
            cur.checkOutDate,
            cur.checkOutTime,
            v.checkInDate,
            v.checkInTime,
            v.checkOutDate,
            v.checkOutTime,
          )
        ) {
          throw new HostelRefused(
            "ROOM_CONFLICT",
            `Room ${room.roomNo}${v.bedNo ? ` (Bed ${v.bedNo})` : ""} is already allocated to ${cur.occupantName} (${cur.checkInDate} ${cur.checkInTime} – ${cur.checkOutDate} ${cur.checkOutTime}).`,
            409,
          );
        }
      }

      blockName = block.name;
      roomNo = room.roomNo;
      notifyWardenUids = block.wardenUids ?? [];
    } else {
      const targetName = v.roomNo.toLowerCase();
      for (const doc of activeTempSnap.docs) {
        const cur = withId<HostelTempAllocation>(doc);
        if (cur.roomSource !== "GUEST_ROOM" || cur.roomNo.toLowerCase() !== targetName) continue;
        if (
          tempAllocationIntervalsOverlap(
            cur.checkInDate,
            cur.checkInTime,
            cur.checkOutDate,
            cur.checkOutTime,
            v.checkInDate,
            v.checkInTime,
            v.checkOutDate,
            v.checkOutTime,
          )
        ) {
          throw new HostelRefused(
            "ROOM_CONFLICT",
            `Guest / Transit Room "${v.roomNo}" is already allotted to ${cur.occupantName} (${cur.checkInDate} ${cur.checkInTime} – ${cur.checkOutDate} ${cur.checkOutTime}).`,
            409,
          );
        }
      }
      blockName = "Guest / Transit Room";
    }

    const ref = hostelCol(db, locationId, "hostelTempAllocations").doc();
    const record: Omit<HostelTempAllocation, "id"> = {
      allocationType: v.allocationType,
      status: "ACTIVE",
      roomSource: v.roomSource,
      blockId: v.blockId,
      blockName,
      roomId: v.roomId,
      roomNo,
      bedNo: v.bedNo,
      ...(v.collegeId ? { collegeId: v.collegeId } : {}),
      ...(collegeName ? { collegeName } : {}),
      ...(v.studentId ? { studentId: v.studentId } : {}),
      studentName,
      studentRegdNo,
      occupantName: v.occupantName,
      ...(v.relationship ? { relationship: v.relationship } : {}),
      mobile: v.mobile,
      ...(v.email ? { email: v.email } : {}),
      ...(v.idProofType ? { idProofType: v.idProofType } : {}),
      ...(v.idProofNumber ? { idProofNumber: v.idProofNumber } : {}),
      guestCount: v.guestCount,
      ...(v.address ? { address: v.address } : {}),
      purpose: v.purpose,
      checkInDate: v.checkInDate,
      checkInTime: v.checkInTime,
      checkOutDate: v.checkOutDate,
      checkOutTime: v.checkOutTime,
      actualCheckOutMs: null,
      feeAmount: v.feeAmount,
      feeStatus: v.feeStatus,
      ...(v.paymentMode ? { paymentMode: v.paymentMode } : {}),
      ...(v.feeReceiptNo ? { feeReceiptNo: v.feeReceiptNo } : {}),
      feePaidAtMs: v.feeStatus === "PAID" ? now : null,
      ...(v.remarks ? { remarks: v.remarks } : {}),
      allocatedByUid: actor.uid,
      allocatedByName: actor.name,
      allocatedByRole: actor.role,
      createdAtMs: now,
      updatedAtMs: now,
    };

    tx.set(ref, record);
    return { ...record, id: ref.id };
  });

  if (created.roomSource === "HOSTEL_ROOM" && notifyWardenUids.length > 0) {
    const kindLabel = created.allocationType === "TRANSIT" ? "Transit Room (Parent Visit)" : "Temporary Student Stay";
    await notifyLocationUsers(
      db,
      locationId,
      notifyWardenUids,
      "HOSTEL_TEMP_ALLOCATION",
      `${kindLabel}: ${created.blockName} Room ${created.roomNo}`,
      `${created.occupantName} allocated ${created.bedNo ? `Bed ${created.bedNo} in ` : ""}Room ${created.roomNo} (${created.checkInDate} ${created.checkInTime} – ${created.checkOutDate} ${created.checkOutTime}).`,
      "/warden/transit",
    );
  }

  return created;
}

export async function updateTempAllocation(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelTempAllocation> {
  if (actor.role !== "DEPUTY_CHIEF_WARDEN") throw DCW_ONLY();
  const clean = cleanTempAllocationStatusPatch(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  const ref = hostelCol(db, locationId, "hostelTempAllocations").doc(id);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw NOT_FOUND("Room allocation");
    const cur = withId<HostelTempAllocation>(snap);

    const nextStatus = v.status ?? cur.status;
    const nextCheckOutDate = v.checkOutDate ?? cur.checkOutDate;
    const nextCheckOutTime = v.checkOutTime ?? cur.checkOutTime;
    if (`${nextCheckOutDate} ${nextCheckOutTime}` <= `${cur.checkInDate} ${cur.checkInTime}`) {
      throw new HostelRefused("BAD_INPUT", "Check-out date and time must be after check-in date and time.", 400);
    }

    if (nextStatus === "ACTIVE" && (nextCheckOutDate !== cur.checkOutDate || nextCheckOutTime !== cur.checkOutTime)) {
      const activeSnap = await tx.get(
        hostelCol(db, locationId, "hostelTempAllocations").where("status", "==", "ACTIVE"),
      );
      for (const doc of activeSnap.docs) {
        if (doc.id === id) continue;
        const other = withId<HostelTempAllocation>(doc);
        const sameRoom = cur.roomSource === "HOSTEL_ROOM"
          ? other.roomSource === "HOSTEL_ROOM" &&
            other.roomId === cur.roomId &&
            (!other.bedNo || !cur.bedNo || other.bedNo === cur.bedNo)
          : other.roomSource === "GUEST_ROOM" && other.roomNo.toLowerCase() === cur.roomNo.toLowerCase();
        if (
          sameRoom &&
          tempAllocationIntervalsOverlap(
            other.checkInDate,
            other.checkInTime,
            other.checkOutDate,
            other.checkOutTime,
            cur.checkInDate,
            cur.checkInTime,
            nextCheckOutDate,
            nextCheckOutTime,
          )
        ) {
          throw new HostelRefused(
            "ROOM_CONFLICT",
            `Extension overlaps with allocation for ${other.occupantName}.`,
            409,
          );
        }
      }
    }

    const nextFeeStatus = v.feeStatus ?? cur.feeStatus;
    const patch: Record<string, unknown> = {
      status: nextStatus,
      checkOutDate: nextCheckOutDate,
      checkOutTime: nextCheckOutTime,
      feeStatus: nextFeeStatus,
      updatedAtMs: now,
      ...(v.feeAmount !== undefined ? { feeAmount: v.feeAmount } : {}),
      ...(v.paymentMode !== undefined ? { paymentMode: v.paymentMode } : {}),
      ...(v.feeReceiptNo !== undefined ? { feeReceiptNo: v.feeReceiptNo } : {}),
      ...(v.remarks !== undefined ? { remarks: v.remarks } : {}),
      ...(nextStatus === "COMPLETED" ? { actualCheckOutMs: cur.actualCheckOutMs ?? now } : {}),
      ...(nextFeeStatus === "PAID" ? { feePaidAtMs: cur.feePaidAtMs ?? now } : { feePaidAtMs: null }),
    };
    tx.update(ref, patch);
    return { ...cur, ...patch } as HostelTempAllocation;
  });
}

export async function deleteTempAllocation(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
): Promise<void> {
  if (actor.role !== "DEPUTY_CHIEF_WARDEN") throw DCW_ONLY();
  const ref = hostelCol(db, locationId, "hostelTempAllocations").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Room allocation");
  await ref.delete();
}
