/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(), notify: vi.fn() }));

const { allowEntry, setSeatHolds, seatMapData, HOLD_MS, bookSeats, placeFoodOrderOnce, isContention, bookSeatsOnce, countBooked, verifyShowConsistency, delayShow, cancelTicket, createShow, placeFoodOrder, scanTicket, setSeatsBlocked, setShowStatus, updateShow } = await import("./server");
const { allSeatIds } = await import("./rules");
type TheatreRefused = InstanceType<(typeof import("./rules"))["TheatreRefused"]>;

// Minimal in-memory Firestore: doc paths, get/set/update/delete, query by == / !=, transactions.
const store = new Map<string, Record<string, unknown>>();
let auto = 0;
function docRef(path: string): any {
  return {
    id: path.split("/").pop(), path,
    get: async () => snap(path),
    set: async (d: Record<string, unknown>) => { store.set(path, { ...d }); },
    update: async (d: Record<string, unknown>) => { if (!store.has(path)) throw new Error("NOT_FOUND"); store.set(path, { ...store.get(path), ...d }); },
    delete: async () => { store.delete(path); },
    collection: (n: string) => colRef(`${path}/${n}`),
  };
}
function snap(path: string) {
  const d = store.get(path);
  return { exists: d !== undefined, id: path.split("/").pop(), data: () => (d ? { ...d } : undefined), ref: docRef(path) };
}
function colRef(path: string, filters: [string, string, unknown][] = [], max = Infinity): any {
  const run = () => {
    const docs = [...store.keys()]
      .filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/"))
      .map((k) => snap(k))
      // != null drops documents that lack the field, like Firestore.
      .filter((s) => filters.every(([f, op, v]) => (op === "==" ? s.data()?.[f] === v : v === null ? s.data()?.[f] != null : s.data()?.[f] !== v)))
      .slice(0, max);
    return { docs, size: docs.length };
  };
  return {
    isQuery: true,
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${++auto}`}`),
    add: async (d: Record<string, unknown>) => { const r = docRef(`${path}/auto${++auto}`); await r.set(d); return r; },
    where: (f: string, op: string, v: unknown) => colRef(path, [...filters, [f, op, v]], max),
    limit: (n: number) => colRef(path, filters, n),
    count: () => ({ get: async () => ({ data: () => ({ count: run().size }) }) }),
    get: async () => run(),
  };
}
const db: any = {
  collection: (n: string) => colRef(n),
  batch: () => { const ops: (() => void)[] = []; return { update: (r: any, d: any) => ops.push(() => store.set(r.path, { ...store.get(r.path), ...d })), set: (r: any, d: any) => ops.push(() => store.set(r.path, d)), delete: (r: any) => ops.push(() => store.delete(r.path)), commit: async () => ops.forEach((o) => o()) }; },
  // Firestore transactions are serializable: one finishes before a conflicting one commits. A queue gives the same order here.
  runTransaction: (fn: (tx: any) => Promise<unknown>, _opts?: unknown) => {
    const run = txQueue.then(() => runOne(fn));
    txQueue = run.then(() => undefined, () => undefined);
    return run;
  },
};
let txQueue: Promise<void> = Promise.resolve();
async function runOne(fn: (tx: any) => Promise<unknown>) {
  {
    const writes: (() => void)[] = [];
    const tx = {
      get: async (r: any) => (r.isQuery ? r.get() : snap(r.path)),
      set: (r: any, d: any) => writes.push(() => store.set(r.path, { ...d })),
      update: (r: any, d: any) => writes.push(() => store.set(r.path, { ...store.get(r.path), ...d })),
      delete: (r: any) => writes.push(() => store.delete(r.path)),
    };
    const out = await fn(tx);
    writes.forEach((w) => w());
    return out;
  }
}

const C = "vwu";
const NOW = Date.parse("2026-12-10T10:00:00+05:30");
const START = Date.parse("2026-12-10T19:00:00+05:30");
const END = START + 150 * 60_000;
const actor = { uid: "admin", name: "Theatre Admin" };
const boy = { id: "st1", name: "Ravi", rollNumber: "26A001", hosteller: true, gender: "Male", uid: "u1" };
const boy2 = { id: "st2", name: "Kiran", rollNumber: "26A002", hosteller: true, gender: "Male", uid: "u2" };
const girl = { id: "st3", name: "Sita", rollNumber: "26A003", hosteller: true, gender: "Female", uid: "u3" };
const dayScholar = { id: "st4", name: "Day", rollNumber: "26A004", hosteller: false, gender: "Male", uid: "u4" };

async function openShow(over: Record<string, unknown> = {}) {
  const id = await createShow(db, C, {
    movieName: "Film", posterUrl: "", audience: "BOYS", startsAtMs: START, endsAtMs: END,
    rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4], blockedSeats: [], maxSeatsPerStudent: 2, ...over,
  } as never, actor, NOW);
  await setShowStatus(db, C, id, "OPEN", NOW);
  return id;
}
const refused = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as TheatreRefused; } throw new Error("expected a refusal"); };

