import type { ShowAudience, ShowStatus, TheatreShow, TheatreTicket } from "@/types/theatre";

const MIN = 60_000;
/** Doors open this long before the show starts. */
export const ENTRY_OPENS_BEFORE_MIN = 60;
/** Food can be ordered from this long before the show starts. */
export const FOOD_OPENS_BEFORE_MIN = 30;
/** A student may cancel a ticket until this long before the show. */
export const CANCEL_CLOSES_BEFORE_MIN = 30;
export const MAX_ROWS = 26;
/** The college theatre: rows A-L, odd rows (A, C ...) 12 seats and even rows (B, D ...) 14 = 156 seats. */
export const DEFAULT_THEATRE = { rows: 12, seatsPerRow: 12, altSeatsPerRow: 14 } as const;
export const MAX_SEATS_PER_ROW = 40;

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

type Grid = { rows: number; seatsPerRow: number; rowSeats?: number[] };

/**
 * Seats in each row, A first. A show saved with its own `rowSeats` uses them; a show saved before
 * that existed (a plain rows x seats grid) is the college theatre: rows A-L, 12 / 14 alternating.
 * The old grid fits inside it, so seats already booked and blocked stay where they were.
 */
export function rowSeatCounts(g: Grid): number[] {
  if (g.rowSeats && g.rowSeats.length > 0) return Array.from({ length: g.rows }, (_, r) => g.rowSeats?.[r] ?? g.seatsPerRow);
  return alternatingRowSeats(DEFAULT_THEATRE.rows, DEFAULT_THEATRE.seatsPerRow, DEFAULT_THEATRE.altSeatsPerRow);
}

/** Every seat the room has, minus the blocked ones. */
export function totalSeats(g: Grid & { blockedSeats?: string[] }): number {
  return rowSeatCounts(g).reduce((a, n) => a + n, 0) - (g.blockedSeats?.length ?? 0);
}

/** First row gets `first` seats, the next `second`, then they alternate (12, 14, 12, 14 ...). */
export function alternatingRowSeats(rows: number, first: number, second: number): number[] {
  return Array.from({ length: rows }, (_, r) => (r % 2 === 0 ? first : second));
}

export function allSeatIds(g: Grid, blocked: string[] = []): string[] {
  const skip = new Set(blocked);
  const counts = rowSeatCounts(g);
  const out: string[] = [];
  for (let r = 0; r < counts.length; r++) {
    for (let c = 0; c < counts[r]; c++) {
      const id = seatLabel(r, c);
      if (!skip.has(id)) out.push(id);
    }
  }
  return out;
}

/** "a1, h7  Z9" -> ["A1", "H7", "Z9"] (upper case, no repeats). */
export function parseSeatList(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).map((s) => s.trim().toUpperCase()).filter(Boolean))];
}

/** The listed seats that are not in the layout (a wrong row or seat number). */
export function unknownSeats(g: Grid, seats: string[]): string[] {
  return seats.filter((s) => !isValidSeat({ ...g, blockedSeats: [] }, s));
}

export function noSuchSeatMessage(seats: string[]): string {
  return `There is no seat with the number ${seats.join(", ")}.`;
}

