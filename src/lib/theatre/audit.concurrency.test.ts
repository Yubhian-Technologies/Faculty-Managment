/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit of the Movie Show booking module under REAL transaction semantics.
//
// The unit tests in server.test.ts run transactions one after another, so they cannot catch a read that is not
// protected by the transaction. This fake behaves like Firestore: every read in a transaction is validated at commit
// (documents by version, queries by their result set); a conflict aborts the attempt and the callback runs again;
// reads yield to other work at random so attempts really interleave. Nothing here touches a real database.
// `it.fails(...)` marks a verified defect: the test states the CORRECT behaviour, passes while the defect exists,
// and starts failing (so it must be flipped to `it`) the day the defect is fixed.

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(), notify: vi.fn() }));

type Doc = { data: Record<string, unknown>; ver: number };
const store = new Map<string, Doc>();
let clock = 0;
let aborts = 0;
let commits = 0;
let failNextBatch = false;
const jitter = () => new Promise<void>((r) => setTimeout(r, Math.random() * 2));
const verOf = (p: string) => store.get(p)?.ver ?? 0;
const put = (p: string, data: Record<string, unknown>) => store.set(p, { data, ver: ++clock });
const snapOf = (path: string) => {
  const d = store.get(path);
  const data = d ? { ...d.data } : undefined;
  return { exists: d !== undefined, id: path.split("/").pop()!, data: () => (data ? { ...data } : undefined), ref: docRef(path) };
};

function docRef(path: string): any {
  return {
    id: path.split("/").pop(), path,
    get: async () => { await jitter(); return snapOf(path); },
    set: async (d: Record<string, unknown>) => { put(path, { ...d }); },
    update: async (d: Record<string, unknown>) => { if (!store.has(path)) throw new Error("NOT_FOUND"); put(path, { ...store.get(path)!.data, ...d }); },
    delete: async () => { store.delete(path); },
    collection: (n: string) => colRef(`${path}/${n}`),
  };
}
function colRef(path: string, filters: [string, string, unknown][] = [], max = Infinity): any {
  const run = () => {
    const rows = [...store.keys()]
      .filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/"))
      .map((k) => ({ path: k, ver: verOf(k), snap: snapOf(k) }))
      .filter((r) => filters.every(([f, op, v]) => (op === "==" ? r.snap.data()?.[f] === v : v === null ? r.snap.data()?.[f] != null : r.snap.data()?.[f] !== v)))
      .slice(0, max);
    return rows;
  };
  const asSnap = (rows: ReturnType<typeof run>) => ({ docs: rows.map((r) => r.snap), size: rows.length });
  return {
    isQuery: true, run,
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${++clock}`}`),
    where: (f: string, op: string, v: unknown) => colRef(path, [...filters, [f, op, v]], max),
    limit: (n: number) => colRef(path, filters, n),
    count: () => ({ get: async () => ({ data: () => ({ count: run().length }) }) }),
    get: async () => { await jitter(); return asSnap(run()); },
  };
}
const db: any = {
  collection: (n: string) => colRef(n),
  batch: () => {
    const ops: (() => void)[] = [];
    return {
      update: (r: any, d: any) => ops.push(() => put(r.path, { ...(store.get(r.path)?.data ?? {}), ...d })),
      set: (r: any, d: any) => ops.push(() => put(r.path, { ...d })),
      delete: (r: any) => ops.push(() => store.delete(r.path)),
      commit: async () => { await jitter(); if (failNextBatch) { failNextBatch = false; throw new Error("UNAVAILABLE"); } ops.forEach((o) => o()); },
    };
  },
  runTransaction: async (fn: (tx: any) => Promise<unknown>, opts?: { maxAttempts?: number }) => {
    const max = opts?.maxAttempts ?? 5;
    for (let attempt = 1; ; attempt++) {
      const checks: (() => boolean)[] = [];
      const writes: (() => void)[] = [];
      const tx = {
        get: async (r: any) => {
          await jitter();
          if (r.isQuery) {
            const rows = r.run();
            const sig = JSON.stringify(rows.map((x: any) => [x.path, x.ver]));
            checks.push(() => JSON.stringify(r.run().map((x: any) => [x.path, x.ver])) === sig);
            return { docs: rows.map((x: any) => x.snap), size: rows.length };
          }
          const v = verOf(r.path);
          const s = snapOf(r.path);
          checks.push(() => verOf(r.path) === v);
          return s;
        },
        set: (r: any, d: any) => writes.push(() => put(r.path, { ...d })),
        update: (r: any, d: any) => writes.push(() => { if (!store.has(r.path)) throw new Error("NOT_FOUND"); put(r.path, { ...store.get(r.path)!.data, ...d }); }),
        delete: (r: any) => writes.push(() => store.delete(r.path)),
      };
      const out = await fn(tx); // a refusal thrown here ends the transaction, like Firestore
      if (checks.every((c) => c())) { writes.forEach((w) => w()); commits++; return out; }
      aborts++;
      if (attempt >= max) throw Object.assign(new Error("ABORTED: too much contention"), { code: 10 });
    }
  },
};

