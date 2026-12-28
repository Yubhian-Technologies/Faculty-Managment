import { randomBytes } from "crypto";
import type { Firestore, Transaction } from "firebase-admin/firestore";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { batchNotify } from "@/lib/notify";
import { findUsersWithMatchedRole } from "@/lib/roles/findUsersByRoles";
import type {
  FoodOrderStatus, ShowStatus, TheatreFoodItem, TheatreFoodLine, TheatreFoodOrder, TheatreShow, TheatreTicket,
} from "@/types/theatre";
import {
  FOOD_STATUS_NEXT, SHOW_STATUS_TRANSITIONS, TheatreRefused, bookingClosedReason, canCancelTicket,
  canStudentSeeShow, cleanIdempotencyKey, foodWindowOpen, isValidSeat, MAX_DELAY_MIN, delayLabel, noSuchSeatMessage, releaseProblems, rowSeatCounts, scanVerdict, studentEligibility, totalSeats, type ShowInput,
} from "./rules";

export const theatreCol = (db: Firestore, collegeId: string, name: string) =>
  db.collection("colleges").doc(collegeId).collection(name);

export interface TheatreStudent {
  id: string;
  name: string;
  rollNumber: string;
  hosteller?: boolean;
  gender?: string;
  uid?: string;
}

export interface Actor { uid: string; name: string }

export const PAST_MESSAGE = "The show must start in the future. Past dates and times cannot be used.";

/** The seats somebody holds. Booked seats are counted from these documents, never from a counter that could drift or become a hot spot. */
export function takenSeatsQuery(db: Firestore, collegeId: string, showId: string) {
  return theatreCol(db, collegeId, "theatreShows").doc(showId).collection("seats").where("ticketId", "!=", null);
}

export async function countBooked(db: Firestore, collegeId: string, showId: string): Promise<number> {
  const r = await takenSeatsQuery(db, collegeId, showId).count().get();
  return r.data().count;
}

/** Shows with their live `bookedCount` (counted from the seats, in parallel). */
export async function withBookedCounts<T extends { id: string }>(db: Firestore, collegeId: string, shows: T[]): Promise<(T & { bookedCount: number })[]> {
  const counts = await Promise.all(shows.map((s) => countBooked(db, collegeId, s.id)));
  return shows.map((s, i) => ({ ...s, bookedCount: counts[i] }));
}

/**
 * Close a show that has no free seat left. Runs after a booking has committed (never inside it), re-checks
 * the seats inside its own transaction, and does nothing if the show is not open or a seat is free.
 */
export async function autoCloseIfFull(db: Firestore, collegeId: string, showId: string): Promise<boolean> {
  const showRef = theatreCol(db, collegeId, "theatreShows").doc(showId);
  // Two plain reads decide whether anything needs doing; the transaction (and its range read) only runs for a show that really is full.
  const first = await showRef.get();
  if (!first.exists || (first.data() as TheatreShow).status !== "OPEN") return false;
  if ((await countBooked(db, collegeId, showId)) < totalSeats(first.data() as TheatreShow)) return false;
  return runTx(db, async (tx) => {
    const snap = await tx.get(showRef);
    if (!snap.exists) return false;
    const show = snap.data() as TheatreShow;
    if (show.status !== "OPEN") return false;
    const taken = await tx.get(takenSeatsQuery(db, collegeId, showId));
    if (taken.size < totalSeats(show)) return false;
    tx.update(showRef, { status: "CLOSED", autoClosed: true });
    return true;
  });
}

export async function createShow(db: Firestore, collegeId: string, input: ShowInput, actor: Actor, now: number): Promise<string> {
  if (input.startsAtMs <= now) throw new TheatreRefused("PAST", PAST_MESSAGE, 400);
  const ref = theatreCol(db, collegeId, "theatreShows").doc();
  const show: Omit<TheatreShow, "id" | "bookedCount"> = {
    ...input, status: "DRAFT",
    createdByUid: actor.uid, createdByName: actor.name, createdAtMs: now,
  };
  await ref.set(show);
  return ref.id;
}

/**
 * Audience, time and the seat grid are locked once anything is booked; name and poster always change.
 * The form and its held seats are saved in ONE transaction: a seat booked meanwhile refuses the whole edit, nothing is half saved.
 */
export async function updateShow(db: Firestore, collegeId: string, showId: string, input: ShowInput, now: number = Date.now()): Promise<void> {
  const ref = theatreCol(db, collegeId, "theatreShows").doc(showId);
  await runTx(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new TheatreRefused("NOT_FOUND", "Show not found. It may have been deleted.", 404);
    const cur = snap.data() as TheatreShow;
    if (cur.status === "CANCELLED") throw new TheatreRefused("CANCELLED", "A cancelled show cannot be edited.");
    const taken = await tx.get(takenSeatsQuery(db, collegeId, showId));
    const anyBooked = taken.size > 0;
    let patch: Record<string, unknown>;
    if (anyBooked) {
      const same =
        cur.audience === input.audience && cur.startsAtMs === input.startsAtMs && cur.endsAtMs === input.endsAtMs &&
        cur.rows === input.rows && JSON.stringify(rowSeatCounts(cur)) === JSON.stringify(input.rowSeats);
      if (!same) throw new TheatreRefused("LOCKED", "Seats are already booked. Only the movie name, poster, seats per student and held seats can change.");
      patch = { movieName: input.movieName, posterUrl: input.posterUrl, maxSeatsPerStudent: input.maxSeatsPerStudent, entryOpensAtMs: input.entryOpensAtMs, cancelUntilMs: input.cancelUntilMs, foodOpensAtMs: input.foodOpensAtMs, foodAvailable: input.foodAvailable };
    } else {
      // A time that is being changed must be in the future; an unchanged time of an old show is left alone.
      if ((input.startsAtMs !== cur.startsAtMs || input.endsAtMs !== cur.endsAtMs) && input.startsAtMs <= now) {
        throw new TheatreRefused("PAST", PAST_MESSAGE, 400);
      }
      const { blockedSeats: _held, ...rest } = input;
      void _held;
      patch = { ...rest };
    }
    // Held seats: a seat somebody has booked cannot be held (cancel that ticket first).
    const have = new Set(cur.blockedSeats ?? []);
    const want = [...new Set(input.blockedSeats)].sort((x, y) => x.localeCompare(y, undefined, { numeric: true }));
    const bookedIds = new Set(taken.docs.map((d) => d.id));
    for (const seat of want) {
      if (!have.has(seat) && bookedIds.has(seat)) throw new TheatreRefused("BOOKED", `Seat ${seat} is booked. Cancel the ticket first.`);
    }
    patch.blockedSeats = want;
    // Capacity changed: close by itself when nothing is left to book, reopen a self-closed show when seats appear.
    const grid = anyBooked ? cur : input;
    const total = totalSeats({ rows: grid.rows, seatsPerRow: grid.seatsPerRow, rowSeats: grid.rowSeats, blockedSeats: want });
    const startsAt = anyBooked ? cur.startsAtMs : input.startsAtMs;
    if (cur.status === "OPEN" && taken.size >= total) { patch.status = "CLOSED"; patch.autoClosed = true; }
    else if (cur.status === "CLOSED" && cur.autoClosed && taken.size < total && now < startsAt) { patch.status = "OPEN"; patch.autoClosed = false; }
    tx.update(ref, patch);
  });
}