beforeEach(() => { store.clear(); auto = 0; });

describe("booking", () => {
  it("locks seats on the student's name and issues one code each", async () => {
    const id = await openShow();
    const t = await bookSeats(db, C, id, boy, ["A1", "A2"], NOW);
    expect(t).toHaveLength(2);
    expect(t[0].code).toMatch(/^[a-f0-9]{32}$/);
    expect(t[0].code).not.toBe(t[1].code);
    expect(await countBooked(db, C, id)).toBe(2);
  });
  it("gives a taken seat to only one student", async () => {
    const id = await openShow();
    await bookSeats(db, C, id, boy, ["A1"], NOW);
    expect((await refused(bookSeats(db, C, id, boy2, ["A1"], NOW))).code).toBe("TAKEN");
  });
  it("enforces the per-student limit across bookings", async () => {
    const id = await openShow();
    await bookSeats(db, C, id, boy, ["A1"], NOW);
    await bookSeats(db, C, id, boy, ["A2"], NOW);
    expect((await refused(bookSeats(db, C, id, boy, ["A3"], NOW))).code).toBe("LIMIT");
  });
  it("refuses the other gender (as if the show does not exist) and non-hostellers", async () => {
    const id = await openShow();
    const g = await refused(bookSeats(db, C, id, girl, ["A1"], NOW));
    expect(g.status).toBe(404);
    expect((await refused(bookSeats(db, C, id, dayScholar, ["A1"], NOW))).status).toBe(403);
  });
  it("refuses blocked / unknown seats, closed booking and started shows", async () => {
    const id = await openShow({ blockedSeats: ["B2"] });
    expect((await refused(bookSeats(db, C, id, boy, ["B2"], NOW))).code).toBe("BAD_SEAT");
    expect((await refused(bookSeats(db, C, id, boy, ["Z9"], NOW))).code).toBe("BAD_SEAT");
    expect((await refused(bookSeats(db, C, id, boy, ["A1"], START))).code).toBe("CLOSED");
    await setShowStatus(db, C, id, "CLOSED", NOW);
    expect((await refused(bookSeats(db, C, id, boy, ["A1"], NOW))).code).toBe("CLOSED");
  });
  it("frees the seat when a ticket is cancelled, only before the cut-off, only by its owner", async () => {
    const id = await openShow();
    const [t] = await bookSeats(db, C, id, boy, ["A1"], NOW);
    expect((await refused(cancelTicket(db, C, t.id, { studentId: boy2.id }, NOW))).status).toBe(404);
    expect((await refused(cancelTicket(db, C, t.id, { studentId: boy.id }, START - 10 * 60_000))).code).toBe("TOO_LATE");
    await cancelTicket(db, C, t.id, { studentId: boy.id }, NOW);
    await bookSeats(db, C, id, boy2, ["A1"], NOW);
    expect(await countBooked(db, C, id)).toBe(1);
  });
});

describe("scanning", () => {
  it("admits a ticket once, for its own show only", async () => {
    const a = await openShow();
    const b = await openShow({ movieName: "Other" });
    const [t] = await bookSeats(db, C, a, boy, ["A1"], NOW);
    const wrong = await scanTicket(db, C, t.code, b, actor, START);
    expect(wrong).toMatchObject({ ok: false, code: "WRONG_SHOW" });
    const first = await scanTicket(db, C, t.code, a, actor, START);
    expect(first.ok).toBe(true);
    expect(first.ticket?.studentName).toBe("Ravi");
    expect(await scanTicket(db, C, t.code, a, actor, START)).toMatchObject({ ok: false, code: "JUST_ADMITTED" });
    expect(await scanTicket(db, C, t.code, a, actor, START + 10_000)).toMatchObject({ ok: false, code: "USED" });
  });
  it("refuses unknown codes, the wrong time and cancelled tickets", async () => {
    const a = await openShow();
    const [t] = await bookSeats(db, C, a, boy, ["A1"], NOW);
    expect(await scanTicket(db, C, "not-a-code", a, actor, START)).toMatchObject({ ok: false, code: "INVALID" });
    expect(await scanTicket(db, C, "0".repeat(32), a, actor, START)).toMatchObject({ ok: false, code: "INVALID" });
    expect(await scanTicket(db, C, t.code, a, actor, NOW)).toMatchObject({ ok: false, code: "TOO_EARLY" });
    expect(await scanTicket(db, C, t.code, a, actor, END + 1)).toMatchObject({ ok: false, code: "SHOW_OVER" });
    await cancelTicket(db, C, t.id, { admin: true }, NOW);
    expect(await scanTicket(db, C, t.code, a, actor, START)).toMatchObject({ ok: false, code: "CANCELLED" });
  });
  it("cancelling the show cancels every ticket", async () => {
    const a = await openShow();
    const [t] = await bookSeats(db, C, a, boy, ["A1"], NOW);
    const r = await setShowStatus(db, C, a, "CANCELLED", NOW);
    expect(r.cancelledTickets).toBe(1);
    expect(await scanTicket(db, C, t.code, a, actor, START)).toMatchObject({ ok: false });
  });
});

