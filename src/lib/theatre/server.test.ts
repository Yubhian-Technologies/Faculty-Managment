/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(), notify: vi.fn() }));

const { allowEntry, bookSeats, cancelTicket, createShow, placeFoodOrder, scanTicket, setSeatsBlocked, setShowStatus, updateShow } = await import("./server");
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
function colRef(path: string, filters: [string, string, unknown][] = []): any {
  return {
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${++auto}`}`),
    add: async (d: Record<string, unknown>) => { const r = docRef(`${path}/auto${++auto}`); await r.set(d); return r; },
    where: (f: string, op: string, v: unknown) => colRef(path, [...filters, [f, op, v]]),
    get: async () => ({
      docs: [...store.keys()]
        .filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/"))
        .map((k) => snap(k))
        .filter((s) => filters.every(([f, op, v]) => (op === "==" ? s.data()?.[f] === v : s.data()?.[f] !== v))),
    }),
  };
}
const db: any = {
  collection: (n: string) => colRef(n),
  batch: () => { const ops: (() => void)[] = []; return { update: (r: any, d: any) => ops.push(() => store.set(r.path, { ...store.get(r.path), ...d })), set: (r: any, d: any) => ops.push(() => store.set(r.path, d)), delete: (r: any) => ops.push(() => store.delete(r.path)), commit: async () => ops.forEach((o) => o()) }; },
  runTransaction: async (fn: (tx: any) => Promise<unknown>) => {
    const writes: (() => void)[] = [];
    const tx = {
      get: async (r: any) => snap(r.path),
      set: (r: any, d: any) => writes.push(() => store.set(r.path, { ...d })),
      update: (r: any, d: any) => writes.push(() => store.set(r.path, { ...store.get(r.path), ...d })),
    };
    const out = await fn(tx);
    writes.forEach((w) => w());
    return out;
  },
};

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
    expect(store.get(`colleges/${C}/theatreShows/${id}`)?.bookedCount).toBe(2);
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
    expect(store.get(`colleges/${C}/theatreShows/${id}`)?.bookedCount).toBe(1);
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
    expect(await scanTicket(db, C, t.code, a, actor, START)).toMatchObject({ ok: false, code: "USED" });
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
    expect(showOf(id)).toMatchObject({ status: "OPEN", autoClosed: false, bookedCount: 1 });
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
    expect(e.message).toContain("food ordering opens time");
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