/**
 * Hold seats back (blocked = true) or open them again. A seat somebody has booked cannot be held;
 * cancel that ticket first. Returns the show's full list of held seats.
 */
export async function setSeatsBlocked(db: Firestore, collegeId: string, showId: string, seatIds: string[], blocked: boolean, now: number = Date.now()): Promise<string[]> {
  const ids = [...new Set(seatIds.map((s) => String(s).trim().toUpperCase()))];
  if (ids.length === 0) throw new TheatreRefused("NO_SEATS", "Select at least one seat.", 400);
  const showRef = theatreCol(db, collegeId, "theatreShows").doc(showId);
  return runTx(db, async (tx) => {
    const snap = await tx.get(showRef);
    if (!snap.exists) throw new TheatreRefused("NOT_FOUND", "Show not found. It may have been deleted.", 404);
    const show = snap.data() as TheatreShow;
    if (show.status === "CANCELLED") throw new TheatreRefused("CANCELLED", "A cancelled show cannot be edited.");
    for (const s of ids) {
      if (!isValidSeat({ ...show, blockedSeats: [] }, s)) throw new TheatreRefused("BAD_SEAT", noSuchSeatMessage([s]), 400);
    }
    if (blocked) {
      const seatSnaps = await Promise.all(ids.map((s) => tx.get(showRef.collection("seats").doc(s))));
      seatSnaps.forEach((d, i) => {
        if (d.exists && (d.data() as { ticketId?: string | null }).ticketId) {
          throw new TheatreRefused("BOOKED", `Seat ${ids[i]} is booked. Cancel the ticket first.`);
        }
      });
    }
    const cur = new Set(show.blockedSeats ?? []);
    for (const s of ids) blocked ? cur.add(s) : cur.delete(s);
    const next = [...cur].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    // Capacity changed: close by itself when nothing is left to book, reopen a self-closed show when seats appear.
    const total = totalSeats({ ...show, blockedSeats: next });
    const booked = (await tx.get(takenSeatsQuery(db, collegeId, showId))).size;
    if (show.status === "OPEN" && booked >= total) tx.update(showRef, { blockedSeats: next, status: "CLOSED", autoClosed: true });
    else if (show.status === "CLOSED" && show.autoClosed && booked < total && now < show.startsAtMs) tx.update(showRef, { blockedSeats: next, status: "OPEN", autoClosed: false });
    else tx.update(showRef, { blockedSeats: next });
    return next;
  });
}

export async function setShowStatus(db: Firestore, collegeId: string, showId: string, to: ShowStatus, now: number, opts: { checkReady?: boolean } = {}): Promise<{ cancelledTickets: number; enteredKept: number }> {
  const ref = theatreCol(db, collegeId, "theatreShows").doc(showId);
  const snap = await ref.get();
  if (!snap.exists) throw new TheatreRefused("NOT_FOUND", "Show not found. It may have been deleted.", 404);
  const cur = snap.data() as TheatreShow;
  // Cancelling a show that is already cancelled is a retry of the ticket clean-up (the first attempt may have failed half way): it re-runs it, nothing else changes.
  const redoCancel = to === "CANCELLED" && cur.status === "CANCELLED";
  if (!redoCancel && !SHOW_STATUS_TRANSITIONS[cur.status]?.includes(to)) {
    throw new TheatreRefused("BAD_STATUS", `A ${cur.status.toLowerCase()} show cannot be set to ${to.toLowerCase()}.`);
  }
  if (!redoCancel && now >= cur.endsAtMs && to !== "OPEN") throw new TheatreRefused("PAST", "This show is already over.");
  if (to === "OPEN" && now >= cur.endsAtMs) throw new TheatreRefused("PAST", "This show is already over.");
  if (to === "OPEN" && opts.checkReady) {
    const missing = releaseProblems(cur);
    if (missing.length > 0) throw new TheatreRefused("NOT_READY", `Fill in before releasing: ${missing.join(", ")}.`, 400);
  }
  if (!redoCancel) await ref.update(to === "CANCELLED" ? { status: to, autoClosed: false, cancelledAtMs: now } : { status: to, autoClosed: false });
  if (to !== "CANCELLED") return { cancelledTickets: 0, enteredKept: 0 };

  // Cancelling the show frees every seat and cancels every live ticket; the students are told.
  const tickets = await theatreCol(db, collegeId, "theatreTickets").where("showId", "==", showId).get();
  const batch = new ChunkedBatch(db);
  const uids = new Set<string>();
  const enteredUids = new Set<string>();
  const enteredTickets = new Set<string>();
  let n = 0;
  let kept = 0;
  for (const d of tickets.docs) {
    const t = d.data() as TheatreTicket & { studentUid?: string };
    if (t.status === "CANCELLED") continue;
    // A student who already went in keeps the ticket as USED: it is the record of who came to a show cancelled half way. Their seat stays theirs.
    if (t.status === "USED") { kept++; enteredTickets.add(d.id); if (t.studentUid) enteredUids.add(t.studentUid); continue; }
    n++;
    batch.update(d.ref, { status: "CANCELLED", cancelledAtMs: now });
    batch.update(ref.collection("seats").doc(t.seatId), { ticketId: null, studentId: null, released: true });
    if (t.studentUid) uids.add(t.studentUid);
  }
  // Food ordered by students who did not get in is cancelled with the show; students who entered keep their orders.
  const orders = await theatreCol(db, collegeId, "theatreFoodOrders").where("showId", "==", showId).get();
  const orderUids = new Set<string>();
  for (const o of orders.docs) {
    const od = o.data() as TheatreFoodOrder;
    if ((od.status !== "PLACED" && od.status !== "PREPARING") || enteredTickets.has(od.ticketId)) continue;
    batch.update(o.ref, { status: "CANCELLED", updatedAtMs: now, cancelledBy: "SHOW_CANCELLED" });
    if (od.studentUid) orderUids.add(od.studentUid);
  }
  await batch.commit();
  await batchNotify(db, collegeId, [...orderUids], "THEATRE_FOOD_ORDER_STATUS", "Food Order Cancelled", `Your food order was cancelled because ${cur.movieName} was cancelled.`, "/student/shows?tab=tickets");
  await batchNotify(db, collegeId, [...uids], "THEATRE_SHOW_CANCELLED", "Show Cancelled", `${cur.movieName} was cancelled. Your ticket is no longer valid.`, "/student/shows");
  await batchNotify(db, collegeId, [...enteredUids], "THEATRE_SHOW_CANCELLED", "Show Stopped", `${cur.movieName} was stopped half way. Your entry is recorded.`, "/student/shows");
  return { cancelledTickets: n, enteredKept: kept };
}

