import type {
  HostelAssetRequestType,
  HostelBlock,
  HostelCaretakerAssignmentScope,
  HostelGender,
  HostelIncidentStatus,
  HostelIssueStatus,
  HostelSupportRole,
  HostelTempAllocationStatus,
  HostelTempAllocationType,
  HostelTempFeeStatus,
  HostelTempRoomSource,
} from "@/types/hostel";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";

/** A refusal the person can act on: carries its HTTP status (409 unless said otherwise). */
export class HostelRefused extends Error {
  constructor(public code: string, message: string, public status = 409) {
    super(message);
  }
}

export const MAX_FLOORS = 20;
export const MAX_BEDS_PER_ROOM = 12;
/** Hostel attendance is kept on hold and hidden across all dashboards until enabled. */
export const HOSTEL_ATTENDANCE_ENABLED = false;

/** The hostel a student belongs in: Male -> BOYS, Female -> GIRLS, anything else (or blank) -> none. */
export function blockGenderOf(gender: unknown): HostelGender | null {
  const g = String(gender ?? "").trim().toLowerCase();
  if (g === "male") return "BOYS";
  if (g === "female") return "GIRLS";
  return null;
}

/** Who may be given a bed in `block`: a hosteller of the block's gender who has not left the college (and whose college is allowed on the block if restricted). */
export function checkAllotable(
  student: { hosteller?: unknown; gender?: unknown; status?: unknown },
  block: Pick<HostelBlock, "gender" | "active" | "name" | "collegeIds">,
  collegeId?: string,
): { ok: true } | { ok: false; error: string } {
  if (!block.active) return { ok: false, error: `Block ${block.name} is not active.` };
  if (collegeId && Array.isArray(block.collegeIds) && block.collegeIds.length > 0 && !block.collegeIds.includes(collegeId)) {
    return { ok: false, error: `Block ${block.name} is not assigned to this student's college.` };
  }
  if (!(student.hosteller === true || String(student.hosteller).toLowerCase() === "yes")) return { ok: false, error: "Only hostel students can be given a bed. Mark the student as a hosteller first." };
  const g = blockGenderOf(student.gender);
  if (!g) return { ok: false, error: "The student has no gender on record. Ask the College Office to add it." };
  if (g !== block.gender) return { ok: false, error: `Block ${block.name} is for ${block.gender === "BOYS" ? "boys" : "girls"} only.` };
  const status = String(student.status ?? "").trim().toUpperCase();
  if (status === "DISCONTINUED" || status === "GRADUATED") return { ok: false, error: "A student who has left the college cannot be given a bed." };
  return { ok: true };
}

export type Actor = { role: string; uid: string };

/** Administration, the Deputy Chief Warden and Super Admin work on every block; a Warden only on the blocks given to them. */
export function canWorkOnBlock(actor: Actor, block: Pick<HostelBlock, "wardenUids">): boolean {
  if (actor.role === "ADMINISTRATION" || actor.role === "DEPUTY_CHIEF_WARDEN" || actor.role === "SUPER_ADMIN") return true;
  return actor.role === "WARDEN" && block.wardenUids.includes(actor.uid);
}

/** Only Administration builds the hostel (blocks, rooms). */
export const canBuildHostel = (role: string) => role === "ADMINISTRATION" || role === "SUPER_ADMIN";

export function cleanCollegeIdsInput(raw: unknown): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((v) => String(v ?? "").trim()).filter(Boolean))];
}

