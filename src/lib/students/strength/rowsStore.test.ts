import { describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { ROWS_PER_CHUNK, loadStoredRows, markStrengthRowsStale, storeRows } from "./rowsStore";
import type { StrengthRow } from "./types";

vi.mock("firebase-admin/firestore", () => ({ FieldValue: { increment: (n: number) => ({ __inc: n }) } }));

type Doc = Record<string, unknown>;
function fakeDb() {
  const docs = new Map<string, Doc>();
  const merge = (cur: Doc | undefined, data: Doc): Doc => {
    const out: Doc = { ...(cur ?? {}) };
    for (const [k, v] of Object.entries(data)) {
      const inc = (v as { __inc?: number } | null)?.__inc;
      out[k] = inc !== undefined ? Number(out[k] ?? 0) + inc : v;
    }
    return out;
  };
  const ref = (id: string) => ({
    id,
    get: async () => ({ exists: docs.has(id), data: () => docs.get(id) }),
    set: async (data: Doc) => { docs.set(id, merge(docs.get(id), data)); },
  });
  const db = {
    collection: () => ({ doc: () => ({ collection: () => ({ doc: (id: string) => ref(id) }) }) }),
    runTransaction: async (fn: (tx: unknown) => Promise<boolean>) =>
      fn({ get: (r: { get: () => Promise<unknown> }) => r.get(), set: (r: { id: string }, data: Doc) => { docs.set(r.id, merge(docs.get(r.id), data)); } }),
  } as unknown as Firestore;
  return { db, docs };
}

const rows = (n: number): StrengthRow[] => Array.from({ length: n }, (_, i) => ({ id: `s${i}`, name: `N${i}`, rollNumber: `R${i}`, department: "CSE", course: "B.Tech", year: 1 + (i % 4), section: i % 2 ? "A" : undefined, status: "REGULAR" }));
const AGE = 30 * 60_000;

describe("stored student rows", () => {
  it("round-trips every field and keeps missing fields missing", async () => {
    const { db } = fakeDb();
    const input = rows(5);
    expect(await storeRows(db, "c1", 0, input)).toBe(true);
    const out = await loadStoredRows(db, "c1", { maxAgeMs: AGE });
    expect(out.rows).toEqual(input);
    expect("section" in (out.rows![0])).toBe(true); // undefined, not null
    expect(out.rows![0].section).toBeUndefined();
  });

  it("splits a big college into chunks and reads them all back in order", async () => {
    const { db, docs } = fakeDb();
    const input = rows(ROWS_PER_CHUNK * 2 + 7);
    await storeRows(db, "c1", 0, input);
    expect([...docs.keys()].filter((k) => k.startsWith("strengthRows_")).length).toBe(3);
    expect((await loadStoredRows(db, "c1", { maxAgeMs: AGE })).rows).toEqual(input);
  });

  it("a student change makes the copy out of date until the next scan is saved", async () => {
    const { db } = fakeDb();
    await storeRows(db, "c1", 0, rows(3));
    await markStrengthRowsStale(db, "c1");
    const after = await loadStoredRows(db, "c1", { maxAgeMs: AGE });
    expect(after.rows).toBeNull();
    expect(await storeRows(db, "c1", after.version, rows(4))).toBe(true);
    expect((await loadStoredRows(db, "c1", { maxAgeMs: AGE })).rows).toHaveLength(4);
  });

  it("a scan that raced a student change is not saved as current", async () => {
    const { db } = fakeDb();
    const seen = await loadStoredRows(db, "c1", { maxAgeMs: AGE });
    await markStrengthRowsStale(db, "c1");
    expect(await storeRows(db, "c1", seen.version, rows(3))).toBe(false);
  });

  it("a copy older than the age limit is not used", async () => {
    const { db } = fakeDb();
    const now = Date.now();
    await storeRows(db, "c1", 0, rows(3), now);
    expect((await loadStoredRows(db, "c1", { maxAgeMs: AGE, now: now + 1000 })).rows).toHaveLength(3);
    expect((await loadStoredRows(db, "c1", { maxAgeMs: AGE, now: now + AGE + 1000 })).rows).toBeNull();
  });

  it("the Strength page can skip the copy but still learn the version", async () => {
    const { db } = fakeDb();
    await storeRows(db, "c1", 0, rows(3));
    await markStrengthRowsStale(db, "c1");
    const r = await loadStoredRows(db, "c1", { maxAgeMs: AGE, useCopy: false });
    expect(r.rows).toBeNull();
    expect(r.version).toBe(1);
  });
});