const istStamp = (ms: number) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }).format(ms);

/**
 * Push a show back by `minutes`. Tickets belong to the show, so every QR stays valid for the new time.
 * Entry and cancellation times still ahead move with it (one that has passed stays); food always moves with it.
 * Every student holding a live ticket is told.
 */
export async function delayShow(db: Firestore, collegeId: string, showId: string, minutes: number, reason: string, now: number): Promise<{ notified: number; startsAtMs: number }> {
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > MAX_DELAY_MIN) throw new TheatreRefused("BAD_DELAY", "Enter a delay between 1 minute and 30 days.", 400);
  const ref = theatreCol(db, collegeId, "theatreShows").doc(showId);
  const delta = minutes * 60_000;
  const cur = await runTx(db, async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new TheatreRefused("NOT_FOUND", "Show not found. It may have been deleted.", 404);
    const show = snap.data() as TheatreShow;
    if (show.status === "CANCELLED") throw new TheatreRefused("CANCELLED", "This show was cancelled.");
    if (now >= show.endsAtMs) throw new TheatreRefused("PAST", "This show is already over.");
    // A show that is past its start time but has not really begun can still be pushed back, as long as the new start is ahead.
    if (show.startsAtMs + delta <= now) throw new TheatreRefused("STARTED", "The new start time would already have passed. Choose a longer delay.", 400);
    const shift = (v?: number) => (v && v > now ? v + delta : v);
    const patch: Record<string, unknown> = {
      startsAtMs: show.startsAtMs + delta, endsAtMs: show.endsAtMs + delta,
      delayedByMin: (show.delayedByMin ?? 0) + minutes,
      originalStartsAtMs: show.originalStartsAtMs ?? show.startsAtMs,
      delayReason: reason.trim().slice(0, 200),
    };
    if (show.entryOpensAtMs) patch.entryOpensAtMs = shift(show.entryOpensAtMs);
    // The cancel deadline always follows the show, even if the old one had passed, so students are not stuck with a time they did not choose.
    if (show.cancelUntilMs) patch.cancelUntilMs = show.cancelUntilMs + delta > now ? show.cancelUntilMs + delta : show.cancelUntilMs;
    // Food always follows the show, even if its menu had already opened.
    if (show.foodOpensAtMs && show.foodOpensAtMs > 1) patch.foodOpensAtMs = show.foodOpensAtMs + delta;
    tx.update(ref, patch);
    return { ...show, ...patch } as TheatreShow;
  });
  const tickets = await theatreCol(db, collegeId, "theatreTickets").where("showId", "==", showId).get();
  const uids = new Set<string>();
  for (const d of tickets.docs) {
    const t = d.data() as TheatreTicket & { studentUid?: string };
    if (t.status === "ACTIVE" && t.studentUid) uids.add(t.studentUid);
  }
  const why = reason.trim() ? ` Reason: ${reason.trim().slice(0, 200)}.` : "";
  await batchNotify(db, collegeId, [...uids], "THEATRE_SHOW_DELAYED", "Show Delayed",
    `${cur.movieName} is delayed by ${delayLabel(minutes)}. It now starts at ${istStamp(cur.startsAtMs)}. Your ticket is still valid.${why}`,
    "/student/shows");
  return { notified: uids.size, startsAtMs: cur.startsAtMs };
}

/**
 * A student who is no longer a hostel student (finished college, vacated, now a day scholar) has no Movie Shows.
 * Their tickets for shows that have not started are cancelled so the seats go back; nothing is deleted.
 */
export async function releaseIneligibleTickets(db: Firestore, collegeId: string, studentId: string, now: number): Promise<number> {
  const snap = await theatreCol(db, collegeId, "theatreTickets").where("studentId", "==", studentId).get();
  let n = 0;
  for (const d of snap.docs) {
    const t = d.data() as TheatreTicket;
    if (t.status !== "ACTIVE") continue;
    const sh = await theatreCol(db, collegeId, "theatreShows").doc(t.showId).get();
    if (!sh.exists || now >= (sh.data() as TheatreShow).startsAtMs) continue;
    try { await cancelTicket(db, collegeId, d.id, { admin: true }, now); n++; } catch (err) { console.error("[theatre] releaseIneligibleTickets", err); }
  }
  return n;
}

/** The admin lets scanning start now, whatever time was set. */
export async function allowEntry(db: Firestore, collegeId: string, showId: string, now: number): Promise<void> {
  const ref = theatreCol(db, collegeId, "theatreShows").doc(showId);
  const snap = await ref.get();
  if (!snap.exists) throw new TheatreRefused("NOT_FOUND", "Show not found. It may have been deleted.", 404);
  const cur = snap.data() as TheatreShow;
  if (cur.status === "CANCELLED") throw new TheatreRefused("CANCELLED", "This show was cancelled.");
  if (now > cur.endsAtMs) throw new TheatreRefused("PAST", "This show is already over.");
  await ref.update({ entryOpensAtMs: now });
}