describe("editing", () => {
  it("locks audience / time / grid once seats are booked", async () => {
    const id = await openShow();
    await bookSeats(db, C, id, boy, ["A1"], NOW);
    const base = { movieName: "Renamed", posterUrl: "", audience: "BOYS", startsAtMs: START, endsAtMs: END, rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4], blockedSeats: [], maxSeatsPerStudent: 2 } as never;
    await updateShow(db, C, id, base);
    expect(store.get(`colleges/${C}/theatreShows/${id}`)?.movieName).toBe("Renamed");
    expect((await refused(updateShow(db, C, id, { ...(base as object), audience: "GIRLS" } as never))).code).toBe("LOCKED");
  });
});

describe("food", () => {
  async function ticketAt(now: number) {
    const id = await openShow();
    const [t] = await bookSeats(db, C, id, boy, ["B2"], NOW);
    await db.collection(`colleges/${C}/theatreFoodItems`).doc("f1").set({ name: "Popcorn", price: 80, available: true });
    await db.collection(`colleges/${C}/theatreFoodItems`).doc("f2").set({ name: "Cola", price: 40, available: false });
    return { id, t, now };
  }
  it("is booked to the seat on the student's ticket with a price snapshot, only during the show window", async () => {
    const { t } = await ticketAt(START);
    expect((await refused(placeFoodOrder(db, C, boy, t.id, [{ itemId: "f1", quantity: 1 }], NOW))).code).toBe("FOOD_CLOSED");
    const o = await placeFoodOrder(db, C, boy, t.id, [{ itemId: "f1", quantity: 2 }, { itemId: "f1", quantity: 1 }], START);
    expect(o).toMatchObject({ seatId: "B2", studentName: "Ravi", total: 240, status: "PLACED" });
    expect(o.lines).toEqual([{ itemId: "f1", name: "Popcorn", price: 80, quantity: 3 }]);
  });
  it("refuses unavailable items, someone else's ticket and cancelled tickets", async () => {
    const { t } = await ticketAt(START);
    expect((await refused(placeFoodOrder(db, C, boy, t.id, [{ itemId: "f2", quantity: 1 }], START))).code).toBe("ITEM_UNAVAILABLE");
    expect((await refused(placeFoodOrder(db, C, boy2, t.id, [{ itemId: "f1", quantity: 1 }], START))).status).toBe(404);
    expect((await refused(placeFoodOrder(db, C, boy, t.id, [], START))).code).toBe("NO_ITEMS");
    await cancelTicket(db, C, t.id, { admin: true }, NOW);
    expect((await refused(placeFoodOrder(db, C, boy, t.id, [{ itemId: "f1", quantity: 1 }], START))).code).toBe("CANCELLED");
  });
});

describe("holding seats back", () => {
  it("holds and opens seats, and a held seat cannot be booked", async () => {
    const id = await openShow();
    expect(await setSeatsBlocked(db, C, id, ["B2", "A1"], true)).toEqual(["A1", "B2"]);
    expect((await refused(bookSeats(db, C, id, boy, ["B2"], NOW))).code).toBe("BAD_SEAT");
    expect(await setSeatsBlocked(db, C, id, ["B2"], false)).toEqual(["A1"]);
    await bookSeats(db, C, id, boy, ["B2"], NOW);
  });
  it("refuses a booked seat and a seat outside the layout", async () => {
    const id = await openShow();
    await bookSeats(db, C, id, boy, ["A1"], NOW);
    expect((await refused(setSeatsBlocked(db, C, id, ["A1"], true))).code).toBe("BOOKED");
    expect((await refused(setSeatsBlocked(db, C, id, ["Z9"], true))).code).toBe("BAD_SEAT");
    expect((await refused(setSeatsBlocked(db, C, id, [], true))).code).toBe("NO_SEATS");
  });
  it("saves the typed held seats from the show form, opens the ones removed, and refuses a booked seat", async () => {
    const id = await openShow();
    const form = (blockedSeats: string[], movieName = "Renamed") => ({ movieName, posterUrl: "", audience: "BOYS", startsAtMs: START, endsAtMs: END, rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4], blockedSeats, maxSeatsPerStudent: 2 } as never);
    await updateShow(db, C, id, form(["A2", "B1"]), NOW);
    expect(store.get(`colleges/${C}/theatreShows/${id}`)).toMatchObject({ movieName: "Renamed", blockedSeats: ["A2", "B1"] });
    await updateShow(db, C, id, form(["B1"]), NOW);
    expect(store.get(`colleges/${C}/theatreShows/${id}`)?.blockedSeats).toEqual(["B1"]);
    await bookSeats(db, C, id, boy, ["C1"], NOW);
    expect((await refused(updateShow(db, C, id, form(["B1", "C1"]), NOW))).code).toBe("BOOKED");
    await updateShow(db, C, id, form(["B1", "C2"], "Still works with bookings"), NOW);
    expect(store.get(`colleges/${C}/theatreShows/${id}`)).toMatchObject({ movieName: "Still works with bookings", blockedSeats: ["B1", "C2"] });
  });
  it("refuses holding seats on a cancelled show", async () => {
    const id = await openShow();
    await setShowStatus(db, C, id, "CANCELLED", NOW);
    expect((await refused(setSeatsBlocked(db, C, id, ["A3"], true))).code).toBe("CANCELLED");
  });
});

