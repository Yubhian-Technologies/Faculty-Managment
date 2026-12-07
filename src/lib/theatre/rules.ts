import type { ShowAudience, ShowStatus, TheatreShow, TheatreTicket } from "@/types/theatre";

const MIN = 60_000;
/** Doors open this long before the show starts. */
export const ENTRY_OPENS_BEFORE_MIN = 60;
/** Food can be ordered from this long before the show starts. */
export const FOOD_OPENS_BEFORE_MIN = 30;
/** A student may cancel a ticket until this long before the show. */
export const CANCEL_CLOSES_BEFORE_MIN = 30;
export const MAX_ROWS = 26;
export const MAX_SEATS_PER_ROW = 40;
export const MAX_SEATS_PER_STUDENT = 6;

export class TheatreRefused extends Error {
  constructor(public code: string, message: string, public status = 409) {
    super(message);
  }
}

export function audienceForGender(gender: unknown): ShowAudience | null {
  const g = String(gender ?? "").trim().toLowerCase();
  if (g === "male") return "BOYS";
  if (g === "female") return "GIRLS";
  return null;
}

export type Eligibility = { ok: true; audience: ShowAudience } | { ok: false; message: string };

/** Only a hosteller whose gender is Male / Female sees (and books) shows - and only those for their own gender. */
export function studentEligibility(student: { hosteller?: boolean; gender?: string }): Eligibility {
  if (student.hosteller !== true) {
    return { ok: false, message: "Movie shows are only for hostel students." };
  }
  const audience = audienceForGender(student.gender);
  if (!audience) {
    return { ok: false, message: "Your gender is missing on your record. Contact the College Office." };
  }
  return { ok: true, audience };
}

export function canStudentSeeShow(student: { hosteller?: boolean; gender?: string }, show: Pick<TheatreShow, "audience">): boolean {
  const e = studentEligibility(student);
  return e.ok && e.audience === show.audience;
}

export function rowLabel(rowIndex: number): string {
  return String.fromCharCode(65 + rowIndex);
}

export function seatLabel(rowIndex: number, colIndex: number): string {
  return `${rowLabel(rowIndex)}${colIndex + 1}`;
}

export function allSeatIds(rows: number, seatsPerRow: number, blocked: string[] = []): string[] {
  const skip = new Set(blocked);
  const out: string[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < seatsPerRow; c++) {
      const id = seatLabel(r, c);
      if (!skip.has(id)) out.push(id);
    }
  }
  return out;
}

export function isValidSeat(show: Pick<TheatreShow, "rows" | "seatsPerRow" | "blockedSeats">, seatId: string): boolean {
  const m = /^([A-Z])(\d{1,2})$/.exec(seatId);
  if (!m) return false;
  const r = m[1].charCodeAt(0) - 65;
  const c = Number(m[2]) - 1;
  if (r < 0 || r >= show.rows || c < 0 || c >= show.seatsPerRow) return false;
  return !(show.blockedSeats ?? []).includes(seatId);
}