/**
 * Read-only audit of one show: every held seat has exactly one live ticket and the other way round,
 * and every student's seat count matches their live tickets. Returns the problems found (empty = consistent).
 */
export async function verifyShowConsistency(db: Firestore, collegeId: string, showId: string): Promise<string[]> {
  const showRef = theatreCol(db, collegeId, "theatreShows").doc(showId);
  const [seats, tickets, locks] = await Promise.all([
    showRef.collection("seats").get(),
    theatreCol(db, collegeId, "theatreTickets").where("showId", "==", showId).get(),
    showRef.collection("studentLocks").get(),
  ]);
  const problems: string[] = [];
  const live = tickets.docs.map((d) => ({ ...(d.data() as TheatreTicket), id: d.id })).filter((t) => t.status !== "CANCELLED");
  const heldBy = new Map<string, string>();
  for (const d of seats.docs) {
    const v = d.data() as { ticketId?: string | null };
    if (v.ticketId) heldBy.set(d.id, v.ticketId);
  }
  const seatOfTicket = new Map<string, string>();
  for (const t of live) {
    if (seatOfTicket.has(t.seatId)) problems.push(`Seat ${t.seatId} has more than one live ticket.`);
    seatOfTicket.set(t.seatId, t.id);
    if (heldBy.get(t.seatId) !== t.id) problems.push(`Ticket for seat ${t.seatId} is live but the seat does not point to it.`);
  }
  for (const [seat, tid] of heldBy) if (seatOfTicket.get(seat) !== tid) problems.push(`Seat ${seat} is held but has no live ticket.`);
  const perStudent = new Map<string, number>();
  for (const t of live) perStudent.set(t.studentId, (perStudent.get(t.studentId) ?? 0) + 1);
  for (const d of locks.docs) {
    const n = Number((d.data() as { count?: number }).count ?? 0);
    if (n !== (perStudent.get(d.id) ?? 0)) problems.push(`Student ${d.id} is counted for ${n} seats but holds ${perStudent.get(d.id) ?? 0}.`);
  }
  return problems;
}

/** A Firestore transaction with a fixed retry budget; running out of retries under heavy contention is reported as "busy", never a server error. */
async function runTx<T>(db: Firestore, fn: (tx: Transaction) => Promise<T>): Promise<T> {
  try {
    return await db.runTransaction(fn, { maxAttempts: 8 });
  } catch (e) {
    if (isContention(e)) throw new TheatreRefused("BUSY", "Booking is very busy right now. Try again in a moment.", 409);
    throw e;
  }
}
export function isContention(e: unknown): boolean {
  const code = (e as { code?: unknown })?.code;
  const msg = String((e as { message?: unknown })?.message ?? "");
  return code === 10 || code === 4 || code === "aborted" || /\b(aborted|contention|too much)\b/i.test(msg);
}

/** One request at a time per key inside this server instance (a double-click, parallel tabs). Instances share nothing, so the database transaction is still the real guard. */
const inflight = new Map<string, Promise<unknown>>();
async function singleFlight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = inflight.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.catch(() => undefined);
  inflight.set(key, tail);
  try { return await run; } finally { if (inflight.get(key) === tail) inflight.delete(key); }
}

const KEY_TTL_MS = 24 * 3600_000;

/** The stored answer of an earlier request, only while its tickets are still alive: a cancelled booking is never handed back as a new one. */
async function replayOf(
  stored: { seats: string[]; tickets: TheatreTicket[] }, ids: string[], statusOf: (ticketId: string) => Promise<string | undefined>
): Promise<{ tickets: TheatreTicket[]; replayed: boolean }> {
  if (JSON.stringify(stored.seats) !== JSON.stringify(ids)) {
    throw new TheatreRefused("KEY_REUSED", "This request was already used for different seats. Reload the page and try again.", 422);
  }
  const states = await Promise.all(stored.tickets.map((t) => statusOf(t.id)));
  if (states.some((st) => st === undefined || st === "CANCELLED")) {
    throw new TheatreRefused("KEY_STALE", "These seats were booked and then cancelled. Reload the page and book again.", 409);
  }
  return { tickets: stored.tickets, replayed: true };
}

/**
 * Lock seats on a student's name. Safe to retry: with an `idempotencyKey`, a repeat of the same request
 * returns the tickets already issued (`replayed: true`) instead of booking again or failing with "taken".
 * The seat documents are the only thing the booking writes besides the student's own records, so
 * many students booking at once never queue behind one shared document.
 */
