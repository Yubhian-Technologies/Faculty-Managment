import type { HostelBlock, HostelGender } from "@/types/hostel";

/** A refusal the person can act on: carries its HTTP status (409 unless said otherwise). */
export class HostelRefused extends Error {
  constructor(public code: string, message: string, public status = 409) {
    super(message);
  }
}

export const MAX_FLOORS = 20;
export const MAX_BEDS_PER_ROOM = 12;

/** The hostel a student belongs in: Male -> BOYS, Female -> GIRLS, anything else (or blank) -> none. */
export function blockGenderOf(gender: unknown): HostelGender | null {
  const g = String(gender ?? "").trim().toLowerCase();
  if (g === "male") return "BOYS";
  if (g === "female") return "GIRLS";
  return null;
}

/** Who may be given a bed in `block`: a hosteller of the block's gender who has not left the college. */
export function checkAllotable(
  student: { hosteller?: unknown; gender?: unknown; status?: unknown },
  block: Pick<HostelBlock, "gender" | "active" | "name">,
): { ok: true } | { ok: false; error: string } {
  if (!block.active) return { ok: false, error: `Block ${block.name} is not active.` };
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

export function cleanBlockInput(body: Record<string, unknown>): { ok: true; value: { name: string; code: string; gender: HostelGender; floors: number } } | { ok: false; error: string } {
  const name = String(body.name ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!name) return { ok: false, error: "Enter the block name." };
  const code = String(body.code ?? "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
  if (!code) return { ok: false, error: "Enter a short block code, for example A." };
  const gender = body.gender === "BOYS" || body.gender === "GIRLS" ? body.gender : null;
  if (!gender) return { ok: false, error: "Select whether the block is for boys or girls." };
  const floors = Number(body.floors);
  if (!Number.isInteger(floors) || floors < 1 || floors > MAX_FLOORS) return { ok: false, error: `Enter the number of floors (1 to ${MAX_FLOORS}), counting the ground floor.` };
  return { ok: true, value: { name, code, gender, floors } };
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