/** "2026-12-07T19:30" typed in IST -> epoch ms. null when unreadable. */
export function parseIstLocal(v: unknown): number | null {
  if (typeof v !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const ms = Date.parse(`${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:00+05:30`);
  return Number.isFinite(ms) ? ms : null;
}

export interface ShowInput {
  movieName: string;
  posterUrl: string;
  audience: ShowAudience;
  startsAtMs: number;
  endsAtMs: number;
  rows: number;
  seatsPerRow: number;
  blockedSeats: string[];
  maxSeatsPerStudent: number;
}

/** Validates the admin's show form. Returns the cleaned input or the first problem. */
export function cleanShowInput(body: Record<string, unknown>): { ok: true; value: ShowInput } | { ok: false; error: string } {
  const movieName = String(body.movieName ?? "").trim();
  if (!movieName) return { ok: false, error: "Enter the movie name." };
  if (movieName.length > 120) return { ok: false, error: "Movie name must be 120 characters or fewer." };
  const audience = body.audience;
  if (audience !== "BOYS" && audience !== "GIRLS") return { ok: false, error: "Select Boys or Girls." };
  const startsAtMs = typeof body.startsAtMs === "number" ? body.startsAtMs : parseIstLocal(body.startsAt);
  const endsAtMs = typeof body.endsAtMs === "number" ? body.endsAtMs : parseIstLocal(body.endsAt);
  if (startsAtMs == null || endsAtMs == null) return { ok: false, error: "Enter the show start and end time." };
  if (endsAtMs <= startsAtMs) return { ok: false, error: "The end time must be after the start time." };
  if (endsAtMs - startsAtMs > 8 * 60 * MIN) return { ok: false, error: "A show can run for 8 hours at most." };
  const rows = Number(body.rows);
  const seatsPerRow = Number(body.seatsPerRow);
  if (!Number.isInteger(rows) || rows < 1 || rows > MAX_ROWS) return { ok: false, error: `Rows must be between 1 and ${MAX_ROWS}.` };
  if (!Number.isInteger(seatsPerRow) || seatsPerRow < 1 || seatsPerRow > MAX_SEATS_PER_ROW) {
    return { ok: false, error: `Seats per row must be between 1 and ${MAX_SEATS_PER_ROW}.` };
  }
  const max = Number(body.maxSeatsPerStudent ?? 1);
  if (!Number.isInteger(max) || max < 1 || max > MAX_SEATS_PER_STUDENT) {
    return { ok: false, error: `Seats per student must be between 1 and ${MAX_SEATS_PER_STUDENT}.` };
  }
  const blockedRaw = Array.isArray(body.blockedSeats) ? body.blockedSeats.map((s) => String(s).trim().toUpperCase()).filter(Boolean) : [];
  const probe = { rows, seatsPerRow, blockedSeats: [] as string[] };
  for (const s of blockedRaw) if (!isValidSeat(probe, s)) return { ok: false, error: `Seat ${s} is not in the seat grid.` };
  const posterUrl = String(body.posterUrl ?? "").trim();
  if (posterUrl && !/^https:\/\//.test(posterUrl)) return { ok: false, error: "Poster must be an uploaded image." };
  return { ok: true, value: { movieName, posterUrl, audience, startsAtMs, endsAtMs, rows, seatsPerRow, blockedSeats: [...new Set(blockedRaw)], maxSeatsPerStudent: max } };
}

/** Why booking is closed right now, or null when open. */
export function bookingClosedReason(show: Pick<TheatreShow, "status" | "startsAtMs">, now: number): string | null {
  if (show.status === "CANCELLED") return "This show was cancelled.";
  if (show.status !== "OPEN") return "Booking for this show is not open.";
  if (now >= show.startsAtMs) return "This show has already started.";
  return null;
}

export function canCancelTicket(show: Pick<TheatreShow, "startsAtMs">, now: number): boolean {
  return now < show.startsAtMs - CANCEL_CLOSES_BEFORE_MIN * MIN;
}

export function foodWindowOpen(show: Pick<TheatreShow, "startsAtMs" | "endsAtMs" | "status">, now: number): boolean {
  if (show.status === "CANCELLED") return false;
  return now >= show.startsAtMs - FOOD_OPENS_BEFORE_MIN * MIN && now <= show.endsAtMs;
}

export type ScanVerdict =
  | { ok: true }
  | { ok: false; code: "CANCELLED" | "USED" | "WRONG_SHOW" | "SHOW_CANCELLED" | "TOO_EARLY" | "SHOW_OVER"; message: string };

/** The one rule for letting a QR in: this ticket, for THIS show, inside its entry window, once. */
export function scanVerdict(
  ticket: Pick<TheatreTicket, "status" | "showId">,
  show: Pick<TheatreShow, "status" | "startsAtMs" | "endsAtMs">,
  scannerShowId: string,
  now: number
): ScanVerdict {
  if (ticket.showId !== scannerShowId) return { ok: false, code: "WRONG_SHOW", message: "This ticket is for a different show." };
  if (show.status === "CANCELLED") return { ok: false, code: "SHOW_CANCELLED", message: "This show was cancelled." };
  if (ticket.status === "CANCELLED") return { ok: false, code: "CANCELLED", message: "This ticket was cancelled." };
  if (ticket.status === "USED") return { ok: false, code: "USED", message: "This ticket was already used." };
  if (now < show.startsAtMs - ENTRY_OPENS_BEFORE_MIN * MIN) return { ok: false, code: "TOO_EARLY", message: "Entry has not opened for this show." };
  if (now > show.endsAtMs) return { ok: false, code: "SHOW_OVER", message: "This show is over." };
  return { ok: true };
}

export const SHOW_STATUS_TRANSITIONS: Record<ShowStatus, ShowStatus[]> = {
  DRAFT: ["OPEN", "CANCELLED"],
  OPEN: ["CLOSED", "CANCELLED"],
  CLOSED: ["OPEN", "CANCELLED"],
  CANCELLED: [],
};

export function cleanFoodItemInput(body: Record<string, unknown>): { ok: true; value: { name: string; price: number; available: boolean } } | { ok: false; error: string } {
  const name = String(body.name ?? "").trim();
  if (!name) return { ok: false, error: "Enter the item name." };
  if (name.length > 80) return { ok: false, error: "Item name must be 80 characters or fewer." };
  const price = Number(body.price);
  if (!Number.isFinite(price) || price < 0 || price > 100000) return { ok: false, error: "Enter a price between 0 and 1,00,000." };
  return { ok: true, value: { name, price: Math.round(price * 100) / 100, available: body.available !== false } };
}

export const FOOD_STATUS_NEXT: Record<string, string[]> = {
  PLACED: ["PREPARING", "DELIVERED", "CANCELLED"],
  PREPARING: ["DELIVERED", "CANCELLED"],
  DELIVERED: [],
  CANCELLED: [],
};