export async function bookSeatsOnce(
  db: Firestore, collegeId: string, showId: string, student: TheatreStudent, seatIds: string[], now: number,
  opts: { idempotencyKey?: string | null } = {}
): Promise<{ tickets: TheatreTicket[]; replayed: boolean }> {
  const ids = [...new Set(seatIds.map((s) => String(s).trim().toUpperCase()))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (ids.length === 0) throw new TheatreRefused("NO_SEATS", "Select at least one seat.", 400);
  const key = cleanIdempotencyKey(opts.idempotencyKey);
  const showRef = theatreCol(db, collegeId, "theatreShows").doc(showId);
  const lockRef = showRef.collection("studentLocks").doc(student.id);
  const reqRef = key ? showRef.collection("bookings").doc(`${student.id}__${key}`) : null;
  const tickets = theatreCol(db, collegeId, "theatreTickets");
  const seatRefs = ids.map((s) => showRef.collection("seats").doc(s));
  const holdRefs = ids.map((s) => showRef.collection("seatHolds").doc(s));
  const holdOwnerRef = showRef.collection("studentHolds").doc(student.id);

  return singleFlight(`${collegeId}/${showId}/${student.id}`, async () => {
    // A cheap read first: a seat somebody else holds is refused without opening a transaction.
    // (A seat this student holds goes on to the transaction, which replays or explains.)
    const [earlyShow, earlyReq, ...early] = await Promise.all([showRef.get(), reqRef ? reqRef.get() : Promise.resolve(null), ...seatRefs.map((r) => r.get())]);
    // A request answered before is answered again from the stored result, with no transaction at all (even if the show has closed since).
    if (earlyReq?.exists) return replayOf(earlyReq.data() as { seats: string[]; tickets: TheatreTicket[] }, ids, async (tid) => { const t = await tickets.doc(tid).get(); return t.exists ? (t.data() as TheatreTicket).status : undefined; });
    if (earlyShow.exists) {
      const closed = bookingClosedReason(earlyShow.data() as TheatreShow, now);
      if (closed) throw new TheatreRefused("CLOSED", closed);
    }
    early.forEach((snap, i) => {
      const d = snap.exists ? (snap.data() as { ticketId?: string | null; studentId?: string | null }) : null;
      if (d?.ticketId && d.studentId !== student.id) throw new TheatreRefused("TAKEN", `Seat ${ids[i]} was just taken. Pick another seat.`);
    });

    const result = await runTx(db, async (tx) => {
      // Reads first, writes after.
      const reqSnap = reqRef ? await tx.get(reqRef) : null;
      if (reqSnap?.exists) return replayOf(reqSnap.data() as { seats: string[]; tickets: TheatreTicket[] }, ids, async (tid) => { const t = await tx.get(tickets.doc(tid)); return t.exists ? (t.data() as TheatreTicket).status : undefined; });
      const showSnap = await tx.get(showRef);
      if (!showSnap.exists) throw new TheatreRefused("NOT_FOUND", "Show not found. It may have been deleted.", 404);
      const show = { ...(showSnap.data() as TheatreShow), id: showId };
      // A student never learns that a show for the other gender exists.
      if (!canStudentSeeShow(student, show)) {
        const e = studentEligibility(student);
        throw new TheatreRefused("NOT_ELIGIBLE", e.ok ? "Show not found. It may have been deleted." : e.message, e.ok ? 404 : 403);
      }
      const closed = bookingClosedReason(show, now);
      if (closed) throw new TheatreRefused("CLOSED", closed);
      for (const s of ids) {
        if (!isValidSeat(show, s)) throw new TheatreRefused("BAD_SEAT", `Seat ${s} is not available in this show.`, 400);
      }
      const lockSnap = await tx.get(lockRef);
      const held = lockSnap.exists ? Number((lockSnap.data() as { count?: number }).count ?? 0) : 0;
      const seatSnaps = await Promise.all(seatRefs.map((r) => tx.get(r)));
      seatSnaps.forEach((snap, i) => {
        const d = snap.exists ? (snap.data() as { ticketId?: string | null; studentId?: string | null }) : null;
        if (d?.ticketId) {
          throw new TheatreRefused("TAKEN", d.studentId === student.id ? `You already hold seat ${ids[i]}.` : `Seat ${ids[i]} was just taken. Pick another seat.`);
        }
      });
      // A seat another student is picking right now (a live hold) is theirs to lock first; an expired hold means nothing.
      const holdSnaps = await Promise.all(holdRefs.map((r) => tx.get(r)));
      holdSnaps.forEach((snap, i) => {
        const h = snap.exists ? (snap.data() as { studentId?: string; expiresAtMs?: number }) : null;
        if (h && h.studentId !== student.id && Number(h.expiresAtMs ?? 0) > now) {
          throw new TheatreRefused("HELD", `Seat ${ids[i]} is being booked by another student. Pick another seat.`);
        }
      });
      if (held + ids.length > show.maxSeatsPerStudent) {
        throw new TheatreRefused("LIMIT", `You can book ${show.maxSeatsPerStudent} seat${show.maxSeatsPerStudent === 1 ? "" : "s"} for this show. You hold ${held}.`);
      }

      const out: TheatreTicket[] = [];
      ids.forEach((seatId, i) => {
        const code = randomBytes(16).toString("hex");
        const ticket: TheatreTicket & { studentUid?: string } = {
          id: code, showId, seatId, studentId: student.id, studentName: student.name, rollNumber: student.rollNumber,
          code, status: "ACTIVE", createdAtMs: now, studentUid: student.uid,
        };
        tx.set(tickets.doc(code), ticket);
        tx.set(seatRefs[i], { ticketId: code, studentId: student.id, studentName: student.name });
        out.push(ticket);
      });
      tx.set(lockRef, { count: held + ids.length });
      // The seats are booked, so this student's picks are no longer holds.
      holdSnaps.forEach((snap, i) => { if (snap.exists && (snap.data() as { studentId?: string }).studentId === student.id) tx.delete(holdRefs[i]); });
      tx.delete(holdOwnerRef);
      // The answer is kept for a day so a retry of this same request gets the same tickets back.
      if (reqRef) tx.set(reqRef, { seats: ids, tickets: out, createdAtMs: now, expiresAt: new Date(now + KEY_TTL_MS) });
      return { tickets: out, replayed: false };
    });
    // Best effort and outside the booking: the last seat closes the show; a failure here never undoes a booking.
    if (!result.replayed) await autoCloseIfFull(db, collegeId, showId).catch((e) => console.error("[theatre autoClose]", e));
    return result;
  });
}

/** The same booking without an idempotency key. */
export async function bookSeats(
  db: Firestore, collegeId: string, showId: string, student: TheatreStudent, seatIds: string[], now: number
): Promise<TheatreTicket[]> {
  return (await bookSeatsOnce(db, collegeId, showId, student, seatIds, now)).tickets;
}

/** How long a pick stays "being booked" for others without a refresh from the student's page. */
export const HOLD_MS = 90_000;

export type HoldRefusal = "TAKEN" | "HELD" | "LIMIT";

/**
 * The seats a student has picked but not locked yet. Other students see them as "being booked" and cannot pick them;
 * the booking itself re-checks them, so a hold is advisory for display and exclusive only while it is live.
 * Each call replaces the student's previous holds with `seatIds` (an empty list releases everything).
 * One document per seat means two students going for the same seat are ordered by the database, and nothing else is shared.
 */
export async function setSeatHolds(
  db: Firestore, collegeId: string, showId: string, student: TheatreStudent, seatIds: string[], now: number
): Promise<{ held: string[]; rejected: { seat: string; reason: HoldRefusal }[] }> {
  const wanted = [...new Set(seatIds.map((s) => String(s).trim().toUpperCase()))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const showRef = theatreCol(db, collegeId, "theatreShows").doc(showId);
  const ownerRef = showRef.collection("studentHolds").doc(student.id);
  const lockRef = showRef.collection("studentLocks").doc(student.id);
  const holdRef = (seat: string) => showRef.collection("seatHolds").doc(seat);

  return singleFlight(`hold/${collegeId}/${showId}/${student.id}`, () => runTx(db, async (tx) => {
    const showSnap = await tx.get(showRef);
    if (!showSnap.exists) throw new TheatreRefused("NOT_FOUND", "Show not found. It may have been deleted.", 404);
    const show = { ...(showSnap.data() as TheatreShow), id: showId };
    if (!canStudentSeeShow(student, show)) throw new TheatreRefused("NOT_FOUND", "Show not found. It may have been deleted.", 404);
    if (wanted.length > 0) {
      const closed = bookingClosedReason(show, now);
      if (closed) throw new TheatreRefused("CLOSED", closed);
      for (const s of wanted) if (!isValidSeat(show, s)) throw new TheatreRefused("BAD_SEAT", `Seat ${s} is not available in this show.`, 400);
    }
    const ownerSnap = await tx.get(ownerRef);
    const prev = ownerSnap.exists ? ((ownerSnap.data() as { seats?: string[] }).seats ?? []) : [];
    const lockSnap = await tx.get(lockRef);
    const booked = lockSnap.exists ? Number((lockSnap.data() as { count?: number }).count ?? 0) : 0;
    const room = Math.max(0, show.maxSeatsPerStudent - booked);
    const all = [...new Set([...wanted, ...prev])];
    const holdSnaps = new Map(await Promise.all(all.map(async (s) => [s, await tx.get(holdRef(s))] as const)));
    const seatSnaps = new Map(await Promise.all(wanted.map(async (s) => [s, await tx.get(showRef.collection("seats").doc(s))] as const)));

    const held: string[] = [];
    const rejected: { seat: string; reason: HoldRefusal }[] = [];
    for (const seat of wanted) {
      const sd = seatSnaps.get(seat)!;
      const taken = sd.exists && !!(sd.data() as { ticketId?: string | null }).ticketId;
      const hd = holdSnaps.get(seat)!;
      const h = hd.exists ? (hd.data() as { studentId?: string; expiresAtMs?: number }) : null;
      if (taken) rejected.push({ seat, reason: "TAKEN" });
      else if (h && h.studentId !== student.id && Number(h.expiresAtMs ?? 0) > now) rejected.push({ seat, reason: "HELD" });
      else if (held.length >= room) rejected.push({ seat, reason: "LIMIT" });
      else held.push(seat);
    }
    for (const seat of held) tx.set(holdRef(seat), { studentId: student.id, expiresAtMs: now + HOLD_MS });
    for (const seat of prev) {
      if (held.includes(seat)) continue;
      const h = holdSnaps.get(seat)?.data() as { studentId?: string } | undefined;
      if (h?.studentId === student.id) tx.delete(holdRef(seat)); // only ever release one's own hold
    }
    if (held.length > 0) tx.set(ownerRef, { seats: held, expiresAtMs: now + HOLD_MS });
    else tx.delete(ownerRef);
    return { held, rejected };
  }));
}

export interface SeatMapData {
  booked: { id: string; studentId: string | null }[];
  holds: { id: string; studentId: string; expiresAtMs: number }[];
}
const mapCache = new Map<string, { at: number; value: SeatMapData }>();

/**
 * Every booked seat and every hold of a show, for drawing the seat map. Read once per server instance
 * every `ttlMs`, however many students are polling, so a crowd on the page costs a bounded number of reads
 * (a show has at most one document per seat in each list).
 */
export async function seatMapData(db: Firestore, collegeId: string, showId: string, now: number = Date.now(), ttlMs = 2000): Promise<SeatMapData> {
  const key = `${collegeId}/${showId}`;
  const hit = mapCache.get(key);
  if (ttlMs > 0 && hit && now - hit.at >= 0 && now - hit.at < ttlMs) return hit.value;
  const showRef = theatreCol(db, collegeId, "theatreShows").doc(showId);
  const [seats, holds] = await Promise.all([takenSeatsQuery(db, collegeId, showId).get(), showRef.collection("seatHolds").get()]);
  const value: SeatMapData = {
    booked: seats.docs.map((d) => ({ id: d.id, studentId: (d.data() as { studentId?: string | null }).studentId ?? null })),
    holds: holds.docs.map((d) => ({ id: d.id, ...(d.data() as { studentId: string; expiresAtMs: number }) })),
  };
  if (mapCache.size > 200) mapCache.clear();
  if (ttlMs > 0) mapCache.set(key, { at: now, value });
  return value;
}

export async function cancelTicket(db: Firestore, collegeId: string, ticketId: string, by: { studentId?: string; admin?: boolean }, now: number): Promise<void> {
  const tRef = theatreCol(db, collegeId, "theatreTickets").doc(ticketId);
  await runTx(db, async (tx) => {
    const tSnap = await tx.get(tRef);
    if (!tSnap.exists) throw new TheatreRefused("NOT_FOUND", "Ticket not found. It may have been deleted.", 404);
    const t = tSnap.data() as TheatreTicket;
    if (!by.admin && t.studentId !== by.studentId) throw new TheatreRefused("NOT_FOUND", "Ticket not found. It may have been deleted.", 404);
    if (t.status !== "ACTIVE") throw new TheatreRefused("NOT_ACTIVE", t.status === "USED" ? "This ticket was already used." : "This ticket is already cancelled.");
    const showRef = theatreCol(db, collegeId, "theatreShows").doc(t.showId);
    const showSnap = await tx.get(showRef);
    const show = showSnap.data() as TheatreShow;
    if (!by.admin && !canCancelTicket(show, now)) throw new TheatreRefused("TOO_LATE", "Tickets can be cancelled until 30 minutes before the show.");
    const lockRef = showRef.collection("studentLocks").doc(t.studentId);
    const lockSnap = await tx.get(lockRef);
    const held = lockSnap.exists ? Number((lockSnap.data() as { count?: number }).count ?? 0) : 0;
    tx.update(tRef, { status: "CANCELLED", cancelledAtMs: now });
    tx.update(showRef.collection("seats").doc(t.seatId), { ticketId: null, studentId: null, studentName: null });
    tx.set(lockRef, { count: Math.max(0, held - 1) });
    // A show that closed itself because it was full opens again when a seat comes free (never one the admin closed).
    if (show.status === "CLOSED" && show.autoClosed && now < show.startsAtMs) tx.update(showRef, { status: "OPEN", autoClosed: false });
  });
}

const JUST_ADMITTED_MS = 5000;

export interface ScanResult {
  ok: boolean;
  code?: string;
  message: string;
  ticket?: { seatId: string; studentName: string; rollNumber: string; showId: string };
}

/** The ticket id IS the QR text. A used ticket can never enter twice (one transaction). */
export async function scanTicket(db: Firestore, collegeId: string, rawCode: string, scannerShowId: string, actor: Actor, now: number): Promise<ScanResult> {
  const code = String(rawCode ?? "").trim().toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(code)) return { ok: false, code: "INVALID", message: "This is not a ticket from this system." };
  const tRef = theatreCol(db, collegeId, "theatreTickets").doc(code);
  return runTx(db, async (tx): Promise<ScanResult> => {
    const tSnap = await tx.get(tRef);
    if (!tSnap.exists) return { ok: false, code: "INVALID", message: "This is not a ticket from this system." };
    const t = tSnap.data() as TheatreTicket;
    const info = { seatId: t.seatId, studentName: t.studentName, rollNumber: t.rollNumber, showId: t.showId };
    const showSnap = await tx.get(theatreCol(db, collegeId, "theatreShows").doc(t.showId));
    if (!showSnap.exists) return { ok: false, code: "INVALID", message: "This is not a ticket from this system." };
    const v = scanVerdict(t, showSnap.data() as TheatreShow, scannerShowId, now);
    if (!v.ok) {
      // The camera read the same QR twice, or a second gate scanned it at once: say it was just admitted instead of a scary "already used".
      if (v.code === "USED" && t.usedAtMs && now - t.usedAtMs < JUST_ADMITTED_MS) {
        return { ok: false, code: "JUST_ADMITTED", message: "Already admitted a moment ago. Do not let a second person in.", ticket: info };
      }
      return { ok: false, code: v.code, message: v.message, ticket: info };
    }
    // A student who has since left the hostel (day scholar, or no gender on record) no longer has Movie Shows: the ticket does not open the door.
    const stSnap = await tx.get(theatreCol(db, collegeId, "students").doc(t.studentId));
    const showData = showSnap.data() as TheatreShow;
    if (stSnap.exists && !canStudentSeeShow(stSnap.data() as { hosteller?: boolean; gender?: string }, showData)) {
      return { ok: false, code: "NOT_ELIGIBLE", message: "This student is no longer a hostel student. The ticket is not valid.", ticket: info };
    }
    tx.update(tRef, { status: "USED", usedAtMs: now, usedByName: actor.name });
    return { ok: true, message: "Entry allowed.", ticket: info };
  });
}

export function cleanOrderLines(raw: unknown): { id: string; quantity: number }[] {
  if (!Array.isArray(raw)) return [];
  const merged = new Map<string, number>();
  for (const l of raw) {
    const id = String((l as { itemId?: unknown })?.itemId ?? "");
    const q = Number((l as { quantity?: unknown })?.quantity);
    if (!id || !Number.isInteger(q) || q < 1 || q > 20) continue;
    merged.set(id, Math.min(20, (merged.get(id) ?? 0) + q));
  }
  return [...merged].map(([id, quantity]) => ({ id, quantity }));
}

/** Food goes to the seat on the student's own live ticket, only while the show runs. */
/** The same order without an idempotency key. */
export async function placeFoodOrder(
  db: Firestore, collegeId: string, student: TheatreStudent, ticketId: string, rawLines: unknown, now: number
): Promise<TheatreFoodOrder> {
  return (await placeFoodOrderOnce(db, collegeId, student, ticketId, rawLines, now)).order;
}

/**
 * Place a food order. With an `idempotencyKey` the order has a fixed id, so a double tap or a retry after a
 * lost answer returns the order already placed (`replayed: true`) instead of a second one.
 */
export async function placeFoodOrderOnce(
  db: Firestore, collegeId: string, student: TheatreStudent, ticketId: string, rawLines: unknown, now: number,
  opts: { idempotencyKey?: string | null } = {}
): Promise<{ order: TheatreFoodOrder; replayed: boolean }> {
  const key = cleanIdempotencyKey(opts.idempotencyKey);
  const orders = theatreCol(db, collegeId, "theatreFoodOrders");
  const ref = key ? orders.doc(`k_${student.id}_${key}`) : orders.doc();
  if (key) {
    const prior = await ref.get();
    if (prior.exists) return { order: { ...(prior.data() as TheatreFoodOrder), id: ref.id }, replayed: true };
  }
  const wanted = cleanOrderLines(rawLines);
  if (!studentEligibility(student).ok) throw new TheatreRefused("NOT_ELIGIBLE", "Movie shows are only for hostel students.", 403);
  if (wanted.length === 0) throw new TheatreRefused("NO_ITEMS", "Add at least one item.", 400);
  const tSnap = await theatreCol(db, collegeId, "theatreTickets").doc(ticketId).get();
  const t = tSnap.exists ? (tSnap.data() as TheatreTicket) : null;
  if (!t || t.studentId !== student.id) throw new TheatreRefused("NOT_FOUND", "Ticket not found. It may have been deleted.", 404);
  if (t.status === "CANCELLED") throw new TheatreRefused("CANCELLED", "This ticket was cancelled.");
  const showSnap = await theatreCol(db, collegeId, "theatreShows").doc(t.showId).get();
  const show = showSnap.data() as TheatreShow;
  if (!foodWindowOpen(show, now)) throw new TheatreRefused("FOOD_CLOSED", show.foodAvailable === false ? "Food is not served at this show." : "Food ordering is not open. It opens when the show starts and closes when it ends.");
  const lines: TheatreFoodLine[] = [];
  for (const w of wanted) {
    const s = await theatreCol(db, collegeId, "theatreFoodItems").doc(w.id).get();
    const item = s.exists ? (s.data() as TheatreFoodItem) : null;
    if (!item || item.available === false) throw new TheatreRefused("ITEM_UNAVAILABLE", "An item in your order is no longer available.");
    lines.push({ itemId: w.id, name: item.name, price: item.price, quantity: w.quantity });
  }
  const total = Math.round(lines.reduce((a, l) => a + l.price * l.quantity, 0) * 100) / 100;
  const order: Omit<TheatreFoodOrder, "id"> = {
    showId: t.showId, ticketId, seatId: t.seatId, studentId: student.id, ...(student.uid ? { studentUid: student.uid } : {}), studentName: student.name,
    lines, total, status: "PLACED", createdAtMs: now, updatedAtMs: now,
  };
  // The existence check and the write are one transaction, so two parallel copies of the same request place one order.
  const replayed = await runTx(db, async (tx) => {
    if (key && (await tx.get(ref)).exists) return true;
    tx.set(ref, order);
    return false;
  });
  if (replayed) return { order: { ...((await ref.get()).data() as TheatreFoodOrder), id: ref.id }, replayed: true };
  return { order: { ...order, id: ref.id }, replayed: false };
}

export async function setFoodOrderStatus(
  db: Firestore, collegeId: string, orderId: string, to: FoodOrderStatus, by: { admin?: boolean; studentId?: string }, now: number
): Promise<void> {
  const ref = theatreCol(db, collegeId, "theatreFoodOrders").doc(orderId);
  await runTx(db, async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw new TheatreRefused("NOT_FOUND", "Order not found. It may have been deleted.", 404);
    const o = s.data() as TheatreFoodOrder;
    if (!by.admin) {
      if (o.studentId !== by.studentId) throw new TheatreRefused("NOT_FOUND", "Order not found. It may have been deleted.", 404);
      if (to !== "CANCELLED" || o.status !== "PLACED") throw new TheatreRefused("NOT_ALLOWED", "An order can be cancelled only before it is being prepared.");
    }
    // Food is handed over only to someone who is inside: their ticket was scanned at the door and the show has started.
    if (by.admin && to === "DELIVERED") {
      const [tSnap, shSnap] = await Promise.all([tx.get(theatreCol(db, collegeId, "theatreTickets").doc(o.ticketId)), tx.get(theatreCol(db, collegeId, "theatreShows").doc(o.showId))]);
      const problem = deliverBlockReason(tSnap.exists ? (tSnap.data() as TheatreTicket).status : undefined, shSnap.exists ? (shSnap.data() as TheatreShow) : null, now);
      if (problem) throw new TheatreRefused("NOT_ENTERED", problem);
    }
    if (!(FOOD_STATUS_NEXT[o.status] ?? []).includes(to)) throw new TheatreRefused("BAD_STATUS", `An order that is ${o.status.toLowerCase()} cannot be set to ${to.toLowerCase()}.`);
    tx.update(ref, { status: to, updatedAtMs: now });
  });
}

