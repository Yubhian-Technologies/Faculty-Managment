import type { Firestore } from "firebase-admin/firestore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Identifiers } from "./duplicateWarning";
import { chunkOf, keyLookupMode, recordsByDoiKey, recordsByIdentityKeys } from "./duplicateLookup";
import {
  collegePublications, duplicateRefusalForSave, duplicateWarningsForSave, invalidateCollegePublications, publicationDoiCheck,
  recordedForImport, withRepeatWarnings,
} from "./duplicateWarningServer";
import { keyFields, keysOfStored } from "./identityKeys";

// An in-memory Firestore for the one collection these functions touch. It counts the documents each read returns
// (what Firestore bills) and returns a FILTERED query's results in reverse id order - the worst case - so a test
// only passes if the code does not depend on the order a keyed query happens to answer in.
type Data = Record<string, unknown>;
function fakeDb(docs: { id: string; data: Data }[]) {
  const state = { reads: 0, queries: [] as string[], failQueries: false };
  type Filter = { field: string; op: string; value: unknown };
  const run = (filters: Filter[]) => {
    state.queries.push(filters.map((f) => `${f.field} ${f.op} ${Array.isArray(f.value) ? `[${f.value.length}]` : String(f.value)}`).join(" & ") || "(all)");
    if (state.failQueries && filters.length > 0) throw new Error("index unavailable");
    let out = docs.filter((d) => filters.every((f) => (f.op === "==" ? d.data[f.field] === f.value : f.op === "in" ? (f.value as unknown[]).includes(d.data[f.field]) : false)));
    out = [...out].sort((a, b) => (a.id < b.id ? -1 : 1));
    if (filters.length > 0) out.reverse();
    state.reads += out.length;
    return { docs: out.map((d) => ({ id: d.id, data: () => d.data })), size: out.length };
  };
  const query = (filters: Filter[]): unknown => ({
    where: (field: string, op: string, value: unknown) => query([...filters, { field, op, value }]),
    get: async () => run(filters),
  });
  const collection = {
    ...(query([]) as object),
    doc: (id: string) => ({
      get: async () => {
        const d = docs.find((x) => x.id === id);
        state.reads += 1;
        return { exists: !!d, id, data: () => d?.data };
      },
    }),
  };
  const db = { collection: () => ({ doc: () => ({ collection: () => collection }) }) } as unknown as Firestore;
  return { db, state };
}

// A college built the way the writers store records: details + the keys keyFields(keysOfStored()) adds.
function rng(seed: number) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; }; }
const TYPES = ["JOURNAL", "CONFERENCE", "BOOK_CHAPTER", "TEXT_BOOK", undefined];
function seedCollege(seed: number, size: number, opts: { keyed?: boolean } = {}) {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  return Array.from({ length: size }, (_, i) => {
    const details = {
      type: pick(TYPES), title: `Paper ${i}`,
      doi: r() < 0.9 ? pick(["10.1000/a", "https://doi.org/10.1000/A", "10.1000/b", "doi: 10.1000/c", "10.2000/d", "10.2000/e", "10.2000/f"]) : undefined,
      isbnNumber: pick(["9780306406157", "978-0-306-40615-7", "9781402894626", ""]),
      issnNumber: pick(["1111-2222", "11112222", "3333-4444", "5555-6666", ""]),
    };
    const uid = pick(["u1", "u2", "u3"]);
    const data: Data = {
      uid, title: details.title, ownerName: `Owner ${uid}`, status: pick(["APPROVED", "PENDING", "PENDING", "REJECTED", "COORDINATOR_REVIEW"]),
      internalAuthorUids: r() < 0.3 ? ["u9"] : [], details,
    };
    if (opts.keyed !== false) Object.assign(data, keyFields(keysOfStored(data as never)));
    return { id: `p${String(i).padStart(3, "0")}`, data };
  });
}

const MODES = ["off", "on"] as const;
let college = 0;
const collegeId = () => `c${++college}`; // a fresh id per check: the per-instance cache never leaks between tests

beforeEach(() => { vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", ""); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("keyLookupMode", () => {
  it("is off unless set, and only on / shadow turn the lookup on", () => {
    expect(keyLookupMode(undefined)).toBe("off");
    expect(keyLookupMode("")).toBe("off");
    expect(keyLookupMode("maybe")).toBe("off");
    expect(keyLookupMode("on")).toBe("on");
    expect(keyLookupMode(" Shadow ")).toBe("shadow");
  });
});

