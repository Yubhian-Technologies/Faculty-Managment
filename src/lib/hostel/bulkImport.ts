import type { Firestore } from "firebase-admin/firestore";
import type { HostelBlock, HostelRoom } from "@/types/hostel";
import {
  HostelRefused, bedProblem, canWorkOnBlock, checkAllotable, cleanRoomInput, roomDocId,
} from "./rules";
import { addRooms, allotStudent, listAllotments, listBlocks, listRooms, type HostelActor } from "./server";

export interface RawRoomImportRow {
  rowNumber: number;
  block?: string;
  floor: string;
  roomNo: string;
  ac?: string;
  beds: string;
}

export interface RoomImportCheckRow {
  rowNumber: number;
  blockInput: string;
  blockId?: string;
  blockName?: string;
  floor?: number;
  roomNo: string;
  ac: boolean;
  beds?: number;
  status: "READY" | "PROBLEM";
  message: string;
}

export interface RawAllotmentImportRow {
  rowNumber: number;
  college?: string;
  regdNo: string;
  block: string;
  roomNo: string;
  bedNo: string;
}

export interface AllotmentImportCheckRow {
  rowNumber: number;
  collegeInput: string;
  collegeId?: string;
  collegeName?: string;
  regdNo: string;
  studentId?: string;
  studentName?: string;
  blockInput: string;
  blockId?: string;
  blockName?: string;
  roomId?: string;
  roomNo: string;
  bedNo?: number;
  status: "READY" | "PROBLEM";
  message: string;
}