/** Tell the college's Theatre Admin(s) about a new or cancelled food order. Never fails the order. */
export async function notifyAdminsOfOrder(db: Firestore, collegeId: string, order: TheatreFoodOrder, kind: "PLACED" | "CANCELLED"): Promise<void> {
  try {
    const admins = (await findUsersWithMatchedRole(db, collegeId, ["THEATRE_ADMIN"], { exact: true })).map((m) => m.doc.id);
    const items = order.lines.map((l) => `${l.quantity} x ${l.name}`).join(", ");
    await batchNotify(
      db, collegeId, admins, kind === "PLACED" ? "THEATRE_FOOD_ORDER" : "THEATRE_FOOD_ORDER_CANCELLED",
      kind === "PLACED" ? "New Food Order" : "Food Order Cancelled",
      `Seat ${order.seatId} - ${order.studentName}: ${items}.`, "/theatre-admin/orders",
    );
  } catch (err) { console.error("[theatre] notifyAdminsOfOrder", err); }
}

/** Tell the student their order moved on (being prepared, delivered, cancelled by the counter). Never fails the update. */
export async function notifyStudentOfOrder(db: Firestore, collegeId: string, orderId: string, to: FoodOrderStatus): Promise<void> {
  try {
    const snap = await theatreCol(db, collegeId, "theatreFoodOrders").doc(orderId).get();
    const o = snap.exists ? (snap.data() as TheatreFoodOrder) : null;
    if (!o?.studentUid) return;
    const text: Record<string, [string, string]> = {
      PREPARING: ["Order Being Prepared", `Your food order for seat ${o.seatId} is being prepared.`],
      DELIVERED: ["Order Delivered", `Your food order has been delivered to seat ${o.seatId}.`],
      CANCELLED: ["Order Cancelled", `Your food order for seat ${o.seatId} was cancelled by the counter.`],
    };
    const [title, message] = text[to] ?? [];
    if (!title) return;
    await batchNotify(db, collegeId, [o.studentUid], "THEATRE_FOOD_ORDER_STATUS", title, message, "/student/shows?tab=tickets");
  } catch (err) { console.error("[theatre] notifyStudentOfOrder", err); }
}