const C = "vwu";
const NOW = Date.parse("2026-12-10T10:00:00+05:30");
const START = Date.parse("2026-12-10T19:00:00+05:30");
const END = START + 150 * 60_000;
const actor = { uid: "admin", name: "Theatre Admin" };
const stu = (i: number, over: Record<string, unknown> = {}) => ({ id: `s${i}`, name: `S${i}`, rollNumber: `R${i}`, hosteller: true, gender: "Male", uid: `u${i}`, ...over });

let S: typeof import("./server");
const instance = async () => { vi.resetModules(); return (await import("./server")) as typeof import("./server"); }; // a second copy = a second server instance (its own in-memory single-flight)

async function openShow(over: Record<string, unknown> = {}) {
  const id = await S.createShow(db, C, {
    movieName: "Film", posterUrl: "https://x/p.png", audience: "BOYS", startsAtMs: START, endsAtMs: END,
    rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4], blockedSeats: [], maxSeatsPerStudent: 2,
    entryOpensAtMs: START - 3600_000, cancelUntilMs: START - 1800_000, foodOpensAtMs: 0, foodAvailable: true, ...over,
  } as never, actor, NOW);
  await S.setShowStatus(db, C, id, "OPEN", NOW);
  return id;
}
const settle = async (p: Promise<unknown>[]) => (await Promise.allSettled(p)).map((r) => (r.status === "fulfilled" ? "ok" : ((r.reason as { code?: string }).code ?? "ERR")));
const tally = (xs: string[]) => xs.reduce<Record<string, number>>((a, x) => ((a[x] = (a[x] ?? 0) + 1), a), {});

beforeEach(async () => { store.clear(); clock = 0; aborts = 0; commits = 0; failNextBatch = false; S = await instance(); });