export function cleanBlockInput(body: Record<string, unknown>): {
  ok: true;
  value: { name: string; code: string; gender: HostelGender; floors: number; area?: string; collegeIds?: string[] };
} | { ok: false; error: string } {
  const name = String(body.name ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!name) return { ok: false, error: "Enter the block name." };
  const code = String(body.code ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (!code) return { ok: false, error: "Enter a short block code, for example A." };
  const gender = body.gender === "BOYS" || body.gender === "GIRLS" ? body.gender : null;
  if (!gender) return { ok: false, error: "Select whether the block is for boys or girls." };
  const floors = Number(body.floors);
  if (!Number.isInteger(floors) || floors < 1 || floors > MAX_FLOORS) return { ok: false, error: `Enter the number of floors (1 to ${MAX_FLOORS}), counting the ground floor.` };
  const area = String(body.area ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  const collegeIds = cleanCollegeIdsInput(body.collegeIds);
  return {
    ok: true,
    value: {
      name,
      code,
      gender,
      floors,
      ...(area ? { area } : {}),
      ...(collegeIds !== undefined ? { collegeIds } : {}),
    },
  };
}

export function cleanRoomInput(body: Record<string, unknown>, floors: number): { ok: true; value: { floor: number; roomNo: string; ac: boolean; beds: number } } | { ok: false; error: string } {
  const floor = Number(body.floor);
  if (!Number.isInteger(floor) || floor < 0 || floor >= floors) return { ok: false, error: `Select a floor from ground to floor ${floors - 1}.` };
  const roomNo = String(body.roomNo ?? "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 10);
  if (!roomNo) return { ok: false, error: "Enter the room number." };
  const beds = Number(body.beds);
  if (!Number.isInteger(beds) || beds < 1 || beds > MAX_BEDS_PER_ROOM) return { ok: false, error: `Enter the number of beds (1 to ${MAX_BEDS_PER_ROOM}).` };
  return { ok: true, value: { floor, roomNo, ac: body.ac === true, beds } };
}

/** Room numbers for a whole floor: ground floor G01, G02 ...; floor 1 101, 102 ...; floor 12 1201 ... */
export function roomNumbersForFloor(floor: number, count: number, start = 1): string[] {
  const prefix = floor === 0 ? "G" : String(floor);
  return Array.from({ length: count }, (_, i) => `${prefix}${String(start + i).padStart(2, "0")}`);
}

export const roomDocId = (blockId: string, roomNo: string) => `${blockId}__${roomNo}`;
export const allotmentId = (collegeId: string, studentId: string) => `${collegeId}__${studentId}`;
export const bedLockId = (roomId: string, bedNo: number) => `${roomId}__${bedNo}`;

export function bedProblem(room: { beds: number; active: boolean }, bedNo: unknown): string | null {
  const n = Number(bedNo);
  if (!room.active) return "This room is not active.";
  if (!Number.isInteger(n) || n < 1 || n > room.beds) return `Select a bed from 1 to ${room.beds}.`;
  return null;
}

/** The smallest bed count a room may be reduced to: the highest bed number somebody sleeps in. */
export function minBedsAllowed(occupiedBeds: number[]): number {
  return occupiedBeds.length ? Math.max(...occupiedBeds) : 1;
}

export function cleanCaretakerInput(body: Record<string, unknown>): {
  ok: true;
  value: {
    name: string;
    role: HostelSupportRole;
    mobile: string;
    aadharNumber: string;
    photoUrl: string;
    fatherName: string;
    dateOfJoining: string;
    address: string;
    spouseGuardianName: string;
    spouseGuardianPhone: string;
    blockId: string;
  };
} | { ok: false; error: string } {
  const name = String(body.name ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (!name) return { ok: false, error: "Enter the caretaker or ayah's full name." };
  const role = body.role === "CARETAKER" || body.role === "AYAH" ? body.role : null;
  if (!role) return { ok: false, error: "Select Caretaker or Ayah." };
  const mobile = String(body.mobile ?? "").replace(/\D/g, "");
  if (!/^[6-9]\d{9}$/.test(mobile)) return { ok: false, error: "Enter a valid 10-digit mobile number." };
  const aadharNumber = String(body.aadharNumber ?? "").replace(/\D/g, "");
  if (!/^\d{12}$/.test(aadharNumber)) return { ok: false, error: "Enter a valid 12-digit Aadhar number." };
  const photoUrl = String(body.photoUrl ?? "").trim();
  if (photoUrl && !photoUrl.startsWith("https://firebasestorage.googleapis.com/")) {
    return { ok: false, error: "Upload a valid photo." };
  }
  const fatherName = String(body.fatherName ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  const dateOfJoining = String(body.dateOfJoining ?? "").trim();
  if (dateOfJoining && !DATE_KEY_RE.test(dateOfJoining)) {
    return { ok: false, error: "Enter a valid Date of Joining (YYYY-MM-DD)." };
  }
  const address = String(body.address ?? "").trim().slice(0, 300);
  const spouseGuardianName = String(body.spouseGuardianName ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  const spouseGuardianPhone = String(body.spouseGuardianPhone ?? "").replace(/\D/g, "");
  if (spouseGuardianPhone && !/^[6-9]\d{9}$/.test(spouseGuardianPhone)) {
    return { ok: false, error: "Spouse/guardian mobile must be a valid 10-digit number." };
  }
  const blockId = String(body.blockId ?? "").trim();
  if (!blockId) return { ok: false, error: "Select the assigned hostel block." };
  return {
    ok: true,
    value: {
      name, role, mobile, aadharNumber, photoUrl,
      fatherName, dateOfJoining, address, spouseGuardianName, spouseGuardianPhone,
      blockId,
    },
  };
}

export function cleanCaretakerAssignment(
  body: Record<string, unknown>,
  blockFloors: number,
  validRoomIds: ReadonlySet<string>,
): { ok: true; value: { scope: HostelCaretakerAssignmentScope; floors: number[]; roomIds: string[] } } | { ok: false; error: string } {
  const scope = body.scope === "BLOCK" || body.scope === "FLOORS" || body.scope === "ROOMS" ? body.scope : "BLOCK";
  if (scope === "BLOCK") return { ok: true, value: { scope: "BLOCK", floors: [], roomIds: [] } };
  if (scope === "FLOORS") {
    const raw = Array.isArray(body.floors) ? body.floors : [];
    const floors = [...new Set(raw.map(Number))].filter((n) => Number.isInteger(n) && n >= 0 && n < blockFloors).sort((a, b) => a - b);
    if (floors.length === 0) return { ok: false, error: "Select at least one floor." };
    return { ok: true, value: { scope: "FLOORS", floors, roomIds: [] } };
  }
  const raw = Array.isArray(body.roomIds) ? body.roomIds : [];
  const roomIds = [...new Set(raw.map(String).map((s) => s.trim()))].filter((id) => validRoomIds.has(id));
  if (roomIds.length === 0) return { ok: false, error: "Select at least one room." };
  return { ok: true, value: { scope: "ROOMS", floors: [], roomIds } };
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function cleanCaretakerLeaveInput(body: Record<string, unknown>): {
  ok: true;
  value: { caretakerId: string; replacementId: string; fromDate: string; toDate: string; reason: string };
} | { ok: false; error: string } {
  const caretakerId = String(body.caretakerId ?? "").trim();
  const replacementId = String(body.replacementId ?? "").trim();
  const fromDate = String(body.fromDate ?? "").trim();
  const toDate = String(body.toDate ?? "").trim();
  const reason = String(body.reason ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (!caretakerId) return { ok: false, error: "Select the caretaker or ayah going on leave." };
  if (!replacementId) return { ok: false, error: "Select a replacement caretaker or ayah." };
  if (caretakerId === replacementId) return { ok: false, error: "Replacement must be a different caretaker or ayah." };
  if (!DATE_KEY_RE.test(fromDate) || !DATE_KEY_RE.test(toDate)) return { ok: false, error: "Enter valid leave dates (YYYY-MM-DD)." };
  if (toDate < fromDate) return { ok: false, error: "End date cannot be before start date." };
  if (!reason) return { ok: false, error: "Enter the reason for leave and replacement." };
  return { ok: true, value: { caretakerId, replacementId, fromDate, toDate, reason } };
}

export const hostelAttendanceDocId = (date: string, collegeId: string, studentId: string) => `${date}__${collegeId}__${studentId}`;

export const MAX_ASSET_COUNT = 5000;

export function cleanAssetInput(body: Record<string, unknown>): {
  ok: true;
  value: { blockId: string; roomId: string; name: string; totalCount: number; damagedCount: number; notes: string };
} | { ok: false; error: string } {
  const blockId = String(body.blockId ?? "").trim();
  if (!blockId) return { ok: false, error: "Select a hostel block." };
  const roomId = String(body.roomId ?? "").trim();
  const name = String(body.name ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (!name) return { ok: false, error: "Enter the asset name (e.g. Mat, Fan, Cot)." };
  const totalCount = Number(body.totalCount);
  if (!Number.isInteger(totalCount) || totalCount < 1 || totalCount > MAX_ASSET_COUNT) {
    return { ok: false, error: `Enter a valid total quantity (1 to ${MAX_ASSET_COUNT}).` };
  }
  const damagedCount = body.damagedCount === undefined || body.damagedCount === "" ? 0 : Number(body.damagedCount);
  if (!Number.isInteger(damagedCount) || damagedCount < 0 || damagedCount > totalCount) {
    return { ok: false, error: `Damaged count must be between 0 and ${totalCount}.` };
  }
  const notes = String(body.notes ?? "").trim().replace(/\s+/g, " ").slice(0, 250);
  return { ok: true, value: { blockId, roomId, name, totalCount, damagedCount, notes } };
}

export function cleanAssetBatchInput(body: Record<string, unknown>): {
  ok: true;
  value: { blockId: string; items: { roomId: string; name: string; totalCount: number; damagedCount: number; notes: string }[] };
} | { ok: false; error: string } {
  const blockId = String(body.blockId ?? "").trim();
  if (!blockId) return { ok: false, error: "Select a hostel block." };
  const rawItems = Array.isArray(body.items) ? body.items : null;
  if (!rawItems || rawItems.length === 0) return { ok: false, error: "Add at least one asset item." };
  if (rawItems.length > 25) return { ok: false, error: "Add at most 25 asset items at once." };

  const seen = new Set<string>();
  const items: { roomId: string; name: string; totalCount: number; damagedCount: number; notes: string }[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const row = (rawItems[i] ?? {}) as Record<string, unknown>;
    const cleaned = cleanAssetInput({ ...row, blockId });
    if (!cleaned.ok) return { ok: false, error: `Item ${i + 1}: ${cleaned.error}` };
    const key = `${cleaned.value.name.toLowerCase()}__${cleaned.value.roomId}`;
    if (seen.has(key)) return { ok: false, error: `Duplicate item "${cleaned.value.name}" in your list.` };
    seen.add(key);
    items.push({
      roomId: cleaned.value.roomId,
      name: cleaned.value.name,
      totalCount: cleaned.value.totalCount,
      damagedCount: cleaned.value.damagedCount,
      notes: cleaned.value.notes,
    });
  }
  return { ok: true, value: { blockId, items } };
}

export function cleanAssetRequestInput(body: Record<string, unknown>): {
  ok: true;
  value: { blockId: string; assetId: string; assetName: string; requestType: HostelAssetRequestType; quantity: number; reason: string };
} | { ok: false; error: string } {
  const blockId = String(body.blockId ?? "").trim();
  if (!blockId) return { ok: false, error: "Select a hostel block." };
  const requestType = body.requestType === "DAMAGED_REPLACEMENT" || body.requestType === "NEW_REQUIREMENT" || body.requestType === "REPAIR"
    ? body.requestType
    : null;
  if (!requestType) return { ok: false, error: "Select the request type." };
  const assetId = String(body.assetId ?? "").trim();
  const assetName = String(body.assetName ?? "").trim().replace(/\s+/g, " ").slice(0, 60);
  if (requestType !== "NEW_REQUIREMENT" && !assetId) {
    return { ok: false, error: "Select an existing block asset for replacement or repair." };
  }
  if (!assetId && !assetName) return { ok: false, error: "Select an asset or enter the asset name." };
  const quantity = Number(body.quantity);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > MAX_ASSET_COUNT) {
    return { ok: false, error: `Enter a valid quantity (1 to ${MAX_ASSET_COUNT}).` };
  }
  const reason = String(body.reason ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  if (!reason) return { ok: false, error: "Enter the damage details or reason for this request." };
  return { ok: true, value: { blockId, assetId, assetName, requestType, quantity, reason } };
}

export function cleanAssetRequestBatchInput(body: Record<string, unknown>): {
  ok: true;
  value: {
    blockId: string;
    items: { assetId: string; assetName: string; requestType: HostelAssetRequestType; quantity: number; reason: string }[];
  };
} | { ok: false; error: string } {
  const blockId = String(body.blockId ?? "").trim();
  if (!blockId) return { ok: false, error: "Select a hostel block." };
  const rawItems = Array.isArray(body.items) ? body.items : null;
  if (!rawItems || rawItems.length === 0) return { ok: false, error: "Add at least one request item." };
  if (rawItems.length > 25) return { ok: false, error: "Submit at most 25 request items at once." };

  const items: { assetId: string; assetName: string; requestType: HostelAssetRequestType; quantity: number; reason: string }[] = [];
  for (let i = 0; i < rawItems.length; i++) {
    const row = (rawItems[i] ?? {}) as Record<string, unknown>;
    const cleaned = cleanAssetRequestInput({ ...row, blockId });
    if (!cleaned.ok) return { ok: false, error: `Item ${i + 1}: ${cleaned.error}` };
    items.push({
      assetId: cleaned.value.assetId,
      assetName: cleaned.value.assetName,
      requestType: cleaned.value.requestType,
      quantity: cleaned.value.quantity,
      reason: cleaned.value.reason,
    });
  }
  return { ok: true, value: { blockId, items } };
}

export function cleanIncidentInput(body: Record<string, unknown>, defaultDate: string): {
  ok: true;
  value: {
    date: string;
    time: string;
    collegeId: string;
    studentId: string;
    studentIds: string[];
    otherPersons: string;
    category: string;
    whatHappened: string;
    actionTaken: string;
    status: HostelIncidentStatus;
  };
} | { ok: false; error: string } {
  const date = String(body.date ?? "").trim() || defaultDate;
  if (!DATE_KEY_RE.test(date)) return { ok: false, error: "Enter a valid incident date (YYYY-MM-DD)." };
  const time = String(body.time ?? "").trim().slice(0, 20);
  const collegeId = String(body.collegeId ?? "").trim();
  const rawList = Array.isArray(body.studentIds) ? body.studentIds : [];
  const rawSingle = String(body.studentId ?? "").trim();
  const studentIds = Array.from(
    new Set(
      [...rawList.map((v) => String(v ?? "").trim()), ...(rawSingle ? [rawSingle] : [])].filter(Boolean),
    ),
  ).slice(0, 50);
  if (!collegeId || studentIds.length === 0) return { ok: false, error: "Select at least one student involved in the incident." };
  const otherPersons = String(body.otherPersons ?? "").trim().replace(/\s+/g, " ").slice(0, 300);
  const category = String(body.category ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  const whatHappened = String(body.whatHappened ?? "").trim().replace(/\s+/g, " ").slice(0, 1000);
  if (!whatHappened) return { ok: false, error: "Describe what happened." };
  const status: HostelIncidentStatus = body.status === "RESOLVED" ? "RESOLVED" : "OPEN";
  const actionTaken = String(body.actionTaken ?? "").trim().replace(/\s+/g, " ").slice(0, 1000);
  if (status === "RESOLVED" && !actionTaken) {
    return { ok: false, error: "Enter the action taken before marking the incident as resolved." };
  }
  return {
    ok: true,
    value: { date, time, collegeId, studentId: studentIds[0], studentIds, otherPersons, category, whatHappened, actionTaken, status },
  };
}

export function cleanIncidentResponseInput(body: Record<string, unknown>): {
  ok: true;
  value: { actionTaken: string; status: HostelIncidentStatus };
} | { ok: false; error: string } {
  const status: HostelIncidentStatus = body.status === "RESOLVED" ? "RESOLVED" : "OPEN";
  const actionTaken = String(body.actionTaken ?? "").trim().replace(/\s+/g, " ").slice(0, 1000);
  if (!actionTaken) {
    return {
      ok: false,
      error: status === "RESOLVED"
        ? "Enter the action taken / resolution remarks."
        : "Enter follow-up remarks or action taken.",
    };
  }
  return { ok: true, value: { actionTaken, status } };
}

export function cleanAcademicYearInput(body: Record<string, unknown>): {
  ok: true;
  value: { academicYear: string; collegeId: string; studyYear: number; blockIds: string[]; openDate: string; closingDate: string; note: string };
} | { ok: false; error: string } {
  const academicYear = String(body.academicYear ?? "").trim().replace(/\s+/g, "").slice(0, 16);
  if (!/^\d{4}[-/]\d{2,4}$/.test(academicYear)) {
    return { ok: false, error: "Enter a valid academic year (e.g. 2026-27)." };
  }
  const collegeId = String(body.collegeId ?? "").trim();
  if (!collegeId) return { ok: false, error: "Select a college." };
  const studyYear = body.studyYear === undefined || body.studyYear === "" ? 0 : Number(body.studyYear);
  if (!Number.isInteger(studyYear) || studyYear < 0 || studyYear > 4) {
    return { ok: false, error: "Select a valid student year (All Years or 1st to 4th Year)." };
  }
  const rawBlocks = Array.isArray(body.blockIds) ? body.blockIds : body.blockId ? [body.blockId] : [];
  const blockIds = Array.from(new Set(rawBlocks.map((v) => String(v ?? "").trim()).filter(Boolean))).sort();
  const openDate = String(body.openDate ?? "").trim();
  if (!DATE_KEY_RE.test(openDate)) return { ok: false, error: "Select a valid hostel opening date (YYYY-MM-DD)." };
  const closingDate = String(body.closingDate ?? "").trim();
  if (!DATE_KEY_RE.test(closingDate)) return { ok: false, error: "Select a valid hostel closing date (YYYY-MM-DD)." };
  if (closingDate < openDate) return { ok: false, error: "Closing date cannot be before opening date." };
  const note = String(body.note ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
  return { ok: true, value: { academicYear, collegeId, studyYear, blockIds, openDate, closingDate, note } };
}

export function cleanNoticeInput(body: Record<string, unknown>): {
  ok: true;
  value: { title: string; message: string; blockIds: string[]; pinned: boolean };
} | { ok: false; error: string } {
  const title = String(body.title ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (!title) return { ok: false, error: "Enter the notice title." };
  const message = String(body.message ?? "").trim().slice(0, 2000);
  if (!message) return { ok: false, error: "Enter the notice message or update." };
  const rawBlocks = Array.isArray(body.blockIds) ? body.blockIds : [];
  const blockIds = Array.from(new Set(rawBlocks.map((v) => String(v ?? "").trim()).filter(Boolean)));
  const pinned = body.pinned === true;
  return { ok: true, value: { title, message, blockIds, pinned } };
}

export function cleanRuleInput(body: Record<string, unknown>): {
  ok: true;
  value: { title: string; description: string; category: string; blockId: string; order: number; active: boolean };
} | { ok: false; error: string } {
  const title = String(body.title ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (!title) return { ok: false, error: "Enter the rule or guideline title." };
  const description = String(body.description ?? "").trim().slice(0, 2000);
  if (!description) return { ok: false, error: "Enter the rule or guideline details." };
  const category = String(body.category ?? "").trim().replace(/\s+/g, " ").slice(0, 40) || "General";
  const blockId = String(body.blockId ?? "").trim();
  const orderNum = body.order === undefined || body.order === "" ? 1 : Number(body.order);
  const order = Number.isFinite(orderNum) ? Math.max(1, Math.min(999, Math.trunc(orderNum))) : 1;
  const active = body.active !== false;
  return { ok: true, value: { title, description, category, blockId, order, active } };
}

export function normalizeMeetingTimeHHMM(raw: string): string | null {
  const s = raw.trim().toUpperCase();
  const m24 = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (m24) {
    const h = Number(m24[1]);
    const min = Number(m24[2]);
    if (h >= 0 && h <= 23 && min >= 0 && min <= 59) {
      return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
    }
    return null;
  }
  const m12 = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/.exec(s);
  if (m12) {
    let h = Number(m12[1]);
    const min = Number(m12[2]);
    if (h < 1 || h > 12 || min < 0 || min > 59) return null;
    if (m12[3] === "AM") h = h === 12 ? 0 : h;
    else h = h === 12 ? 12 : h + 12;
    return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
  }
  return null;
}

export function isPastMeetingDateTime(date: string, time: string, nowMs: number = Date.now()): boolean {
  const today = istDateKey(new Date(nowMs));
  if (date < today) return true;
  if (date > today) return false;
  const norm = normalizeMeetingTimeHHMM(time);
  if (!norm) return false;
  return norm < istTimeHHMM(new Date(nowMs));
}

export function hasMeetingStarted(date: string, time: string, nowMs: number = Date.now()): boolean {
  const today = istDateKey(new Date(nowMs));
  if (date < today) return true;
  if (date > today) return false;
  const norm = normalizeMeetingTimeHHMM(time);
  if (!norm) return false;
  return norm <= istTimeHHMM(new Date(nowMs));
}

export function cleanRepMeetingInput(body: Record<string, unknown>): {
  ok: true;
  value: { title: string; date: string; time: string; venue: string; agenda: string; blockId: string };
} | { ok: false; error: string } {
  const title = String(body.title ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (!title) return { ok: false, error: "Enter the meeting title." };
  const date = String(body.date ?? "").trim();
  if (!DATE_KEY_RE.test(date)) return { ok: false, error: "Select a valid meeting date (YYYY-MM-DD)." };
  const normTime = normalizeMeetingTimeHHMM(String(body.time ?? ""));
  if (!normTime) return { ok: false, error: "Enter a valid meeting time." };
  const venue = String(body.venue ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (!venue) return { ok: false, error: "Enter the place / venue for the meeting." };
  const agenda = String(body.purpose ?? body.description ?? body.agenda ?? "").trim().slice(0, 1000);
  if (!agenda) return { ok: false, error: "Enter the regarding / purpose of the meeting." };
  const blockId = String(body.blockId ?? "").trim();
  return { ok: true, value: { title, date, time: normTime, venue, agenda, blockId } };
}

export function cleanRepMeetingMinutesInput(body: Record<string, unknown>): {
  ok: true;
  value: { attendedRepIds: string[]; meetingNotes: string; shareWithAdmin: boolean };
} | { ok: false; error: string } {
  const rawAttended = Array.isArray(body.attendedRepIds) ? body.attendedRepIds : [];
  const attendedRepIds = Array.from(new Set(rawAttended.map((v) => String(v ?? "").trim()).filter(Boolean)));
  const meetingNotes = String(body.meetingNotes ?? "").trim().slice(0, 3000);
  const shareWithAdmin = body.shareWithAdmin === true;
  if (shareWithAdmin && !meetingNotes) {
    return { ok: false, error: "Enter the meeting notes before sharing with Administration." };
  }
  return { ok: true, value: { attendedRepIds, meetingNotes, shareWithAdmin } };
}

export function cleanIssueInput(body: Record<string, unknown>): {
  ok: true;
  value: { category: string; title: string; description: string; issueScope: "ROOM" | "BLOCK"; locationDetail: string };
} | { ok: false; error: string } {
  const category = String(body.category ?? "").trim().replace(/\s+/g, " ").slice(0, 40) || "Other";
  const title = String(body.title ?? "").trim().replace(/\s+/g, " ").slice(0, 120);
  if (!title) return { ok: false, error: "Enter a short title for the issue." };
  const description = String(body.description ?? "").trim().slice(0, 1500);
  if (!description) return { ok: false, error: "Describe the issue clearly." };
  const issueScope: "ROOM" | "BLOCK" = body.issueScope === "BLOCK" ? "BLOCK" : "ROOM";
  const locationDetail = String(body.locationDetail ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (issueScope === "BLOCK" && !locationDetail) {
    return { ok: false, error: "Specify the block location (e.g. Floor 1 Corridor, Washroom)." };
  }
  return { ok: true, value: { category, title, description, issueScope, locationDetail } };
}

export function cleanIssueDecisionInput(body: Record<string, unknown>): {
  ok: true;
  value: { status: HostelIssueStatus; resolutionNote: string };
} | { ok: false; error: string } {
  const status: HostelIssueStatus = body.status === "COMPLETED" ? "COMPLETED" : "PENDING";
  const resolutionNote = String(body.resolutionNote ?? "").trim().slice(0, 1000);
  return { ok: true, value: { status, resolutionNote } };
}

export function cleanTempAllocationInput(body: Record<string, unknown>): {
  ok: true;
  value: {
    allocationType: HostelTempAllocationType;
    roomSource: HostelTempRoomSource;
    blockId: string;
    roomId: string;
    roomNo: string;
    bedNo: number | null;
    collegeId: string;
    studentId: string;
    studentName: string;
    studentRegdNo: string;
    occupantName: string;
    relationship: string;
    mobile: string;
    email: string;
    idProofType: string;
    idProofNumber: string;
    guestCount: number;
    address: string;
    purpose: string;
    checkInDate: string;
    checkInTime: string;
    checkOutDate: string;
    checkOutTime: string;
    feeAmount: number;
    feeStatus: HostelTempFeeStatus;
    paymentMode: string;
    feeReceiptNo: string;
    remarks: string;
  };
} | { ok: false; error: string } {
  const allocationType: HostelTempAllocationType = body.allocationType === "TEMPORARY" ? "TEMPORARY" : "TRANSIT";
  const roomSource: HostelTempRoomSource = body.roomSource === "GUEST_ROOM" ? "GUEST_ROOM" : "HOSTEL_ROOM";
  const blockId = roomSource === "HOSTEL_ROOM" ? String(body.blockId ?? "").trim() : "";
  const roomId = roomSource === "HOSTEL_ROOM" ? String(body.roomId ?? "").trim() : "";
  const manualRoomNo = String(body.roomNo ?? "").trim().replace(/\s+/g, " ").slice(0, 60);

  if (roomSource === "HOSTEL_ROOM" && (!blockId || !roomId)) {
    return { ok: false, error: "Select a hostel block and room." };
  }
  if (roomSource === "GUEST_ROOM" && !manualRoomNo) {
    return { ok: false, error: "Enter the transit / guest room name or number." };
  }

  let bedNo: number | null = null;
  if (roomSource === "HOSTEL_ROOM" && body.bedNo !== undefined && body.bedNo !== null && body.bedNo !== "") {
    const n = Number(body.bedNo);
    if (!Number.isInteger(n) || n < 1 || n > MAX_BEDS_PER_ROOM) {
      return { ok: false, error: `Select a valid bed number (1 to ${MAX_BEDS_PER_ROOM}).` };
    }
    bedNo = n;
  }

  const occupantName = String(body.occupantName ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (!occupantName) {
    return {
      ok: false,
      error: allocationType === "TRANSIT" ? "Enter the parent / visitor name." : "Enter the visiting student name.",
    };
  }

  const mobile = String(body.mobile ?? "").trim().replace(/\s+/g, " ").slice(0, 20);
  const digits = mobile.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) {
    return { ok: false, error: "Enter a valid mobile number (7 to 15 digits)." };
  }

  const collegeId = String(body.collegeId ?? "").trim();
  const studentId = String(body.studentId ?? "").trim();
  const rawStudentName = String(body.studentName ?? "").trim().replace(/\s+/g, " ").slice(0, 80);
  const studentName = rawStudentName || (allocationType === "TEMPORARY" ? occupantName : "");
  const studentRegdNo = String(body.studentRegdNo ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (allocationType === "TRANSIT" && !studentName) {
    return { ok: false, error: "Enter or select the student whose parents/visitors are staying." };
  }

  const relationship = allocationType === "TRANSIT"
    ? String(body.relationship ?? "").trim().replace(/\s+/g, " ").slice(0, 30) || "Parent"
    : "";
  const email = String(body.email ?? "").trim().slice(0, 100);
  const idProofType = String(body.idProofType ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
  const idProofNumber = String(body.idProofNumber ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  const guestRaw = body.guestCount === undefined || body.guestCount === "" ? 1 : Number(body.guestCount);
  const guestCount = Number.isInteger(guestRaw) ? Math.max(1, Math.min(20, guestRaw)) : 1;
  const address = String(body.address ?? "").trim().replace(/\s+/g, " ").slice(0, 200);

  const purpose = String(body.purpose ?? "").trim().replace(/\s+/g, " ").slice(0, 200);
  if (!purpose) return { ok: false, error: "Enter the reason / purpose of stay." };

  const checkInDate = String(body.checkInDate ?? "").trim();
  const checkOutDate = String(body.checkOutDate ?? "").trim();
  const checkInTime = normalizeMeetingTimeHHMM(String(body.checkInTime ?? ""));
  const checkOutTime = normalizeMeetingTimeHHMM(String(body.checkOutTime ?? ""));
  if (!DATE_KEY_RE.test(checkInDate) || !DATE_KEY_RE.test(checkOutDate)) {
    return { ok: false, error: "Select valid check-in and check-out dates (YYYY-MM-DD)." };
  }
  if (!checkInTime || !checkOutTime) {
    return { ok: false, error: "Select valid check-in and check-out times." };
  }
  const startKey = `${checkInDate} ${checkInTime}`;
  const endKey = `${checkOutDate} ${checkOutTime}`;
  if (endKey <= startKey) {
    return { ok: false, error: "Check-out date and time must be after check-in date and time." };
  }

  const rawFee = body.feeAmount === undefined || body.feeAmount === null ? "" : String(body.feeAmount).trim();
  if (rawFee === "") return { ok: false, error: "Enter the room fee amount (enter 0 if no charge)." };
  const feeAmount = Number(rawFee);
  if (!Number.isFinite(feeAmount) || feeAmount < 0 || feeAmount > 500000) {
    return { ok: false, error: "Enter a valid non-negative fee amount." };
  }
  const roundedFee = Math.round(feeAmount * 100) / 100;
  const feeStatus: HostelTempFeeStatus = body.feeStatus === "PAID" ? "PAID" : "PENDING";
  const paymentMode = String(body.paymentMode ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
  const feeReceiptNo = String(body.feeReceiptNo ?? "").trim().replace(/\s+/g, " ").slice(0, 50);
  const remarks = String(body.remarks ?? "").trim().replace(/\s+/g, " ").slice(0, 400);

  return {
    ok: true,
    value: {
      allocationType,
      roomSource,
      blockId,
      roomId,
      roomNo: roomSource === "GUEST_ROOM" ? manualRoomNo : "",
      bedNo,
      collegeId,
      studentId,
      studentName,
      studentRegdNo,
      occupantName,
      relationship,
      mobile,
      email,
      idProofType,
      idProofNumber,
      guestCount,
      address,
      purpose,
      checkInDate,
      checkInTime,
      checkOutDate,
      checkOutTime,
      feeAmount: roundedFee,
      feeStatus,
      paymentMode,
      feeReceiptNo,
      remarks,
    },
  };
}

export function tempAllocationIntervalsOverlap(
  aStartDate: string,
  aStartTime: string,
  aEndDate: string,
  aEndTime: string,
  bStartDate: string,
  bStartTime: string,
  bEndDate: string,
  bEndTime: string,
): boolean {
  const aStart = `${aStartDate} ${aStartTime}`;
  const aEnd = `${aEndDate} ${aEndTime}`;
  const bStart = `${bStartDate} ${bStartTime}`;
  const bEnd = `${bEndDate} ${bEndTime}`;
  return aStart < bEnd && bStart < aEnd;
}

export function cleanTempAllocationStatusPatch(body: Record<string, unknown>): {
  ok: true;
  value: {
    status?: HostelTempAllocationStatus;
    feeAmount?: number;
    feeStatus?: HostelTempFeeStatus;
    paymentMode?: string;
    feeReceiptNo?: string;
    remarks?: string;
    checkOutDate?: string;
    checkOutTime?: string;
  };
} | { ok: false; error: string } {
  const out: {
    status?: HostelTempAllocationStatus;
    feeAmount?: number;
    feeStatus?: HostelTempFeeStatus;
    paymentMode?: string;
    feeReceiptNo?: string;
    remarks?: string;
    checkOutDate?: string;
    checkOutTime?: string;
  } = {};

  if (body.status !== undefined) {
    if (body.status !== "ACTIVE" && body.status !== "COMPLETED" && body.status !== "CANCELLED") {
      return { ok: false, error: "Invalid allocation status." };
    }
    out.status = body.status;
  }
  if (body.feeAmount !== undefined) {
    const n = Number(body.feeAmount);
    if (!Number.isFinite(n) || n < 0 || n > 500000) return { ok: false, error: "Enter a valid non-negative fee amount." };
    out.feeAmount = Math.round(n * 100) / 100;
  }
  if (body.feeStatus !== undefined) {
    out.feeStatus = body.feeStatus === "PAID" ? "PAID" : "PENDING";
  }
  if (body.paymentMode !== undefined) {
    out.paymentMode = String(body.paymentMode ?? "").trim().replace(/\s+/g, " ").slice(0, 30);
  }
  if (body.feeReceiptNo !== undefined) {
    out.feeReceiptNo = String(body.feeReceiptNo ?? "").trim().replace(/\s+/g, " ").slice(0, 50);
  }
  if (body.remarks !== undefined) {
    out.remarks = String(body.remarks ?? "").trim().replace(/\s+/g, " ").slice(0, 400);
  }
  if (body.checkOutDate !== undefined) {
    const d = String(body.checkOutDate ?? "").trim();
    if (!DATE_KEY_RE.test(d)) return { ok: false, error: "Enter a valid check-out date (YYYY-MM-DD)." };
    out.checkOutDate = d;
  }
  if (body.checkOutTime !== undefined) {
    const t = normalizeMeetingTimeHHMM(String(body.checkOutTime ?? ""));
    if (!t) return { ok: false, error: "Enter a valid check-out time." };
    out.checkOutTime = t;
  }
  return { ok: true, value: out };
}
