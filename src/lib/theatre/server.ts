import { randomBytes } from "crypto";
import type { Firestore } from "firebase-admin/firestore";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { batchNotify } from "@/lib/notify";
import type {
  FoodOrderStatus, ShowStatus, TheatreFoodItem, TheatreFoodLine, TheatreFoodOrder, TheatreShow, TheatreTicket,
} from "@/types/theatre";
import {
  FOOD_STATUS_NEXT, SHOW_STATUS_TRANSITIONS, TheatreRefused, bookingClosedReason, canCancelTicket,
  canStudentSeeShow, foodWindowOpen, isValidSeat, noSuchSeatMessage, releaseProblems, rowSeatCounts, scanVerdict, studentEligibility, totalSeats, type ShowInput,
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

export async function createShow(db: Firestore, collegeId: string, input: ShowInput, actor: Actor, now: number): Promise<string> {
  if (input.startsAtMs <= now) throw new TheatreRefused("PAST", PAST_MESSAGE, 400);
  const ref = theatreCol(db, collegeId, "theatreShows").doc();
  const show: Omit<TheatreShow, "id"> = {
    ...input, status: "DRAFT", bookedCount: 0,
    createdByUid: actor.uid, createdByName: actor.name, createdAtMs: now,
  };
  await ref.set(show);
  return ref.id;
}

/** Audience, time and the seat grid are locked once anything is booked; name and poster always change. */
export async function updateShow(db: Firestore, collegeId: string, showId: string, input: ShowInput, now: number = Date.now()): Promise<void> {
  const ref = theatreCol(db, collegeId, "theatreShows").doc(showId);
  const held = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new TheatreRefused("NOT_FOUND", "Show not found. It may have been deleted.", 404);
    const cur = snap.data() as TheatreShow;
    if (cur.status === "CANCELLED") throw new TheatreRefused("CANCELLED", "A cancelled show cannot be edited.");
    if ((cur.bookedCount ?? 0) > 0) {
      const same =
        cur.audience === input.audience && cur.startsAtMs === input.startsAtMs && cur.endsAtMs === input.endsAtMs &&
        cur.rows === input.rows && JSON.stringify(rowSeatCounts(cur)) === JSON.stringify(input.rowSeats);
      if (!same) throw new TheatreRefused("LOCKED", "Seats are already booked. Only the movie name, poster, seats per student and held seats can change.");
      tx.update(ref, { movieName: input.movieName, posterUrl: input.posterUrl, maxSeatsPerStudent: input.maxSeatsPerStudent, entryOpensAtMs: input.entryOpensAtMs, cancelUntilMs: input.cancelUntilMs, foodOpensAtMs: input.foodOpensAtMs });
      return cur.blockedSeats ?? [];
    }
    // A time that is being changed must be in the future; an unchanged time of an old show is left alone.
    if ((input.startsAtMs !== cur.startsAtMs || input.endsAtMs !== cur.endsAtMs) && input.startsAtMs <= now) {
      throw new TheatreRefused("PAST", PAST_MESSAGE, 400);
    }
    // Held seats go through setSeatsBlocked below, which refuses a seat somebody has booked.
    const { blockedSeats: _held, ...rest } = input;
    void _held;
    tx.update(ref, rest);
    return cur.blockedSeats ?? [];
  });
  const want = new Set(input.blockedSeats);
  const have = new Set(held);
  const toHold = [...want].filter((s) => !have.has(s));
  const toOpen = [...have].filter((s) => !want.has(s));
  if (toHold.length > 0) await setSeatsBlocked(db, collegeId, showId, toHold, true);
  if (toOpen.length > 0) await setSeatsBlocked(db, collegeId, showId, toOpen, false);
}

/**
 * Hold seats back (blocked = true) or open them again. A seat somebody has booked cannot be held;
 * cancel that ticket first. Returns the show's full list of held seats.
 */
export async function setSeatsBlocked(db: Firestore, collegeId: string, showId: string, seatIds: string[], blocked: boolean, now: number = Date.now()): Promise<string[]> {
  const ids = [...new Set(seatIds.map((s) => String(s).trim().toUpperCase()))];
  if (ids.length === 0) throw new TheatreRefused("NO_SEATS", "Select at least one seat.", 400);
  const showRef = theatreCol(db, collegeId, "theatreShows").doc(showId);
  return db.runTransaction(async (tx) => {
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
    const booked = show.bookedCount ?? 0;
    if (show.status === "OPEN" && booked >= total) tx.update(showRef, { blockedSeats: next, status: "CLOSED", autoClosed: true });
    else if (show.status === "CLOSED" && show.autoClosed && booked < total && now < show.startsAtMs) tx.update(showRef, { blockedSeats: next, status: "OPEN", autoClosed: false });
    else tx.update(showRef, { blockedSeats: next });
    return next;
  });
}