describe("no past dates", () => {
  const input = (over: Record<string, unknown> = {}) => ({
    movieName: "Film", posterUrl: "", audience: "BOYS", startsAtMs: START, endsAtMs: END,
    rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4], blockedSeats: [], maxSeatsPerStudent: 2, ...over,
  } as never);
  it("refuses to create a show that starts in the past", async () => {
    expect((await refused(createShow(db, C, input({ startsAtMs: NOW - 60_000, endsAtMs: END }), actor, NOW))).code).toBe("PAST");
  });
  it("refuses moving a show into the past but lets an old show keep its own times", async () => {
    const id = await openShow();
    expect((await refused(updateShow(db, C, id, input({ startsAtMs: NOW - 3_600_000, endsAtMs: NOW + 60_000 }), NOW))).code).toBe("PAST");
    // later, once the show has already started, saving a rename with the same times still works
    await updateShow(db, C, id, input({ movieName: "Renamed" }), START + 3_600_000);
    expect(store.get(`colleges/${C}/theatreShows/${id}`)?.movieName).toBe("Renamed");
  });
});

describe("closing itself when full", () => {
  const stu = (n: number) => ({ id: `s${n}`, name: `S${n}`, rollNumber: `R${n}`, hosteller: true, gender: "Male", uid: `u${n}` });
  const showOf = (id: string) => store.get(`colleges/${C}/theatreShows/${id}`);
  async function tinyShow() {
    return openShow({ rows: 1, seatsPerRow: 2, rowSeats: [2], maxSeatsPerStudent: 2 });
  }
  it("closes when the last seat is booked and refuses further booking", async () => {
    const id = await tinyShow();
    await bookSeats(db, C, id, stu(1), ["A1"], NOW);
    expect(showOf(id)?.status).toBe("OPEN");
    await bookSeats(db, C, id, stu(2), ["A2"], NOW);
    expect(showOf(id)).toMatchObject({ status: "CLOSED", autoClosed: true });
    expect((await refused(bookSeats(db, C, id, stu(3), ["A1"], NOW))).code).toBe("CLOSED");
  });
  it("reopens when a seat comes free, but never a show the admin closed", async () => {
    const id = await tinyShow();
    const [t1] = await bookSeats(db, C, id, stu(1), ["A1"], NOW);
    await bookSeats(db, C, id, stu(2), ["A2"], NOW);
    await cancelTicket(db, C, t1.id, { studentId: "s1" }, NOW);
    expect(showOf(id)).toMatchObject({ status: "OPEN", autoClosed: false });
    await setShowStatus(db, C, id, "CLOSED", NOW);
    const [t2] = (await db.collection(`colleges/${C}/theatreTickets`).where("studentId", "==", "s2").get()).docs.map((d: any) => d.data());
    await cancelTicket(db, C, t2.id, { studentId: "s2" }, NOW);
    expect(showOf(id)?.status).toBe("CLOSED");
  });
  it("follows held seats: all remaining seats held closes it, freeing one reopens it", async () => {
    const id = await tinyShow();
    await bookSeats(db, C, id, stu(1), ["A1"], NOW);
    await setSeatsBlocked(db, C, id, ["A2"], true, NOW);
    expect(showOf(id)).toMatchObject({ status: "CLOSED", autoClosed: true });
    await setSeatsBlocked(db, C, id, ["A2"], false, NOW);
    expect(showOf(id)).toMatchObject({ status: "OPEN", autoClosed: false });
  });
});