/** Why an order cannot be marked delivered yet, or "" when it can: the student must have been scanned in and the show must have started. */
export function deliverBlockReason(ticketStatus: string | undefined, show: Pick<TheatreShow, "startsAtMs"> | null, now: number): string {
  if (show && now < show.startsAtMs) return "The show has not started yet. Food is delivered once the show starts.";
  if (ticketStatus !== "USED") return "This student has not entered the theatre yet. Mark it delivered after their ticket is scanned.";
  return "";
}

/** After a booking: tell the student food can be ordered from their seat once the show starts (only when the show serves food). Never fails the booking. */
export async function notifyFoodAvailable(db: Firestore, collegeId: string, showId: string, uid: string): Promise<void> {
  try {
    const snap = await theatreCol(db, collegeId, "theatreShows").doc(showId).get();
    const show = snap.exists ? (snap.data() as TheatreShow) : null;
    if (!show || show.foodAvailable === false || show.status === "CANCELLED") return;
    await batchNotify(db, collegeId, [uid], "THEATRE_FOOD_AVAILABLE", "Food Is Available",
      `Food will be served at ${show.movieName}. When the show starts at ${istStamp(show.startsAtMs)}, open My Tickets and tap Order Food to have it brought to your seat.`,
      "/student/shows?tab=tickets");
  } catch (err) { console.error("[theatre] notifyFoodAvailable", err); }
}