describe("recordsByIdentityKeys / recordsByDoiKey", () => {
  it("asks once per 30 distinct keys, each key once, and returns each record once", async () => {
    const docs = Array.from({ length: 70 }, (_, i) => ({ id: `d${String(i).padStart(2, "0")}`, data: { uid: "u", identityKey: `K${i % 65}`, details: {} } }));
    const { db, state } = fakeDb(docs);
    const keys = [...Array.from({ length: 65 }, (_, i) => `K${i}`), "K0", "K1", ""]; // 65 distinct + repeats + a blank
    const found = await recordsByIdentityKeys(db, "c", keys);
    expect(state.queries.filter((q) => q.startsWith("identityKey in")).length).toBe(3); // 30 + 30 + 5
    expect(new Set(found.map((r) => r.id)).size).toBe(found.length);
    expect(found.length).toBe(70);
  });

  it("one key is a plain equality; no key reads nothing", async () => {
    const { db, state } = fakeDb([{ id: "a", data: { identityKey: "K", details: {} } }]);
    expect((await recordsByIdentityKeys(db, "c", ["K"])).map((r) => r.id)).toEqual(["a"]);
    expect(state.queries).toEqual(["identityKey == K"]);
    state.queries.length = 0;
    expect(await recordsByIdentityKeys(db, "c", [])).toEqual([]);
    expect(state.queries).toEqual([]);
  });

  it("leaves a REJECTED record out, as the whole-college read does", async () => {
    const { db } = fakeDb([
      { id: "ok", data: { doiKey: "10.1/x", status: "PENDING", details: {} } },
      { id: "no", data: { doiKey: "10.1/x", status: "REJECTED", details: {} } },
    ]);
    expect((await recordsByDoiKey(db, "c", "10.1/x")).map((r) => r.id)).toEqual(["ok"]);
  });
});

describe("every check answers the same whether it scans the college or looks the keys up", () => {
  const incomings = (docs: { data: Data }[]) => docs.slice(0, 30).map((d) => d.data.details as Identifiers);

  async function withMode<T>(mode: string, fn: () => Promise<T>): Promise<T> {
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", mode);
    try { return await fn(); } finally { vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", ""); }
  }

  it("save refusal and save warnings (new record, and an edit with a previous identity)", async () => {
    for (let seed = 1; seed <= 12; seed++) {
      const docs = seedCollege(seed, 80);
      const { db } = fakeDb(docs);
      const c = collegeId();
      for (const [i, incoming] of incomings(docs).entries()) {
        const previous = i % 3 === 0 ? docs[(i + 5) % docs.length].data.details as Identifiers : undefined;
        const excludeId = i % 4 === 0 ? docs[i].id : undefined;
        const results = await Promise.all(MODES.map((m) => withMode(m, async () => [
          await duplicateRefusalForSave(db, c, "u1", incoming, previous, { excludeId }),
          await duplicateWarningsForSave(db, c, "u2", incoming as never, { excludeId }),
        ])));
        expect(results[1]).toEqual(results[0]);
      }
    }
  });

  it("the warnings added to a list", async () => {
    for (let seed = 20; seed <= 30; seed++) {
      const docs = seedCollege(seed, 90);
      const { db } = fakeDb(docs);
      const listed = docs.filter((_, i) => i % 7 === 0).map((d) => ({ id: d.id, ...d.data }));
      const outcome = await Promise.all(MODES.map((m) => withMode(m, async () => { const c = collegeId(); return withRepeatWarnings(db, c, listed); })));
      expect(outcome[1]).toEqual(outcome[0]);
    }
  });

  it("the DOI check, with and without a record being edited", async () => {
    for (let seed = 40; seed <= 50; seed++) {
      const docs = seedCollege(seed, 80);
      const { db } = fakeDb(docs);
      for (const d of docs.slice(0, 20)) {
        const det = d.data.details as { type?: string; doi?: string; isbnNumber?: string; issnNumber?: string };
        for (const excludeId of [undefined, d.id, "p010"]) {
          const q = { doi: det.doi ?? "", type: det.type, isbn: det.isbnNumber, issn: det.issnNumber, excludeId };
          const outcome = await Promise.all(MODES.map((m) => withMode(m, async () => publicationDoiCheck(db, collegeId(), "u1", q))));
          expect(outcome[1]).toEqual(outcome[0]);
        }
      }
    }
  });

  it("the records a bulk import compares against give the same verdict for every row", async () => {
    const docs = seedCollege(77, 100);
    const { db } = fakeDb(docs);
    const rows = seedCollege(78, 40).map((d) => d.data.details as Identifiers);
    const off = await withMode("off", () => recordedForImport(db, collegeId(), rows));
    const on = await withMode("on", () => recordedForImport(db, collegeId(), rows));
    const { publicationWarnings } = await import("./duplicateWarning");
    for (const row of rows) expect(publicationWarnings(row, on, "u1")).toEqual(publicationWarnings(row, off, "u1"));
    expect(on.length).toBeLessThanOrEqual(off.length);
  });
});

describe("what the key lookup costs", () => {
  it("a save reads only the records sharing its identity; a list reads its rows and their repeats, not the college", async () => {
    const docs = seedCollege(5, 600);
    const { db, state } = fakeDb(docs);
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "off");
    state.reads = 0;
    await duplicateRefusalForSave(db, collegeId(), "u1", { type: "TEXT_BOOK", isbnNumber: "9780306406157" }, undefined);
    const scanReads = state.reads;
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "on");
    state.reads = 0;
    await duplicateRefusalForSave(db, collegeId(), "u1", { type: "TEXT_BOOK", isbnNumber: "9780306406157" }, undefined);
    const keyedReads = state.reads;
    expect(scanReads).toBe(600);
    expect(keyedReads).toBeLessThan(scanReads / 3); // only the records of that one ISBN (in a college built to collide heavily)

    // Unique identities, as in real data: one or two documents.
    const real = Array.from({ length: 600 }, (_, i) => {
      const data: Data = { uid: "u1", status: "APPROVED", title: `T${i}`, details: { type: "JOURNAL", doi: `10.1000/p${i}`, issnNumber: "1111-2222" } };
      return { id: `r${i}`, data: { ...data, ...keyFields(keysOfStored(data as never)) } };
    });
    const f = fakeDb(real);
    f.state.reads = 0;
    expect(await duplicateRefusalForSave(f.db, collegeId(), "u9", { type: "JOURNAL", doi: "10.1000/p123", issnNumber: "1111-2222" }, undefined)).toContain("already recorded");
    expect(f.state.reads).toBe(1);
    f.state.reads = 0;
    await withRepeatWarnings(f.db, collegeId(), real.slice(0, 5).map((d) => ({ id: d.id, ...d.data })));
    expect(f.state.reads).toBe(5);
  });
});