describe("entry time, cancel time and release readiness", () => {
  it("refuses to release a show that is missing required fields, and releases a complete one", async () => {
    const id = await createShow(db, C, {
      movieName: "Film", posterUrl: "", audience: "BOYS", startsAtMs: START, endsAtMs: END,
      rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4], blockedSeats: [], maxSeatsPerStudent: 2, entryOpensAtMs: 0, cancelUntilMs: 0,
    } as never, actor, NOW);
    const e = await refused(setShowStatus(db, C, id, "OPEN", NOW, { checkReady: true }));
    expect(e.message).toContain("poster");
    expect(e.message).toContain("entry opens time");
    expect(e.message).toContain("cancel until time");
    expect(e.message).not.toContain("food");
    await updateShow(db, C, id, {
      movieName: "Film", posterUrl: "https://x/p.png", audience: "BOYS", startsAtMs: START, endsAtMs: END,
      rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4], blockedSeats: [], maxSeatsPerStudent: 2, entryOpensAtMs: START - 3600_000, cancelUntilMs: START - 1800_000, foodOpensAtMs: START - 1800_000,
    } as never, NOW);
    await setShowStatus(db, C, id, "OPEN", NOW, { checkReady: true });
  });

  it("Allow Entry lets scanning start before the set time", async () => {
    const id = await openShow({ entryOpensAtMs: START - 60_000 });
    const [t] = await bookSeats(db, C, id, boy as never, ["A1"], NOW);
    const early = await scanTicket(db, C, t.code, id, actor, NOW);
    expect(early).toMatchObject({ ok: false, code: "TOO_EARLY", message: "Entry has not opened. Try again on the day of the show." });
    await allowEntry(db, C, id, NOW);
    expect((await scanTicket(db, C, t.code, id, actor, NOW)).ok).toBe(true);
  });
});

describe("delaying a show", () => {
  it("moves the times, keeps the QR valid for the new time, and refuses a started or cancelled show", async () => {
    const id = await openShow({ entryOpensAtMs: START - 3600_000, cancelUntilMs: START - 1800_000, foodOpensAtMs: START - 1800_000 });
    const [t] = await bookSeats(db, C, id, boy as never, ["A1"], NOW);
    const r = await delayShow(db, C, id, 45, "Projector fault", NOW);
    expect(r.notified).toBe(1);
    const shows = [...store.entries()].filter(([k]) => k.endsWith(`/${id}`));
    const doc = shows[0][1] as Record<string, number>;
    expect(doc.startsAtMs).toBe(START + 45 * 60_000);
    expect(doc.entryOpensAtMs).toBe(START - 3600_000 + 45 * 60_000);
    expect(doc.delayedByMin).toBe(45);
    expect(doc.foodOpensAtMs).toBe(START - 1800_000 + 45 * 60_000);
    expect(doc.originalStartsAtMs).toBe(START);
    // Too early for the old time + delay window, fine once entry opens at the new time.
    expect(await scanTicket(db, C, t.code, id, actor, START - 3600_000 + 30 * 60_000)).toMatchObject({ ok: false, code: "TOO_EARLY" });
    expect((await scanTicket(db, C, t.code, id, actor, START + 50 * 60_000)).ok).toBe(true);
    expect((await refused(delayShow(db, C, id, 10, "", START + 60 * 60_000))).code).toBe("STARTED");
    expect((await refused(delayShow(db, C, id, 0, "", NOW))).code).toBe("BAD_DELAY");
  });
  it("refuses to close or cancel a show that is over", async () => {
    const id = await openShow();
    expect((await refused(setShowStatus(db, C, id, "CANCELLED", END + 1))).code).toBe("PAST");
  });
});

const KEY = (n: number | string) => `key-${n}-aaaaaaaaaaaaaaaa`;
const crowd = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `c${i}`, name: `S${i}`, rollNumber: `R${i}`, hosteller: true, gender: "Male", uid: `uc${i}` }));
const showDoc = (id: string) => store.get(`colleges/${C}/theatreShows/${id}`);