const norm = (s: unknown) => String(s ?? "").trim().toLowerCase().replace(/\s+/g, " ");
const normCode = (s: unknown) => String(s ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Parses "Ground" / "G" / "0" -> 0, "1" -> 1, etc. Returns NaN when invalid. */
export function parseFloorInput(raw: unknown): number {
  const text = norm(raw);
  if (!text) return NaN;
  if (text === "g" || text === "ground" || text === "ground floor" || text === "gf") return 0;
  const n = Number(text);
  return Number.isInteger(n) ? n : NaN;
}

/** Parses AC column values: Yes/AC/True/1 -> true; No/Non-AC/False/0/blank -> false; anything else -> null. */
export function parseAcInput(raw: unknown): boolean | null {
  const text = norm(raw);
  if (!text || text === "no" || text === "n" || text === "non-ac" || text === "non ac" || text === "false" || text === "0") return false;
  if (text === "yes" || text === "y" || text === "ac" || text === "true" || text === "1") return true;
  return null;
}

function findBlock(blocks: HostelBlock[], input: string, fallbackBlockId?: string): HostelBlock | null {
  const trimmed = input.trim();
  if (!trimmed) return fallbackBlockId ? (blocks.find((b) => b.id === fallbackBlockId) ?? null) : null;
  const code = normCode(trimmed);
  const byCode = blocks.find((b) => normCode(b.code) === code);
  if (byCode) return byCode;
  const lower = norm(trimmed);
  return blocks.find((b) => norm(b.name) === lower) ?? null;
}

export async function checkRoomImport(
  db: Firestore,
  locationId: string,
  rawRows: RawRoomImportRow[],
  fallbackBlockId?: string,
): Promise<RoomImportCheckRow[]> {
  if (rawRows.length > 500) throw new HostelRefused("BAD_INPUT", "Import at most 500 rooms at a time.", 400);
  const [blocks, rooms] = await Promise.all([listBlocks(db, locationId), listRooms(db, locationId)]);
  const existingKeys = new Set(rooms.map((r) => roomDocId(r.blockId, r.roomNo)));
  const seenKeys = new Set<string>();

  return rawRows.map((row): RoomImportCheckRow => {
    const blockInput = String(row.block ?? "").trim();
    const block = findBlock(blocks, blockInput, fallbackBlockId);
    if (!block) {
      return {
        rowNumber: row.rowNumber, blockInput, roomNo: String(row.roomNo ?? "").trim(), ac: false,
        status: "PROBLEM", message: blockInput ? `Block "${blockInput}" not found.` : "Specify a block code or select a block.",
      };
    }

    const floor = parseFloorInput(row.floor);
    const acParsed = parseAcInput(row.ac);
    if (acParsed === null) {
      return {
        rowNumber: row.rowNumber, blockInput: block.code, blockId: block.id, blockName: block.name,
        roomNo: String(row.roomNo ?? "").trim(), ac: false,
        status: "PROBLEM", message: `Invalid AC value "${String(row.ac ?? "").trim()}" (use Yes or No).`,
      };
    }

    const cleaned = cleanRoomInput({ floor, roomNo: row.roomNo, beds: row.beds, ac: acParsed }, block.floors);
    if (!cleaned.ok) {
      return {
        rowNumber: row.rowNumber, blockInput: block.code, blockId: block.id, blockName: block.name,
        floor: Number.isInteger(floor) ? floor : undefined, roomNo: String(row.roomNo ?? "").trim(), ac: acParsed,
        status: "PROBLEM", message: cleaned.error,
      };
    }

    const key = roomDocId(block.id, cleaned.value.roomNo);
    if (seenKeys.has(key)) {
      return {
        rowNumber: row.rowNumber, blockInput: block.code, blockId: block.id, blockName: block.name,
        ...cleaned.value, status: "PROBLEM", message: `Duplicate room ${cleaned.value.roomNo} in ${block.name} in this file.`,
      };
    }
    seenKeys.add(key);

    if (existingKeys.has(key)) {
      return {
        rowNumber: row.rowNumber, blockInput: block.code, blockId: block.id, blockName: block.name,
        ...cleaned.value, status: "PROBLEM", message: `Room ${cleaned.value.roomNo} already exists in ${block.name}.`,
      };
    }

    return {
      rowNumber: row.rowNumber, blockInput: block.code, blockId: block.id, blockName: block.name,
      ...cleaned.value, status: "READY", message: "Ready to add",
    };
  });
}

export async function applyRoomImport(
  db: Firestore,
  locationId: string,
  rawRows: RawRoomImportRow[],
  fallbackBlockId: string | undefined,
  now: number,
): Promise<{ added: number; results: RoomImportCheckRow[] }> {
  const checked = await checkRoomImport(db, locationId, rawRows, fallbackBlockId);
  const ready = checked.filter((r) => r.status === "READY" && r.blockId && r.floor !== undefined && r.beds !== undefined);
  const byBlock = new Map<string, RoomImportCheckRow[]>();
  for (const r of ready) {
    byBlock.set(r.blockId!, [...(byBlock.get(r.blockId!) ?? []), r]);
  }

  let added = 0;
  for (const [blockId, group] of byBlock) {
    // addRooms caps each transaction at 100 rooms.
    for (let i = 0; i < group.length; i += 100) {
      const slice = group.slice(i, i + 100);
      added += await addRooms(
        db,
        locationId,
        blockId,
        slice.map((r) => ({ floor: r.floor, roomNo: r.roomNo, ac: r.ac, beds: r.beds })),
        now,
      );
    }
  }
  return { added, results: checked };
}

interface LocationCollege { id: string; name: string; code: string }
interface StudentLookup {
  id: string;
  name?: string;
  rollNumber?: string;
  gender?: string;
  hosteller?: unknown;
  status?: string;
}

async function listLocationColleges(db: Firestore, locationId: string): Promise<LocationCollege[]> {
  const snap = await db.collection("colleges").where("locationId", "==", locationId).get();
  return snap.docs.map((d) => {
    const data = d.data() as { name?: string; code?: string };
    return { id: d.id, name: data.name ?? d.id, code: data.code ?? "" };
  });
}

function findCollege(colleges: LocationCollege[], input: string, fallbackCollegeId?: string): LocationCollege | null {
  const trimmed = input.trim();
  if (!trimmed) {
    if (fallbackCollegeId) return colleges.find((c) => c.id === fallbackCollegeId) ?? null;
    return colleges.length === 1 ? colleges[0] : null;
  }
  const byId = colleges.find((c) => c.id === trimmed);
  if (byId) return byId;
  const lower = norm(trimmed);
  const byCode = colleges.find((c) => c.code && norm(c.code) === lower);
  if (byCode) return byCode;
  return colleges.find((c) => norm(c.name) === lower) ?? null;
}

export async function checkAllotmentImport(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  rawRows: RawAllotmentImportRow[],
  fallbackCollegeId?: string,
): Promise<AllotmentImportCheckRow[]> {
  if (rawRows.length > 500) throw new HostelRefused("BAD_INPUT", "Import at most 500 allotments at a time.", 400);

  const [colleges, blocks, rooms, allots] = await Promise.all([
    listLocationColleges(db, locationId),
    listBlocks(db, locationId),
    listRooms(db, locationId),
    listAllotments(db, locationId),
  ]);

  // Index students per referenced college once so check/apply never N+1 queries Firestore.
  const neededCollegeIds = new Set<string>();
  for (const row of rawRows) {
    const c = findCollege(colleges, String(row.college ?? ""), fallbackCollegeId);
    if (c) neededCollegeIds.add(c.id);
  }

  const studentsByCollege = new Map<string, Map<string, StudentLookup[]>>();
  await Promise.all(
    [...neededCollegeIds].map(async (cid) => {
      const snap = await db.collection("colleges").doc(cid).collection("students").get();
      const byRoll = new Map<string, StudentLookup[]>();
      for (const d of snap.docs) {
        const s = { id: d.id, ...(d.data() as Omit<StudentLookup, "id">) };
        const key = String(s.rollNumber ?? "").trim().toUpperCase();
        if (!key) continue;
        byRoll.set(key, [...(byRoll.get(key) ?? []), s]);
      }
      studentsByCollege.set(cid, byRoll);
    }),
  );

  const roomsByBlock = new Map<string, Map<string, HostelRoom>>();
  for (const r of rooms) {
    if (!roomsByBlock.has(r.blockId)) roomsByBlock.set(r.blockId, new Map());
    roomsByBlock.get(r.blockId)!.set(r.roomNo.toUpperCase(), r);
  }

  const activeByStudentKey = new Set(allots.map((a) => `${a.collegeId}__${a.studentId}`));
  const takenBeds = new Set(allots.map((a) => `${a.roomId}__${a.bedNo}`));
  const seenStudents = new Set<string>();
  const seenBeds = new Set<string>();

  return rawRows.map((row): AllotmentImportCheckRow => {
    const collegeInput = String(row.college ?? "").trim();
    const regdNo = String(row.regdNo ?? "").trim();
    const blockInput = String(row.block ?? "").trim();
    const roomNo = String(row.roomNo ?? "").trim().toUpperCase();
    const base = { rowNumber: row.rowNumber, collegeInput, regdNo, blockInput, roomNo };

    const college = findCollege(colleges, collegeInput, fallbackCollegeId);
    if (!college) {
      return { ...base, status: "PROBLEM", message: collegeInput ? `College "${collegeInput}" not found.` : "Specify a college or select one." };
    }
    if (!regdNo) return { ...base, collegeId: college.id, collegeName: college.name, status: "PROBLEM", message: "Register number is required." };

    const matches = studentsByCollege.get(college.id)?.get(regdNo.toUpperCase()) ?? [];
    if (matches.length === 0) {
      return { ...base, collegeId: college.id, collegeName: college.name, status: "PROBLEM", message: `Regd. No "${regdNo}" not found in ${college.name}.` };
    }
    if (matches.length > 1) {
      return { ...base, collegeId: college.id, collegeName: college.name, status: "PROBLEM", message: `Regd. No "${regdNo}" matches multiple students.` };
    }
    const student = matches[0];
    const studentKey = `${college.id}__${student.id}`;
    const withStudent = { ...base, collegeId: college.id, collegeName: college.name, studentId: student.id, studentName: student.name ?? regdNo };

    if (seenStudents.has(studentKey)) {
      return { ...withStudent, status: "PROBLEM", message: "Student appears more than once in this file." };
    }
    seenStudents.add(studentKey);
    if (activeByStudentKey.has(studentKey)) {
      return { ...withStudent, status: "PROBLEM", message: "Student already has a hostel bed." };
    }

    const block = findBlock(blocks, blockInput);
    if (!block) return { ...withStudent, status: "PROBLEM", message: `Block "${blockInput}" not found.` };
    if (!canWorkOnBlock(actor, block)) {
      return { ...withStudent, blockId: block.id, blockName: block.name, status: "PROBLEM", message: `You are not assigned to ${block.name}.` };
    }
    const allotCheck = checkAllotable(student, block);
    if (!allotCheck.ok) {
      return { ...withStudent, blockId: block.id, blockName: block.name, status: "PROBLEM", message: allotCheck.error };
    }

    const room = roomsByBlock.get(block.id)?.get(roomNo);
    if (!room) {
      return { ...withStudent, blockId: block.id, blockName: block.name, status: "PROBLEM", message: `Room ${roomNo} not found in ${block.name}.` };
    }

    const bedNo = Number(row.bedNo);
    const bedErr = bedProblem(room, bedNo);
    if (bedErr) {
      return { ...withStudent, blockId: block.id, blockName: block.name, roomId: room.id, status: "PROBLEM", message: bedErr };
    }

    const bedKey = `${room.id}__${bedNo}`;
    if (seenBeds.has(bedKey)) {
      return { ...withStudent, blockId: block.id, blockName: block.name, roomId: room.id, bedNo, status: "PROBLEM", message: "Bed is assigned twice in this file." };
    }
    seenBeds.add(bedKey);
    if (takenBeds.has(bedKey)) {
      return { ...withStudent, blockId: block.id, blockName: block.name, roomId: room.id, bedNo, status: "PROBLEM", message: "Bed is already occupied." };
    }

    return {
      ...withStudent,
      blockId: block.id,
      blockName: block.name,
      roomId: room.id,
      bedNo,
      status: "READY",
      message: `Ready (${block.name} · ${room.roomNo} · Bed ${bedNo})`,
    };
  });
}

export async function applyAllotmentImport(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  rawRows: RawAllotmentImportRow[],
  fallbackCollegeId: string | undefined,
  now: number,
): Promise<{ allotted: number; failed: number; results: AllotmentImportCheckRow[] }> {
  const checked = await checkAllotmentImport(db, locationId, actor, rawRows, fallbackCollegeId);
  let allotted = 0;
  let failed = 0;

  const results: AllotmentImportCheckRow[] = [];
  for (const row of checked) {
    if (row.status !== "READY" || !row.collegeId || !row.studentId || !row.roomId || !row.bedNo) {
      results.push(row);
      continue;
    }
    try {
      await allotStudent(db, locationId, actor, { collegeId: row.collegeId, studentId: row.studentId, roomId: row.roomId, bedNo: row.bedNo }, now);
      allotted++;
      results.push({ ...row, message: "Allotted" });
    } catch (err) {
      failed++;
      results.push({
        ...row,
        status: "PROBLEM",
        message: err instanceof Error ? err.message : "Could not allot bed.",
      });
    }
  }
  return { allotted, failed, results };
}