export async function setShowStatus(db: Firestore, collegeId: string, showId: string, to: ShowStatus, now: number, opts: { checkReady?: boolean } = {}): Promise<{ cancelledTickets: number }> {
  const ref = theatreCol(db, collegeId, "theatreShows").doc(showId);
  const snap = await ref.get();
  if (!snap.exists) throw new TheatreRefused("NOT_FOUND", "Show not found. It may have been deleted.", 404);
  const cur = snap.data() as TheatreShow;
  if (!SHOW_STATUS_TRANSITIONS[cur.status]?.includes(to)) {
    throw new TheatreRefused("BAD_STATUS", `A ${cur.status.toLowerCase()} show cannot be set to ${to.toLowerCase()}.`);
  }
  if (to === "OPEN" && now >= cur.endsAtMs) throw new TheatreRefused("PAST", "This show is already over.");
  if (to === "OPEN" && opts.checkReady) {
    const missing = releaseProblems(cur);
    if (missing.length > 0) throw new TheatreRefused("NOT_READY", `Fill in before releasing: ${missing.join(", ")}.`, 400);
  }
  await ref.update({ status: to, autoClosed: false });
  if (to !== "CANCELLED") return { cancelledTickets: 0 };

  // Cancelling the show frees every seat and cancels every live ticket; the students are told.
  const tickets = await theatreCol(db, collegeId, "theatreTickets").where("showId", "==", showId).get();
  const batch = new ChunkedBatch(db);
  const uids = new Set<string>();
  let n = 0;
  for (const d of tickets.docs) {
    const t = d.data() as TheatreTicket & { studentUid?: string };
    if (t.status === "CANCELLED") continue;
    n++;
    batch.update(d.ref, { status: "CANCELLED", cancelledAtMs: now });
    batch.update(ref.collection("seats").doc(t.seatId), { ticketId: null, studentId: null, released: true });
    if (t.studentUid) uids.add(t.studentUid);
  }
  await batch.commit();
  await batchNotify(db, collegeId, [...uids], "THEATRE_SHOW_CANCELLED", "Show Cancelled", `${cur.movieName} was cancelled. Your ticket is no longer valid.`, "/student/shows");
  return { cancelledTickets: n };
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

export async function bookSeats(
  db: Firestore, collegeId: string, showId: string, student: TheatreStudent, seatIds: string[], now: number
): Promise<TheatreTicket[]> {
  const ids = [...new Set(seatIds.map((s) => String(s).trim().toUpperCase()))];
  if (ids.length === 0) throw new TheatreRefused("NO_SEATS", "Select at least one seat.", 400);
  const showRef = theatreCol(db, collegeId, "theatreShows").doc(showId);
  const lockRef = showRef.collection("studentLocks").doc(student.id);
  const tickets = theatreCol(db, collegeId, "theatreTickets");

  return db.runTransaction(async (tx) => {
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
    if (held + ids.length > show.maxSeatsPerStudent) {
      throw new TheatreRefused("LIMIT", `You can book ${show.maxSeatsPerStudent} seat${show.maxSeatsPerStudent === 1 ? "" : "s"} for this show. You hold ${held}.`);
    }
    const seatRefs = ids.map((s) => showRef.collection("seats").doc(s));
    const seatSnaps = await Promise.all(seatRefs.map((r) => tx.get(r)));
    seatSnaps.forEach((snap, i) => {
      const d = snap.exists ? (snap.data() as { ticketId?: string | null }) : null;
      if (d?.ticketId) throw new TheatreRefused("TAKEN", `Seat ${ids[i]} was just taken. Pick another seat.`);
    });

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
    const booked = (show.bookedCount ?? 0) + ids.length;
    // The last free seat closes booking by itself; nobody has to remember to.
    tx.update(showRef, booked >= totalSeats(show) ? { bookedCount: booked, status: "CLOSED", autoClosed: true } : { bookedCount: booked });
    return out;
  });
}

/** `by` = the student's id (their own ticket) or "ADMIN". */
export async function cancelTicket(db: Firestore, collegeId: string, ticketId: string, by: { studentId?: string; admin?: boolean }, now: number): Promise<void> {
  const tRef = theatreCol(db, collegeId, "theatreTickets").doc(ticketId);
  await db.runTransaction(async (tx) => {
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
    const left = Math.max(0, (show.bookedCount ?? 1) - 1);
    // A show that closed itself because it was full opens again when a seat comes free (never one the admin closed).
    tx.update(showRef, show.status === "CLOSED" && show.autoClosed && now < show.startsAtMs
      ? { bookedCount: left, status: "OPEN", autoClosed: false }
      : { bookedCount: left });
  });
}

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
  return db.runTransaction(async (tx): Promise<ScanResult> => {
    const tSnap = await tx.get(tRef);
    if (!tSnap.exists) return { ok: false, code: "INVALID", message: "This is not a ticket from this system." };
    const t = tSnap.data() as TheatreTicket;
    const info = { seatId: t.seatId, studentName: t.studentName, rollNumber: t.rollNumber, showId: t.showId };
    const showSnap = await tx.get(theatreCol(db, collegeId, "theatreShows").doc(t.showId));
    if (!showSnap.exists) return { ok: false, code: "INVALID", message: "This is not a ticket from this system." };
    const v = scanVerdict(t, showSnap.data() as TheatreShow, scannerShowId, now);
    if (!v.ok) return { ok: false, code: v.code, message: v.message, ticket: info };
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
export async function placeFoodOrder(
  db: Firestore, collegeId: string, student: TheatreStudent, ticketId: string, rawLines: unknown, now: number
): Promise<TheatreFoodOrder> {
  const wanted = cleanOrderLines(rawLines);
  if (wanted.length === 0) throw new TheatreRefused("NO_ITEMS", "Add at least one item.", 400);
  const tSnap = await theatreCol(db, collegeId, "theatreTickets").doc(ticketId).get();
  const t = tSnap.exists ? (tSnap.data() as TheatreTicket) : null;
  if (!t || t.studentId !== student.id) throw new TheatreRefused("NOT_FOUND", "Ticket not found. It may have been deleted.", 404);
  if (t.status === "CANCELLED") throw new TheatreRefused("CANCELLED", "This ticket was cancelled.");
  const showSnap = await theatreCol(db, collegeId, "theatreShows").doc(t.showId).get();
  const show = showSnap.data() as TheatreShow;
  if (!foodWindowOpen(show, now)) throw new TheatreRefused("FOOD_CLOSED", "Food ordering is not open. It opens shortly before the show and closes when the show ends.");
  const lines: TheatreFoodLine[] = [];
  for (const w of wanted) {
    const s = await theatreCol(db, collegeId, "theatreFoodItems").doc(w.id).get();
    const item = s.exists ? (s.data() as TheatreFoodItem) : null;
    if (!item || item.available === false) throw new TheatreRefused("ITEM_UNAVAILABLE", "An item in your order is no longer available.");
    lines.push({ itemId: w.id, name: item.name, price: item.price, quantity: w.quantity });
  }
  const total = Math.round(lines.reduce((a, l) => a + l.price * l.quantity, 0) * 100) / 100;
  const ref = theatreCol(db, collegeId, "theatreFoodOrders").doc();
  const order: Omit<TheatreFoodOrder, "id"> = {
    showId: t.showId, ticketId, seatId: t.seatId, studentId: student.id, studentName: student.name,
    lines, total, status: "PLACED", createdAtMs: now, updatedAtMs: now,
  };
  await ref.set(order);
  return { ...order, id: ref.id };
}

export async function setFoodOrderStatus(
  db: Firestore, collegeId: string, orderId: string, to: FoodOrderStatus, by: { admin?: boolean; studentId?: string }, now: number
): Promise<void> {
  const ref = theatreCol(db, collegeId, "theatreFoodOrders").doc(orderId);
  await db.runTransaction(async (tx) => {
    const s = await tx.get(ref);
    if (!s.exists) throw new TheatreRefused("NOT_FOUND", "Order not found. It may have been deleted.", 404);
    const o = s.data() as TheatreFoodOrder;
    if (!by.admin) {
      if (o.studentId !== by.studentId) throw new TheatreRefused("NOT_FOUND", "Order not found. It may have been deleted.", 404);
      if (to !== "CANCELLED" || o.status !== "PLACED") throw new TheatreRefused("NOT_ALLOWED", "An order can be cancelled only before it is being prepared.");
    }
    if (!(FOOD_STATUS_NEXT[o.status] ?? []).includes(to)) throw new TheatreRefused("BAD_STATUS", `An order that is ${o.status.toLowerCase()} cannot be set to ${to.toLowerCase()}.`);
    tx.update(ref, { status: to, updatedAtMs: now });
  });
}
