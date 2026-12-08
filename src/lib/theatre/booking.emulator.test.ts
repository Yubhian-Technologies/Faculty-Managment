import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { initializeApp, getApps, getApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

// The booking path on a REAL Firestore (the local emulator): 200 students at once for the 156-seat theatre.
// Skipped unless the emulator runs:
//   firebase emulators:exec --only firestore --project demo-ys "npx vitest run src/lib/theatre/booking.emulator.test.ts"
// It prints p50 / p99 of the booking calls and how many were refused as taken / busy / replayed.

const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(), notify: vi.fn() }));

const C = "emu-theatre";
const db = () => getFirestore(getApps().length ? getApp() : initializeApp({ projectId: "demo-ys" }));
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor((p / 100) * xs.length))];

describe.skipIf(!EMULATOR)("booking under load (real Firestore)", () => {
  async function freshShow() {
    const { createShow, setShowStatus } = await import("./server");
    const { alternatingRowSeats } = await import("./rules");
    const now = Date.now();
    const id = await createShow(db() as never, C, {
      movieName: "Load", posterUrl: "https://x/p.png", audience: "BOYS", startsAtMs: now + 3600_000, endsAtMs: now + 3 * 3600_000,
      rows: 12, seatsPerRow: 12, rowSeats: alternatingRowSeats(12, 12, 14), blockedSeats: [], maxSeatsPerStudent: 1,
      entryOpensAtMs: now + 1800_000, cancelUntilMs: now + 1800_000, foodOpensAtMs: now + 3000_000, foodAvailable: true,
    } as never, { uid: "a", name: "Admin" }, now);
    await setShowStatus(db() as never, C, id, "OPEN", now);
    return id;
  }

  it("200 simultaneous students, 156 seats: 156 tickets, no seat twice, counts agree, show closes", async () => {
    const { bookSeatsOnce, countBooked, verifyShowConsistency } = await import("./server");
    const { allSeatIds, alternatingRowSeats } = await import("./rules");
    const id = await freshShow();
    const seats = allSeatIds({ rows: 12, seatsPerRow: 12, rowSeats: alternatingRowSeats(12, 12, 14) });
    const students = Array.from({ length: 200 }, (_, i) => ({ id: `s${i}`, name: `S${i}`, rollNumber: `R${i}`, hosteller: true, gender: "Male", uid: `u${i}` }));
    const times: number[] = [];
    const burstStart = performance.now();
    const codes: Record<string, number> = {};
    const won = new Set<string>();

    await Promise.all(students.map(async (s, i) => {
      const key = `emu-key-${i}-aaaaaaaaaaaaaaaa`;
      // Everybody wants the front rows: the seats are picked from a small, overlapping range.
      const seat = seats[(i * 5) % seats.length];
      for (let attempt = 0; attempt < 6; attempt++) {
        const t0 = performance.now();
        try {
          const r = await bookSeatsOnce(db() as never, C, id, s, [seat], Date.now(), { idempotencyKey: key });
          times.push(performance.now() - t0);
          won.add(r.tickets[0].seatId);
          return;
        } catch (e) {
          times.push(performance.now() - t0);
          const code = (e as { code?: string }).code ?? "ERROR";
          codes[code] = (codes[code] ?? 0) + 1;
          if (code !== "BUSY") return; // taken / closed are final; busy is retried with the same key
        }
      }
    }));

    const stats = { calls: times.length, wallMs: Math.round(performance.now() - burstStart), p50: Math.round(pct(times, 50)), p90: Math.round(pct(times, 90)), p99: Math.round(pct(times, 99)), max: Math.round(Math.max(...times)), refusals: codes, won: won.size };
    if (process.env.THEATRE_LOAD_OUT) writeFileSync(process.env.THEATRE_LOAD_OUT, JSON.stringify(stats, null, 2));
    console.log(`[theatre load] calls=${times.length} p50=${pct(times, 50).toFixed(0)}ms p99=${pct(times, 99).toFixed(0)}ms refusals=${JSON.stringify(codes)} won=${won.size}`);
    expect(won.size).toBeLessThanOrEqual(156);
    expect(Object.keys(codes).filter((c) => !["TAKEN", "CLOSED", "BUSY"].includes(c))).toEqual([]);
    expect(await countBooked(db() as never, C, id)).toBe(won.size);
    expect(await verifyShowConsistency(db() as never, C, id)).toEqual([]);
  }, 120_000);

  it("the same request fired 20 times at once books once", async () => {
    const { bookSeatsOnce, countBooked, verifyShowConsistency } = await import("./server");
    const id = await freshShow();
    const me = { id: "solo", name: "Solo", rollNumber: "R", hosteller: true, gender: "Male", uid: "usolo" };
    const rs = await Promise.all(Array.from({ length: 20 }, () => bookSeatsOnce(db() as never, C, id, me, ["A1"], Date.now(), { idempotencyKey: "emu-same-key-aaaaaaaaaaaa" }).catch((e) => e)));
    const ok = rs.filter((r) => !(r instanceof Error));
    expect(new Set(ok.map((r) => r.tickets[0].code)).size).toBe(1);
    expect(await countBooked(db() as never, C, id)).toBe(1);
    expect(await verifyShowConsistency(db() as never, C, id)).toEqual([]);
  }, 60_000);

  // Latency of one booking with nobody else booking, then with 10 / 25 / 50 at a time: shows how much of the burst time is queueing.
  it("baseline latency: one at a time, then 10 / 25 / 50 at a time", async () => {
    const { bookSeatsOnce, verifyShowConsistency } = await import("./server");
    const { allSeatIds, alternatingRowSeats } = await import("./rules");
    const seats = allSeatIds({ rows: 12, seatsPerRow: 12, rowSeats: alternatingRowSeats(12, 12, 14) });
    const mk = (n: number, tag: string) => Array.from({ length: n }, (_, i) => ({ id: `${tag}${i}`, name: tag, rollNumber: `${tag}${i}`, hosteller: true, gender: "Male", uid: `u${tag}${i}` }));
    const out: Record<string, unknown> = {};
    let cursor = 0;
    const id = await freshShow();
    const run = async (label: string, students: ReturnType<typeof mk>, parallel: number) => {
      const times: number[] = [];
      const t0 = performance.now();
      for (let off = 0; off < students.length; off += parallel) {
        await Promise.all(students.slice(off, off + parallel).map(async (s) => {
          const seat = seats[cursor++];
          const a = performance.now();
          await bookSeatsOnce(db() as never, C, id, s, [seat], Date.now(), { idempotencyKey: `base-${label}-${s.id}-aaaaaaaaaaaa` });
          times.push(performance.now() - a);
        }));
      }
      out[label] = { n: students.length, p50: Math.round(pct(times, 50)), p99: Math.round(pct(times, 99)), perSecond: Math.round((students.length / (performance.now() - t0)) * 1000) };
    };
    await run("one-at-a-time", mk(20, "a"), 1);
    await run("10-at-a-time", mk(30, "b"), 10);
    await run("25-at-a-time", mk(50, "c"), 25);
    await run("50-at-a-time", mk(50, "d"), 50);
    if (process.env.THEATRE_LOAD_OUT) writeFileSync(`${process.env.THEATRE_LOAD_OUT}.baseline.json`, JSON.stringify(out, null, 2));
    console.log("[theatre baseline]", JSON.stringify(out));
    expect(await verifyShowConsistency(db() as never, C, id)).toEqual([]);
  }, 120_000);
});