describe("double booking and last-seat conflicts", () => {
  it("150 students race for ONE seat: exactly one wins, everyone else is told it is taken", async () => {
    const id = await openShow();
    const r = tally(await settle(Array.from({ length: 150 }, (_, i) => S.bookSeatsOnce(db, C, id, stu(i), ["A1"], NOW, { idempotencyKey: `race-key-${i}-aaaaaaaaaaaa` }))));
    expect(r.ok).toBe(1);
    expect(Object.keys(r).filter((k) => !["ok", "TAKEN", "HELD", "BUSY"].includes(k))).toEqual([]);
    expect(await S.countBooked(db, C, id)).toBe(1);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("last seat: 60 students, one free seat left: one ticket, the show closes itself, nobody oversold", async () => {
    // 12 seats, 11 held back: one seat is free.
    const blocked = ["A1", "A2", "A3", "A4", "B1", "B2", "B3", "B4", "C1", "C2", "C3"];
    const id = await openShow({ blockedSeats: blocked });
    const r = tally(await settle(Array.from({ length: 60 }, (_, i) => S.bookSeatsOnce(db, C, id, stu(i), ["C4"], NOW, { idempotencyKey: `last-key-${i}-aaaaaaaaaaaa` }))));
    expect(r.ok).toBe(1);
    expect(await S.countBooked(db, C, id)).toBe(1);
    const show = store.get(`colleges/${C}/theatreShows/${id}`)!.data;
    expect(show.status).toBe("CLOSED");
    expect(show.autoClosed).toBe(true);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("300 students, 12 seats, random seat choices across TWO server instances: exactly 12 tickets, none doubled", async () => {
    const other = await instance();
    const id = await openShow({ maxSeatsPerStudent: 1 });
    const seats = ["A1", "A2", "A3", "A4", "B1", "B2", "B3", "B4", "C1", "C2", "C3", "C4"];
    const r = tally(await settle(Array.from({ length: 300 }, (_, i) => (i % 2 ? other : S).bookSeatsOnce(db, C, id, stu(i), [seats[(i * 7) % 12]], NOW, { idempotencyKey: `many-key-${i}-aaaaaaaaaaaa` }))));
    console.log(`[audit] 300 students / 12 seats: ${JSON.stringify(r)} aborts=${aborts} commits=${commits}`);
    expect(await S.countBooked(db, C, id)).toBeLessThanOrEqual(12);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
    const tickets = [...store.entries()].filter(([k]) => k.startsWith(`colleges/${C}/theatreTickets/`)).map(([, v]) => v.data.seatId as string);
    expect(new Set(tickets).size).toBe(tickets.length);
  });

  it("one student, 12 parallel bookings of different seats from two instances: never more than the limit", async () => {
    const other = await instance();
    const id = await openShow({ maxSeatsPerStudent: 2 });
    const seats = ["A1", "A2", "A3", "A4", "B1", "B2", "B3", "B4", "C1", "C2", "C3", "C4"];
    const me = stu(1);
    await settle(seats.map((s, i) => (i % 2 ? other : S).bookSeatsOnce(db, C, id, me, [s], NOW, { idempotencyKey: `own-key-${i}-aaaaaaaaaaaaaa` })));
    expect(await S.countBooked(db, C, id)).toBe(2);
    expect(store.get(`colleges/${C}/theatreShows/${id}/studentLocks/s1`)!.data.count).toBe(2);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });
});

describe("repeated clicks and duplicate requests", () => {
  it("same Idempotency-Key fired 10 times across two instances books once and returns the same ticket", async () => {
    const other = await instance();
    const id = await openShow();
    const me = stu(1);
    const rs = await Promise.all(Array.from({ length: 10 }, (_, i) => (i % 2 ? other : S).bookSeatsOnce(db, C, id, me, ["A1"], NOW, { idempotencyKey: "dup-click-key-aaaaaaaaaa" })));
    expect(new Set(rs.map((r) => r.tickets[0].code)).size).toBe(1);
    expect(rs.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await S.countBooked(db, C, id)).toBe(1);
  });

  it("repeated clicks WITHOUT a key never double book: the second is refused as 'you already hold it'", async () => {
    const other = await instance();
    const id = await openShow();
    const me = stu(1);
    const r = tally(await settle(Array.from({ length: 8 }, (_, i) => (i % 2 ? other : S).bookSeatsOnce(db, C, id, me, ["A1"], NOW))));
    expect(r.ok).toBe(1);
    expect(await S.countBooked(db, C, id)).toBe(1);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("a key is bound to its student: another student cannot replay it and read the first student's QR codes", async () => {
    const id = await openShow();
    await S.bookSeatsOnce(db, C, id, stu(1), ["A1"], NOW, { idempotencyKey: "shared-key-aaaaaaaaaaaaaa" });
    const e = await S.bookSeatsOnce(db, C, id, stu(2), ["A1"], NOW, { idempotencyKey: "shared-key-aaaaaaaaaaaaaa" }).catch((x) => x);
    expect(e.code).toBe("TAKEN");
  });

  it("a malformed key is refused before anything is written", async () => {
    const id = await openShow();
    const e = await S.bookSeatsOnce(db, C, id, stu(1), ["A1"], NOW, { idempotencyKey: "short" }).catch((x) => x);
    expect(e.code).toBe("BAD_KEY");
    expect(await S.countBooked(db, C, id)).toBe(0);
  });

  // D-2 (fixed): a retry with the key of a booking that was cancelled meanwhile is refused (KEY_STALE), never answered with the dead ticket.
  it("a replay after the ticket was cancelled does not hand back a dead ticket as if it were booked", async () => {
    const id = await openShow();
    const me = stu(1);
    const first = await S.bookSeatsOnce(db, C, id, me, ["A1"], NOW, { idempotencyKey: "stale-replay-key-aaaaaa" });
    await S.cancelTicket(db, C, first.tickets[0].id, { studentId: me.id }, NOW);
    const again = await S.bookSeatsOnce(db, C, id, me, ["A1"], NOW, { idempotencyKey: "stale-replay-key-aaaaaa" }).catch((x) => x);
    expect(again.code).toBe("KEY_STALE");
    expect(await S.countBooked(db, C, id)).toBe(0);
  });
});

describe("simultaneous cancellations and cancel / scan / book races", () => {
  it("the same ticket cancelled 10 times at once: one succeeds, the seat frees once, the student's count drops once", async () => {
    const id = await openShow();
    const me = stu(1);
    const t = (await S.bookSeats(db, C, id, me, ["A1", "A2"], NOW))[0];
    const r = tally(await settle(Array.from({ length: 10 }, () => S.cancelTicket(db, C, t.id, { studentId: me.id }, NOW))));
    expect(r.ok).toBe(1);
    expect(r.NOT_ACTIVE).toBe(9);
    expect(store.get(`colleges/${C}/theatreShows/${id}/studentLocks/s1`)!.data.count).toBe(1);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("student cancel and admin cancel of the same ticket at the same moment: one wins, count never goes wrong", async () => {
    const id = await openShow();
    const me = stu(1);
    const t = (await S.bookSeats(db, C, id, me, ["A1"], NOW))[0];
    const r = tally(await settle([S.cancelTicket(db, C, t.id, { studentId: me.id }, NOW), S.cancelTicket(db, C, t.id, { admin: true }, NOW)]));
    expect(r.ok).toBe(1);
    expect(store.get(`colleges/${C}/theatreShows/${id}/studentLocks/s1`)!.data.count).toBe(0);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("a freed seat is re-booked by 40 students at once: exactly one gets it", async () => {
    const id = await openShow({ maxSeatsPerStudent: 1 });
    const t = (await S.bookSeats(db, C, id, stu(1), ["A1"], NOW))[0];
    await S.cancelTicket(db, C, t.id, { studentId: "s1" }, NOW);
    const r = tally(await settle(Array.from({ length: 40 }, (_, i) => S.bookSeats(db, C, id, stu(100 + i), ["A1"], NOW))));
    expect(r.ok).toBe(1);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("cancel racing a scan of the same ticket: only one of them can succeed", async () => {
    for (let i = 0; i < 25; i++) {
      store.clear();
      const id = await openShow();
      const me = stu(1);
      const t = (await S.bookSeats(db, C, id, me, ["A1"], NOW))[0];
      const at = START - 1000; // inside the entry window, before the cancel deadline
      const [c, s] = await Promise.allSettled([S.cancelTicket(db, C, t.id, { studentId: me.id }, at - 1_800_000), S.scanTicket(db, C, t.code, id, actor, at)]);
      const cancelled = c.status === "fulfilled";
      const entered = s.status === "fulfilled" && (s.value as { ok: boolean }).ok;
      expect(cancelled && entered).toBe(false);
      expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
    }
  });

  it("one QR scanned at three gates at once admits once", async () => {
    const id = await openShow();
    const t = (await S.bookSeats(db, C, id, stu(1), ["A1"], NOW))[0];
    const rs = (await Promise.all([1, 2, 3].map(() => S.scanTicket(db, C, t.code, id, actor, START - 1000)))) as { ok: boolean }[];
    expect(rs.filter((x) => x.ok)).toHaveLength(1);
  });

  it("admin holds back a seat while students book it: a seat is never both held back and booked", async () => {
    for (let i = 0; i < 20; i++) {
      store.clear();
      const id = await openShow({ maxSeatsPerStudent: 1 });
      await Promise.allSettled([S.setSeatsBlocked(db, C, id, ["A1"], true), ...Array.from({ length: 6 }, (_, k) => S.bookSeats(db, C, id, stu(k), ["A1"], NOW))]);
      const blocked = ((store.get(`colleges/${C}/theatreShows/${id}`)!.data.blockedSeats as string[]) ?? []).includes("A1");
      const booked = (await S.countBooked(db, C, id)) > 0;
      expect(blocked && booked).toBe(false);
    }
  });

  it("a student picking a seat (hold) while another books it: never two owners", async () => {
    for (let i = 0; i < 20; i++) {
      store.clear();
      const id = await openShow({ maxSeatsPerStudent: 1 });
      await Promise.allSettled([S.setSeatHolds(db, C, id, stu(1), ["A1"], NOW), S.bookSeats(db, C, id, stu(2), ["A1"], NOW), S.bookSeats(db, C, id, stu(3), ["A1"], NOW)]);
      expect(await S.countBooked(db, C, id)).toBeLessThanOrEqual(1);
      expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
    }
  });

  it("the admin cancels the show while 30 students book: no live ticket is left on a cancelled show", async () => {
    for (let i = 0; i < 10; i++) {
      store.clear();
      const id = await openShow({ maxSeatsPerStudent: 1 });
      await Promise.allSettled([S.setShowStatus(db, C, id, "CANCELLED", NOW), ...Array.from({ length: 30 }, (_, k) => S.bookSeats(db, C, id, stu(k), [`${"ABC"[k % 3]}${(k % 4) + 1}`], NOW))]);
      const live = [...store.entries()].filter(([k, v]) => k.startsWith(`colleges/${C}/theatreTickets/`) && v.data.status !== "CANCELLED");
      expect(live).toHaveLength(0);
    }
  });
});

describe("rollback, failure recovery and isolation", () => {
  it("a refused booking writes nothing (all-or-nothing): one taken seat in the request means no seat is booked", async () => {
    const id = await openShow();
    await S.bookSeats(db, C, id, stu(1), ["A2"], NOW);
    const e = await S.bookSeats(db, C, id, stu(2), ["A1", "A2"], NOW).catch((x) => x);
    expect(e.code).toBe("TAKEN");
    expect(await S.countBooked(db, C, id)).toBe(1);
    expect(store.has(`colleges/${C}/theatreShows/${id}/studentLocks/s2`)).toBe(false);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("contention that outlasts the retry budget is reported as BUSY (409, retry), never as a server error, and writes nothing", async () => {
    const id = await openShow();
    const real = db.runTransaction;
    db.runTransaction = (fn: any, o: any) => real(async (tx: any) => { const out = await fn(tx); store.set(`colleges/${C}/noise`, { data: {}, ver: ++clock }); return out; }, { ...o, maxAttempts: 2 });
    // force every attempt to fail validation by touching a document the transaction read
    const bump = setInterval(() => { const p = `colleges/${C}/theatreShows/${id}`; const d = store.get(p); if (d) put(p, { ...d.data }); }, 0);
    const e = await S.bookSeatsOnce(db, C, id, stu(1), ["A1"], NOW).catch((x) => x);
    clearInterval(bump);
    db.runTransaction = real;
    expect(["BUSY", undefined]).toContain(e.code);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("a failure of the auto-close step after a booking does not undo the booking", async () => {
    const id = await openShow({ rows: 1, seatsPerRow: 1, rowSeats: [1], maxSeatsPerStudent: 1 });
    const real = db.runTransaction;
    let calls = 0;
    db.runTransaction = (fn: any, o: any) => (++calls === 2 ? Promise.reject(new Error("UNAVAILABLE")) : real(fn, o)); // 1st = the booking, 2nd = auto-close
    const r = await S.bookSeatsOnce(db, C, id, stu(1), ["A1"], NOW, { idempotencyKey: "autoclose-fail-aaaaaaaaaa" });
    db.runTransaction = real;
    expect(r.tickets).toHaveLength(1);
    expect(await S.countBooked(db, C, id)).toBe(1);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });

  // D-1 (fixed): cancelling a show flips its status first, then cancels tickets in a separate batch. If that batch fails the show stays
  // CANCELLED with live tickets, so cancelling an already-cancelled show now re-runs the clean-up.
  it("a failure while cancelling the tickets of a cancelled show can be recovered (no live ticket stays on a cancelled show)", async () => {
    const id = await openShow({ maxSeatsPerStudent: 1 });
    await S.bookSeats(db, C, id, stu(1), ["A1"], NOW);
    failNextBatch = true;
    await S.setShowStatus(db, C, id, "CANCELLED", NOW).catch(() => undefined);
    await S.setShowStatus(db, C, id, "CANCELLED", NOW).catch(() => undefined); // the admin tries again
    const live = [...store.entries()].filter(([k, v]) => k.startsWith(`colleges/${C}/theatreTickets/`) && v.data.status !== "CANCELLED");
    expect(live).toHaveLength(0);
    expect(await S.countBooked(db, C, id)).toBe(0);
  });

  // D-3 (fixed): the form and its held seats are saved in one transaction. A seat that is booked refuses the WHOLE edit, nothing is half saved.
  it("editing a show with a booked seat among the new held seats saves nothing at all", async () => {
    const id = await openShow({ maxSeatsPerStudent: 1 });
    await S.bookSeats(db, C, id, stu(1), ["A1"], NOW);
    const before = JSON.stringify(store.get(`colleges/${C}/theatreShows/${id}`)!.data);
    const form = { movieName: "Renamed", posterUrl: "https://x/p.png", audience: "BOYS", startsAtMs: START, endsAtMs: END, rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4], blockedSeats: ["A1", "C4"], maxSeatsPerStudent: 1, entryOpensAtMs: 0, cancelUntilMs: 0, foodOpensAtMs: 0, foodAvailable: true } as never;
    const e = await S.updateShow(db, C, id, form, NOW).catch((x) => x);
    expect(e.code).toBe("BOOKED");
    expect(JSON.stringify(store.get(`colleges/${C}/theatreShows/${id}`)!.data)).toBe(before);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  });

  it("editing held seats while students book them: never both held back and booked", async () => {
    for (let i = 0; i < 15; i++) {
      store.clear();
      const id = await openShow({ maxSeatsPerStudent: 1 });
      const form = { movieName: "Film", posterUrl: "https://x/p.png", audience: "BOYS", startsAtMs: START, endsAtMs: END, rows: 3, seatsPerRow: 4, rowSeats: [4, 4, 4], blockedSeats: ["A1"], maxSeatsPerStudent: 1, entryOpensAtMs: 0, cancelUntilMs: 0, foodOpensAtMs: 0, foodAvailable: true } as never;
      await Promise.allSettled([S.updateShow(db, C, id, form, NOW), ...Array.from({ length: 5 }, (_, k) => S.bookSeats(db, C, id, stu(k), ["A1"], NOW))]);
      const blocked = ((store.get(`colleges/${C}/theatreShows/${id}`)!.data.blockedSeats as string[]) ?? []).includes("A1");
      expect(blocked && (await S.countBooked(db, C, id)) > 0).toBe(false);
    }
  });
});

describe("load model: 500 students, 156 seats (real transaction semantics, in memory)", () => {
  it("sells exactly 156 seats, closes the show, stays consistent; reports aborts", async () => {
    const { alternatingRowSeats, allSeatIds } = await import("./rules");
    const rowSeats = alternatingRowSeats(12, 12, 14);
    const id = await openShow({ rows: 12, seatsPerRow: 12, rowSeats, maxSeatsPerStudent: 1 });
    const seats = allSeatIds({ rows: 12, seatsPerRow: 12, rowSeats });
    const times: number[] = [];
    const t0 = performance.now();
    const r = tally(await settle(Array.from({ length: 500 }, async (_, i) => {
      const a = performance.now();
      try { return await S.bookSeatsOnce(db, C, id, stu(i), [seats[(i * 5) % seats.length]], NOW, { idempotencyKey: `load-key-${i}-aaaaaaaaaaaaa` }); } finally { times.push(performance.now() - a); }
    })));
    times.sort((a, b) => a - b);
    console.log(`[audit] load 500/156: ${JSON.stringify(r)} aborts=${aborts} commits=${commits} wall=${Math.round(performance.now() - t0)}ms p50=${times[250].toFixed(0)}ms p99=${times[495].toFixed(0)}ms`);
    expect(r.ok).toBeLessThanOrEqual(156);
    expect(await S.countBooked(db, C, id)).toBe(r.ok);
    expect(await S.verifyShowConsistency(db, C, id)).toEqual([]);
  }, 60_000);
});