export function isValidSeat(show: Pick<TheatreShow, "rows" | "seatsPerRow" | "blockedSeats" | "rowSeats">, seatId: string): boolean {
  const m = /^([A-Z])(\d{1,2})$/.exec(seatId);
  if (!m) return false;
  const r = m[1].charCodeAt(0) - 65;
  const c = Number(m[2]) - 1;
  const counts = rowSeatCounts(show);
  if (r < 0 || r >= counts.length || c < 0 || c >= counts[r]) return false;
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
  rowSeats: number[];
  blockedSeats: string[];
  maxSeatsPerStudent: number;
  /** When scanning starts; 0 = not set (the old rule applies). */
  entryOpensAtMs: number;
  /** Students may cancel until this time; 0 = not set (the old rule applies). */
  cancelUntilMs: number;
  /** When food ordering opens; 0 = not set (the old rule applies). */
  foodOpensAtMs: number;
  /** False = no food at this show. */
  foodAvailable: boolean;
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
  // Odd rows (A, C ...) have `seatsPerRow`, even rows (B, D ...) have `altSeatsPerRow` (same as the first when not given).
  const alt = body.altSeatsPerRow == null || body.altSeatsPerRow === "" ? seatsPerRow : Number(body.altSeatsPerRow);
  if (!Number.isInteger(alt) || alt < 1 || alt > MAX_SEATS_PER_ROW) {
    return { ok: false, error: `Seats in the second row must be between 1 and ${MAX_SEATS_PER_ROW}.` };
  }
  const rowSeats = alternatingRowSeats(rows, seatsPerRow, alt);
  const max = Number(body.maxSeatsPerStudent ?? 1);
  if (!Number.isInteger(max) || max < 1 || max > rowSeats.reduce((a, b) => a + b, 0)) {
    return { ok: false, error: `Seats per student must be between 1 and ${rowSeats.reduce((a, b) => a + b, 0)}, the number of seats in the theatre.` };
  }
  const blockedRaw = Array.isArray(body.blockedSeats) ? body.blockedSeats.map((s) => String(s).trim().toUpperCase()).filter(Boolean) : [];
  const probe = { rows, seatsPerRow, rowSeats, blockedSeats: [] as string[] };
  const wrong = unknownSeats(probe, blockedRaw);
  if (wrong.length > 0) return { ok: false, error: noSuchSeatMessage(wrong) };
  const posterUrl = String(body.posterUrl ?? "").trim();
  if (posterUrl && !/^https:\/\//.test(posterUrl)) return { ok: false, error: "Poster must be an uploaded image." };
  const entryOpensAtMs = typeof body.entryOpensAtMs === "number" ? body.entryOpensAtMs : body.entryOpensAt ? parseIstLocal(body.entryOpensAt) : 0;
  const cancelUntilMs = typeof body.cancelUntilMs === "number" ? body.cancelUntilMs : body.cancelUntil ? parseIstLocal(body.cancelUntil) : 0;
  const foodAvailable = body.foodAvailable !== false;
  const foodOpensAtMs = foodAvailable && typeof body.foodOpensAtMs === "number" ? body.foodOpensAtMs : 0;
  if (foodOpensAtMs > endsAtMs) return { ok: false, error: "Food ordering must open before the show ends." };
  if (entryOpensAtMs == null) return { ok: false, error: "Enter a valid time for entry to open." };
  if (cancelUntilMs == null) return { ok: false, error: "Enter a valid time for cancellation to close." };
  if (entryOpensAtMs && entryOpensAtMs > startsAtMs) return { ok: false, error: "Entry must open before the show starts." };
  if (cancelUntilMs && cancelUntilMs > startsAtMs) return { ok: false, error: "Cancellation must close at or before the show starts." };
  return { ok: true, value: { movieName, posterUrl, audience, startsAtMs, endsAtMs, rows, seatsPerRow, rowSeats, blockedSeats: [...new Set(blockedRaw)], maxSeatsPerStudent: max, entryOpensAtMs, cancelUntilMs, foodOpensAtMs, foodAvailable } };
}

/** What is still missing before a show can be released for booking (blocked seats are optional). */
export function releaseProblems(show: Pick<TheatreShow, "movieName" | "posterUrl" | "audience" | "startsAtMs" | "endsAtMs" | "maxSeatsPerStudent"> & { entryOpensAtMs?: number; cancelUntilMs?: number; foodOpensAtMs?: number }): string[] {
  const out: string[] = [];
  if (!show.movieName?.trim()) out.push("movie name");
  if (!show.posterUrl) out.push("poster");
  if (show.audience !== "BOYS" && show.audience !== "GIRLS") out.push("audience");
  if (!show.startsAtMs || !show.endsAtMs) out.push("show date and times");
  if (!show.maxSeatsPerStudent) out.push("seats per student");
  if (!show.entryOpensAtMs) out.push("entry opens time");
  if (!show.cancelUntilMs) out.push("cancel until time");
  return out;
}

/** When scanning starts: the admin's time, else the old 60 minutes before the show. */
export function entryOpensAt(show: Pick<TheatreShow, "startsAtMs"> & { entryOpensAtMs?: number }): number {
  return show.entryOpensAtMs || show.startsAtMs - ENTRY_OPENS_BEFORE_MIN * MIN;
}

/** The last moment a student may cancel: the admin's time, else the old 30 minutes before the show. */
export function cancelDeadline(show: Pick<TheatreShow, "startsAtMs"> & { cancelUntilMs?: number }): number {
  return show.cancelUntilMs || show.startsAtMs - CANCEL_CLOSES_BEFORE_MIN * MIN;
}

/**
 * The state an admin should see right now. Booking closes by itself when the show starts (the server refuses
 * a booking from then on), so an OPEN show that has started reads CLOSED, and one that is over reads ENDED.
 */
export function effectiveShowStatus(show: Pick<TheatreShow, "status" | "startsAtMs" | "endsAtMs">, now: number): ShowStatus | "ENDED" {
  if (show.status === "CANCELLED") return "CANCELLED";
  if (now >= show.endsAtMs) return "ENDED";
  if (show.status === "OPEN" && now >= show.startsAtMs) return "CLOSED";
  return show.status;
}

/** Why booking is closed right now, or null when open. */
export function bookingClosedReason(show: Pick<TheatreShow, "status" | "startsAtMs">, now: number): string | null {
  if (show.status === "CANCELLED") return "This show was cancelled.";
  if (show.status !== "OPEN") return "Booking for this show is not open.";
  if (now >= show.startsAtMs) return "This show has already started.";
  return null;
}

export function canCancelTicket(show: Pick<TheatreShow, "startsAtMs"> & { cancelUntilMs?: number }, now: number): boolean {
  return now < cancelDeadline(show);
}

/** A client-made id for one booking / order intent. Retrying with the same id never books twice. */
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{16,80}$/;
export function cleanIdempotencyKey(v: unknown): string | null {
  if (v == null || v === "") return null;
  const s = String(v).trim();
  if (!IDEMPOTENCY_KEY.test(s)) throw new TheatreRefused("BAD_KEY", "The request id is not valid. Reload the page and try again.", 400);
  return s;
}

export const MAX_DELAY_MIN = 30 * 24 * 60;

/** "1:45" = 1 h 45 min, "90" = 90 min, "2d" = 2 days, "1d 3:30" = 1 day 3 h 30 min. Null unless 1 minute to 30 days. */
export function parseDelayMinutes(text: string): number | null {
  const t = String(text ?? "").trim().toLowerCase();
  const m = /^(?:(\d{1,2})\s*d(?:ays?)?)?\s*(?:(\d{1,3}):(\d{1,2})|(\d{1,5}))?$/.exec(t);
  if (!m || t === "") return null;
  const [, d, h, mi, plain] = m;
  if (mi !== undefined && Number(mi) > 59) return null;
  const n = Number(d ?? 0) * 1440 + Number(h ?? 0) * 60 + Number(mi ?? 0) + Number(plain ?? 0);
  return Number.isInteger(n) && n >= 1 && n <= MAX_DELAY_MIN ? n : null;
}

/** 45 -> "45 min", 105 -> "1 hr 45 min", 1440 -> "1 day", 3000 -> "2 days 2 hr" */
export function delayLabel(min: number): string {
  const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
  return [d ? `${d} day${d === 1 ? "" : "s"}` : "", h ? `${h} hr` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

/** When food ordering opens: the admin's time, else the old 30 minutes before the show. */
export function foodOpensAt(show: Pick<TheatreShow, "startsAtMs"> & { foodOpensAtMs?: number }): number {
  if (show.foodOpensAtMs === 1) return show.startsAtMs; // saved by an earlier version of the form: "open with the show"
  return show.foodOpensAtMs || show.startsAtMs - FOOD_OPENS_BEFORE_MIN * MIN;
}

export function foodWindowOpen(show: Pick<TheatreShow, "startsAtMs" | "endsAtMs" | "status"> & { foodOpensAtMs?: number; foodAvailable?: boolean }, now: number): boolean {
  if (show.status === "CANCELLED" || show.foodAvailable === false) return false;
  return now >= foodOpensAt(show) && now <= show.endsAtMs;
}

export type ScanVerdict =
  | { ok: true }
  | { ok: false; code: "CANCELLED" | "USED" | "WRONG_SHOW" | "SHOW_CANCELLED" | "TOO_EARLY" | "SHOW_OVER"; message: string };

/** The one rule for letting a QR in: this ticket, for THIS show, inside its entry window, once. */
export function scanVerdict(
  ticket: Pick<TheatreTicket, "status" | "showId">,
  show: Pick<TheatreShow, "status" | "startsAtMs" | "endsAtMs"> & { entryOpensAtMs?: number },
  scannerShowId: string,
  now: number
): ScanVerdict {
  if (ticket.showId !== scannerShowId) return { ok: false, code: "WRONG_SHOW", message: "This ticket is for a different show." };
  if (show.status === "CANCELLED") return { ok: false, code: "SHOW_CANCELLED", message: "This show was cancelled." };
  if (ticket.status === "CANCELLED") return { ok: false, code: "CANCELLED", message: "This ticket was cancelled." };
  if (ticket.status === "USED") return { ok: false, code: "USED", message: "This ticket was already used." };
  if (now < entryOpensAt(show)) return { ok: false, code: "TOO_EARLY", message: "Entry has not opened. Try again on the day of the show." };
  if (now > show.endsAtMs) return { ok: false, code: "SHOW_OVER", message: "This show is over." };
  return { ok: true };
}

export const SHOW_STATUS_TRANSITIONS: Record<ShowStatus, ShowStatus[]> = {
  DRAFT: ["OPEN", "CANCELLED"],
  OPEN: ["CLOSED", "CANCELLED"],
  CLOSED: ["OPEN", "CANCELLED"],
  CANCELLED: [],
};

export function cleanFoodItemInput(body: Record<string, unknown>): { ok: true; value: { name: string; price: number; available: boolean; imageUrl?: string } } | { ok: false; error: string } {
  const name = String(body.name ?? "").trim();
  if (!name) return { ok: false, error: "Enter the item name." };
  if (name.length > 80) return { ok: false, error: "Item name must be 80 characters or fewer." };
  const price = Number(body.price);
  if (!Number.isFinite(price) || price < 0 || price > 100000) return { ok: false, error: "Enter a price between 0 and 1,00,000." };
  const value: { name: string; price: number; available: boolean; imageUrl?: string } = { name, price: Math.round(price * 100) / 100, available: body.available !== false };
  // The photo is only part of the update when the request carries it, so hiding an item or changing its price never drops its photo.
  if ("imageUrl" in body) {
    const url = String(body.imageUrl ?? "").trim();
    if (url && !/^https:\/\//.test(url)) return { ok: false, error: "The photo must be an uploaded image." };
    value.imageUrl = url;
  }
  return { ok: true, value };
}

/** A picture-less item still gets a recognisable icon, chosen from words in its name. Returns a lucide icon name. */
const FOOD_ICONS: [RegExp, string][] = [
  [/pizza/i, "Pizza"], [/pop\s*corn/i, "Popcorn"], [/burger|hot\s*dog|sandwich|toast|nacho|taco|wrap|roll/i, "Sandwich"],
  [/fries|french|chips|lays|kurkure|snack|nuts|mixture/i, "Wheat"],
  [/samosa|puff|patty|pastry|croissant/i, "Croissant"], [/ice\s*cream|kulfi|cone|sundae/i, "IceCreamCone"],
  [/cake|brownie|muffin/i, "Cake"], [/choco|candy|toffee/i, "Candy"], [/coffee|tea|chai/i, "Coffee"],
  [/water|bisleri|aqua/i, "GlassWater"],
  [/juice|mango|lime|lemon|orange|coke|cola|pepsi|sprite|fanta|thums|soda|soft\s*drink|drink|shake|milk|mojito/i, "CupSoda"],
  [/noodle|pasta|maggi|biryani|rice|pulao|meal/i, "Soup"], [/egg/i, "Egg"], [/chicken|nugget/i, "Drumstick"],
  [/cookie|biscuit/i, "Cookie"], [/donut|doughnut/i, "Donut"], [/fruit|apple|banana/i, "Apple"],
];
export function foodIcon(name: string): string {
  return FOOD_ICONS.find(([re]) => re.test(name))?.[1] ?? "Utensils";
}

export const FOOD_STATUS_NEXT: Record<string, string[]> = {
  PLACED: ["PREPARING", "DELIVERED", "CANCELLED"],
  PREPARING: ["DELIVERED", "CANCELLED"],
  DELIVERED: [],
  CANCELLED: [],
};