describe("shadow mode and failures", () => {
  it("shadow returns the scan's answer and logs a record that has no stored keys yet", async () => {
    const docs = seedCollege(9, 40);
    // One record whose keys were never stored (not backfilled): the lookup cannot see it, the scan can.
    const target = docs.find((d) => (d.data.details as { type?: string }).type === "TEXT_BOOK" && d.data.status !== "REJECTED")!;
    delete target.data.identityKey; delete target.data.doiKey;
    const { db } = fakeDb(docs);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "shadow");
    const refusal = await duplicateRefusalForSave(db, collegeId(), "someone", { type: "TEXT_BOOK", isbnNumber: (target.data.details as { isbnNumber: string }).isbnNumber }, undefined);
    expect(refusal).toContain("already recorded"); // the scan decided: the user sees the safe answer
    expect(warn.mock.calls.some((c) => String(c[0]).includes("key-lookup mismatch"))).toBe(true);
  });

  it("shadow with complete keys logs nothing", async () => {
    const docs = seedCollege(10, 60);
    const { db } = fakeDb(docs);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "shadow");
    for (const d of docs.slice(0, 15)) await duplicateRefusalForSave(db, collegeId(), "u1", d.data.details as Identifiers, undefined);
    expect(warn).not.toHaveBeenCalled();
  });

  it("a failed key lookup fails OPEN (the save is not blocked) and is logged; shadow still answers from the scan", async () => {
    const docs = seedCollege(11, 30);
    const { db, state } = fakeDb(docs);
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const incoming = docs.find((d) => (d.data.details as { type?: string }).type === "TEXT_BOOK")!.data.details as Identifiers;
    state.failQueries = true;
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "on");
    expect(await duplicateRefusalForSave(db, collegeId(), "u1", incoming, undefined)).toBeNull();
    expect(err).toHaveBeenCalled();
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "shadow");
    const scanAnswer = await duplicateRefusalForSave(db, collegeId(), "u1", incoming, undefined);
    state.failQueries = false;
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "off");
    expect(scanAnswer).toBe(await duplicateRefusalForSave(db, collegeId(), "u1", incoming, undefined));
  });
});

describe("the per-instance copy", () => {
  it("is used for list checks, and dropped by invalidateCollegePublications (a write on this instance)", async () => {
    const { db, state } = fakeDb(seedCollege(3, 20));
    const c = collegeId();
    await collegePublications(db, c);
    const after1 = state.reads;
    await collegePublications(db, c);
    expect(state.reads).toBe(after1); // cached
    invalidateCollegePublications(c);
    await collegePublications(db, c);
    expect(state.reads).toBeGreaterThan(after1);
    await collegePublications(db, c, true);
    expect(state.reads).toBeGreaterThan(after1 * 2); // fresh always reads
  });

  it("the DOI check uses the cached copy by default (no read on a warm instance)", async () => {
    const { db, state } = fakeDb(seedCollege(4, 50));
    const c = collegeId();
    await publicationDoiCheck(db, c, "u1", { doi: "10.1000/a" });
    const first = state.reads;
    await publicationDoiCheck(db, c, "u1", { doi: "10.1000/b" });
    await publicationDoiCheck(db, c, "u1", { doi: "10.1000/c" });
    expect(state.reads).toBe(first);
  });

  it("chunkOf", () => {
    expect(chunkOf([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunkOf([], 30)).toEqual([]);
  });
});