describe("many students at once", () => {
  it("200 simultaneous bookings of 12 seats: exactly 12 tickets, nobody doubled, show closes itself", async () => {
    const id = await openShow({ maxSeatsPerStudent: 1 });
    const seats = allSeatIds({ rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4] });
    const results = await Promise.allSettled(crowd(200).map((s, i) => bookSeatsOnce(db, C, id, s, [seats[(i * 7) % seats.length]], NOW, { idempotencyKey: KEY(i) })));
    const won = results.filter((r) => r.status === "fulfilled");
    const lost = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(won).toHaveLength(12);
    expect(lost).toHaveLength(188);
    for (const r of lost) expect(["TAKEN", "CLOSED"]).toContain((r.reason as TheatreRefused).code);
    expect(await countBooked(db, C, id)).toBe(12);
    expect(new Set(won.map((r) => (r as PromiseFulfilledResult<{ tickets: { seatId: string }[] }>).value.tickets[0].seatId)).size).toBe(12);
    expect(showDoc(id)).toMatchObject({ status: "CLOSED", autoClosed: true });
    expect(await verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("a booking never writes the show document (the only write to it is the close at the very end)", async () => {
    const id = await openShow({ maxSeatsPerStudent: 1 });
    const before = JSON.stringify(showDoc(id));
    await bookSeatsOnce(db, C, id, crowd(1)[0], ["A1"], NOW);
    expect(JSON.stringify(showDoc(id))).toBe(before);
  });
});

describe("idempotent booking", () => {
  it("the same request sent 5 times at once books once and returns the same tickets", async () => {
    const id = await openShow();
    const me = crowd(1)[0];
    const rs = await Promise.all(Array.from({ length: 5 }, () => bookSeatsOnce(db, C, id, me, ["A1", "A2"], NOW, { idempotencyKey: KEY("one") })));
    expect(rs.filter((r) => !r.replayed)).toHaveLength(1);
    expect(rs.filter((r) => r.replayed)).toHaveLength(4);
    expect(new Set(rs.map((r) => r.tickets.map((t) => t.code).join()))).toHaveProperty("size", 1);
    expect(await countBooked(db, C, id)).toBe(2);
    expect(await verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("a retry after the show filled up still gets the original tickets", async () => {
    const id = await openShow({ maxSeatsPerStudent: 12 });
    const me = crowd(1)[0];
    const first = await bookSeatsOnce(db, C, id, me, ["A1"], NOW, { idempotencyKey: KEY("a") });
    for (const s of crowd(12).slice(1)) await bookSeats(db, C, id, s, [allSeatIds({ rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4] }).filter((x) => x !== "A1")[Number(s.id.slice(1)) - 1]], NOW);
    expect(showDoc(id)?.status).toBe("CLOSED");
    const again = await bookSeatsOnce(db, C, id, me, ["A1"], NOW, { idempotencyKey: KEY("a") });
    expect(again.replayed).toBe(true);
    expect(again.tickets[0].code).toBe(first.tickets[0].code);
  });

  it("refuses a key reused for other seats, a malformed key, and tells a student who retries without a key that the seat is theirs", async () => {
    const id = await openShow();
    const me = crowd(1)[0];
    await bookSeatsOnce(db, C, id, me, ["A1"], NOW, { idempotencyKey: KEY("x") });
    expect((await refused(bookSeatsOnce(db, C, id, me, ["A2"], NOW, { idempotencyKey: KEY("x") }))).code).toBe("KEY_REUSED");
    expect((await refused(bookSeatsOnce(db, C, id, me, ["A2"], NOW, { idempotencyKey: "short" }))).code).toBe("BAD_KEY");
    const e = await refused(bookSeatsOnce(db, C, id, me, ["A1"], NOW));
    expect(e.code).toBe("TAKEN");
    expect(e.message).toBe("You already hold seat A1.");
  });

  it("a different key is a different booking (the seat limit still applies)", async () => {
    const id = await openShow({ maxSeatsPerStudent: 1 });
    const me = crowd(1)[0];
    await bookSeatsOnce(db, C, id, me, ["A1"], NOW, { idempotencyKey: KEY(1) });
    expect((await refused(bookSeatsOnce(db, C, id, me, ["A3"], NOW, { idempotencyKey: KEY(2) }))).code).toBe("LIMIT");
  });
});

describe("food orders, scanning and busy handling", () => {
  const food = async (id: string) => {
    store.set(`colleges/${C}/theatreFoodItems/f1`, { name: "Popcorn", price: 80, available: true });
    return (await bookSeats(db, C, id, boy, ["A1"], NOW))[0];
  };
  it("the same food order sent 4 times at once is placed once", async () => {
    const id = await openShow();
    const t = await food(id);
    const rs = await Promise.all(Array.from({ length: 4 }, () => placeFoodOrderOnce(db, C, boy, t.id, [{ itemId: "f1", quantity: 2 }], START, { idempotencyKey: KEY("food") })));
    expect(rs.filter((r) => !r.replayed)).toHaveLength(1);
    expect(new Set(rs.map((r) => r.order.id)).size).toBe(1);
    expect([...store.keys()].filter((k) => k.includes("/theatreFoodOrders/"))).toHaveLength(1);
    // Without a key every tap is a new order, as before.
    await placeFoodOrderOnce(db, C, boy, t.id, [{ itemId: "f1", quantity: 1 }], START);
    expect([...store.keys()].filter((k) => k.includes("/theatreFoodOrders/"))).toHaveLength(2);
  });

  it("scanning one QR at two gates at once admits once; a quick repeat is 'just admitted', a later one 'used'", async () => {
    const id = await openShow();
    const [t] = await bookSeats(db, C, id, boy, ["A1"], NOW);
    const rs = await Promise.all([scanTicket(db, C, t.code, id, actor, START), scanTicket(db, C, t.code, id, actor, START)]);
    expect(rs.filter((r) => r.ok)).toHaveLength(1);
    expect(rs.find((r) => !r.ok)?.code).toBe("JUST_ADMITTED");
    expect((await scanTicket(db, C, t.code, id, actor, START + 60_000)).code).toBe("USED");
  });

  it("running out of transaction retries is reported as busy (409), not a server error", async () => {
    expect(isContention({ code: 10 })).toBe(true);
    expect(isContention(new Error("Transaction aborted due to too much contention"))).toBe(true);
    expect(isContention(new Error("boom"))).toBe(false);
    const id = await openShow();
    const failing: any = { ...db, runTransaction: async () => { throw Object.assign(new Error("10 ABORTED: too much contention"), { code: 10 }); } };
    const e = await refused(setSeatsBlocked(failing, C, id, ["A3"], true));
    expect(e.code).toBe("BUSY");
    expect(e.status).toBe(409);
  });
});


describe("seat holds (picked, not locked yet)", () => {
  it("shows a student's picks to others and keeps them out of their reach", async () => {
    const id = await openShow();
    const a = await setSeatHolds(db, C, id, boy, ["A1", "A2"], NOW);
    expect(a.held).toEqual(["A1", "A2"]);
    const b = await setSeatHolds(db, C, id, boy2, ["A2", "A3"], NOW + 1000);
    expect(b.held).toEqual(["A3"]);
    expect(b.rejected).toEqual([{ seat: "A2", reason: "HELD" }]);
    const map = await seatMapData(db, C, id, NOW + 1000, 0);
    expect(map.holds.map((h) => `${h.id}:${h.studentId}`).sort()).toEqual(["A1:st1", "A2:st1", "A3:st2"]);
  });
  it("replaces earlier picks and releases them with an empty list, only ever one's own", async () => {
    const id = await openShow();
    await setSeatHolds(db, C, id, boy, ["A1", "A2"], NOW);
    await setSeatHolds(db, C, id, boy, ["A2"], NOW);
    expect((await seatMapData(db, C, id, NOW, 0)).holds.map((h) => h.id)).toEqual(["A2"]);
    await setSeatHolds(db, C, id, boy2, [], NOW); // a release by someone else touches nothing of boy's
    expect((await seatMapData(db, C, id, NOW, 0)).holds).toHaveLength(1);
    await setSeatHolds(db, C, id, boy, [], NOW);
    expect((await seatMapData(db, C, id, NOW, 0)).holds).toHaveLength(0);
  });
  it("lets a hold lapse: after it expires another student can pick the seat", async () => {
    const id = await openShow();
    await setSeatHolds(db, C, id, boy, ["A1"], NOW);
    const later = NOW + HOLD_MS + 1;
    expect((await setSeatHolds(db, C, id, boy2, ["A1"], later)).held).toEqual(["A1"]);
  });
  it("never holds more than the student may still book, and not a booked seat", async () => {
    const id = await openShow(); // 2 seats each
    const r = await setSeatHolds(db, C, id, boy, ["A1", "A2", "A3"], NOW);
    expect(r.held).toEqual(["A1", "A2"]);
    expect(r.rejected).toEqual([{ seat: "A3", reason: "LIMIT" }]);
    await bookSeats(db, C, id, boy2, ["B1"], NOW);
    expect((await setSeatHolds(db, C, id, boy, ["B1"], NOW)).rejected).toEqual([{ seat: "B1", reason: "TAKEN" }]);
  });
  it("refuses to book a seat another student is picking, but books it once the hold has lapsed", async () => {
    const id = await openShow();
    await setSeatHolds(db, C, id, boy, ["A1"], NOW);
    expect((await refused(bookSeats(db, C, id, boy2, ["A1"], NOW + 1000))).code).toBe("HELD");
    expect(await bookSeats(db, C, id, boy2, ["A1"], NOW + HOLD_MS + 1)).toHaveLength(1);
  });
  it("turns the holder's picks into a booking and clears the holds", async () => {
    const id = await openShow();
    await setSeatHolds(db, C, id, boy, ["A1", "A2"], NOW);
    await bookSeats(db, C, id, boy, ["A1", "A2"], NOW + 500);
    const map = await seatMapData(db, C, id, NOW + 600, 0);
    expect(map.holds).toHaveLength(0);
    expect(map.booked.map((b) => b.id).sort()).toEqual(["A1", "A2"]);
    expect(await verifyShowConsistency(db, C, id)).toEqual([]);
  });
  it("booking works exactly as before when nobody holds anything", async () => {
    const id = await openShow();
    expect(await bookSeats(db, C, id, boy, ["C1"], NOW)).toHaveLength(1);
  });
  it("does not let the other gender or a closed show hold seats", async () => {
    const id = await openShow();
    expect((await refused(setSeatHolds(db, C, id, girl, ["A1"], NOW))).status).toBe(404);
    expect((await refused(setSeatHolds(db, C, id, boy, ["A1"], START))).code).toBe("CLOSED");
    expect((await refused(setSeatHolds(db, C, id, boy, ["Z9"], NOW))).code).toBe("BAD_SEAT");
  });
});

import { deliverBlockReason as deliverBlock } from "./server";
describe("food is delivered only to someone inside", () => {
  const show = { startsAtMs: 1_000 };
  it("refuses before the show starts, and before the ticket is scanned", () => {
    expect(deliverBlock("USED", show, 500)).toMatch(/not started/);
    expect(deliverBlock("ACTIVE", show, 2_000)).toMatch(/not entered/);
    expect(deliverBlock(undefined, show, 2_000)).toMatch(/not entered/);
  });
  it("allows it once the show has started and the ticket was scanned", () => {
    expect(deliverBlock("USED", show, 1_000)).toBe("");
  });
});

describe("cancelled show and students who left the hostel", () => {
  const ticketsOf = (id: string) => [...store.entries()].filter(([k, v]) => k.includes("/theatreTickets/") && v.showId === id).map(([, v]) => v);
  it("keeps tickets of students who already entered when a show is cancelled half way; the rest become invalid, nothing is deleted", async () => {
    const id = await openShow();
    const [a] = await bookSeats(db, C, id, boy, ["A1"], NOW);
    const [b] = await bookSeats(db, C, id, boy2, ["A2"], NOW);
    await scanTicket(db, C, a.code, id, actor, START + 60_000);
    const r = await setShowStatus(db, C, id, "CANCELLED", START + 3600_000);
    expect(r).toMatchObject({ cancelledTickets: 1, enteredKept: 1 });
    const all = ticketsOf(id);
    expect(all).toHaveLength(2);
    expect(all.find((t) => t.seatId === "A1")?.status).toBe("USED");
    expect(all.find((t) => t.seatId === "A2")?.status).toBe("CANCELLED");
    expect(store.get(`colleges/${C}/theatreShows/${id}`)?.cancelledAtMs).toBe(START + 3600_000);
    expect(b.code).toBeTruthy();
    // Running the cancel again changes nothing for the entered student.
    await setShowStatus(db, C, id, "CANCELLED", START + 3700_000);
    expect(ticketsOf(id).find((t) => t.seatId === "A1")?.status).toBe("USED");
  });
  it("does not let a student who is now a day scholar in", async () => {
    const id = await openShow();
    const [a] = await bookSeats(db, C, id, boy, ["A1"], NOW);
    store.set(`colleges/${C}/students/${boy.id}`, { hosteller: false, gender: "Male" });
    const r = await scanTicket(db, C, a.code, id, actor, START + 60_000);
    expect(r).toMatchObject({ ok: false, code: "NOT_ELIGIBLE" });
  });
  it("refuses food to a student who is no longer a hostel student", async () => {
    const id = await openShow();
    const [a] = await bookSeats(db, C, id, boy, ["A1"], NOW);
    store.set(`colleges/${C}/theatreFoodItems/f1`, { name: "Popcorn", price: 50, available: true });
    expect((await refused(placeFoodOrder(db, C, { ...boy, hosteller: false }, a.id, [{ itemId: "f1", quantity: 1 }], START + 60_000))).code).toBe("NOT_ELIGIBLE");
  });
  it("releases the future tickets of a student who left the hostel", async () => {
    const { releaseIneligibleTickets } = await import("./server");
    const id = await openShow();
    await bookSeats(db, C, id, boy, ["A1", "A2"], NOW);
    expect(await releaseIneligibleTickets(db, C, boy.id, NOW)).toBe(2);
    expect(await countBooked(db, C, id)).toBe(0);
    expect(ticketsOf(id).every((t) => t.status === "CANCELLED")).toBe(true);
  });
  it("cancels food orders of students who did not get in when the show is cancelled; entered students keep theirs", async () => {
    const id = await openShow({ foodAvailable: true });
    const [a] = await bookSeats(db, C, id, boy, ["A1"], NOW);
    const [b] = await bookSeats(db, C, id, boy2, ["A2"], NOW);
    store.set(`colleges/${C}/theatreFoodItems/f1`, { name: "Popcorn", price: 50, available: true });
    const oa = await placeFoodOrder(db, C, boy, a.id, [{ itemId: "f1", quantity: 1 }], START + 1);
    const ob = await placeFoodOrder(db, C, boy2, b.id, [{ itemId: "f1", quantity: 1 }], START + 1);
    await scanTicket(db, C, a.code, id, actor, START + 60_000);
    await setShowStatus(db, C, id, "CANCELLED", START + 3600_000);
    expect(store.get(`colleges/${C}/theatreFoodOrders/${oa.id}`)?.status).toBe("PLACED");
    expect(store.get(`colleges/${C}/theatreFoodOrders/${ob.id}`)?.status).toBe("CANCELLED");
  });
  it("opens food when the show starts, not before", async () => {
    const id = await openShow({ foodAvailable: true });
    const [a] = await bookSeats(db, C, id, boy, ["A1"], NOW);
    store.set(`colleges/${C}/theatreFoodItems/f1`, { name: "Popcorn", price: 50, available: true });
    expect((await refused(placeFoodOrder(db, C, boy, a.id, [{ itemId: "f1", quantity: 1 }], START - 10 * 60_000))).code).toBe("FOOD_CLOSED");
    expect((await placeFoodOrder(db, C, boy, a.id, [{ itemId: "f1", quantity: 1 }], START + 1)).status).toBe("PLACED");
  });
});

