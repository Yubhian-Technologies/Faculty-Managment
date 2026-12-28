import { describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { MAX_AGE_MS, loadStoredCounts, markSectionCountsStale, storeCounts } from "./sectionCountStore";
import { readGroups } from "./sectionCounts";

vi.mock("firebase-admin/firestore", () => ({ FieldValue: { increment: (n: number) => ({ __inc: n }) } }));

type Doc = Record<string, unknown>;
/** A tiny Firestore: the readModels document, the student collection (counting reads) and transactions. */
function fakeDb(students: { department: string; section: string; year: number }[]) {
  const model: { doc: Doc | null } = { doc: null };
  const reads = { students: 0, model: 0 };
  const modelRef = {
    get: async () => { reads.model += 1; return { exists: model.doc !== null, data: () => model.doc }; },
    set: async (data: Doc) => { model.doc = merge(model.doc, data); },
  };
  const merge = (cur: Doc | null, data: Doc): Doc => {
    const out: Doc = { ...(cur ?? {}) };
    for (const [k, v] of Object.entries(data)) {
      const inc = (v as { __inc?: number } | null)?.__inc;
      out[k] = inc !== undefined ? Number(out[k] ?? 0) + inc : v;
    }
    return out;
  };
  const db = {
    collection: () => ({
      doc: () => ({
        collection: (name: string) => name === "students"
          ? { get: async () => { reads.students += students.length; return { docs: students.map((s, i) => ({ id: String(i), data: () => s })) }; } }
          : { doc: () => modelRef },
      }),
    }),
    runTransaction: async (fn: (tx: unknown) => Promise<boolean>) =>
      fn({ get: () => modelRef.get(), set: (_r: unknown, data: Doc) => { model.doc = merge(model.doc, data); } }),
  } as unknown as Firestore;
  return { db, reads, model };
}

const students = [
  { department: "CSE", section: "A", year: 2 },
  { department: "CSE", section: "A", year: 2 },
  { department: "ECE", section: "B", year: 1 },
];

describe("stored section counts", () => {
  it("the first read scans the students and saves the counts; the next read costs one document", async () => {
    const { db, reads } = fakeDb(students);
    const first = await readGroups(db, "c1");
    expect(reads.students).toBe(3);
    const second = await readGroups(db, "c1");
    expect(reads.students).toBe(3); // no second scan
    expect(second).toEqual(first);
    expect(first.find((g) => g[0] === "CSE")?.[5]).toBe(2);
  });

  it("a student change marks the stored counts out of date, and the next read rebuilds them", async () => {
    const { db, reads } = fakeDb(students);
    await readGroups(db, "c1");
    await markSectionCountsStale(db, "c1");
    expect((await loadStoredCounts(db, "c1")).groups).toBeNull();
    await readGroups(db, "c1");
    expect(reads.students).toBe(6);
    expect((await loadStoredCounts(db, "c1")).groups).not.toBeNull();
  });

  it("a rebuild that raced a student change is not saved as current", async () => {
    const { db } = fakeDb(students);
    const seen = await loadStoredCounts(db, "c1"); // version 0 is read, the scan starts...
    await markSectionCountsStale(db, "c1"); // ...a student moves meanwhile
    expect(await storeCounts(db, "c1", seen.version, [["CSE", "A", 2, "", "", 2]])).toBe(false);
    expect((await loadStoredCounts(db, "c1")).groups).toBeNull();
  });

  it("counts older than the age limit are rebuilt (covers scripts that edit students)", async () => {
    const { db } = fakeDb(students);
    const now = Date.now();
    await storeCounts(db, "c1", 0, [["CSE", "A", 2, "", "", 2]], now);
    expect((await loadStoredCounts(db, "c1", now + 1000)).groups).not.toBeNull();
    expect((await loadStoredCounts(db, "c1", now + MAX_AGE_MS + 1000)).groups).toBeNull();
  });

  it("falls back to scanning when the stored copy cannot be read", async () => {
    const { db, reads } = fakeDb(students);
    const broken = { ...db, collection: () => ({ doc: () => ({ collection: (n: string) => n === "students" ? (db as unknown as { collection: () => { doc: () => { collection: (x: string) => unknown } } }).collection().doc().collection("students") : { doc: () => ({ get: async () => { throw new Error("down"); } }) } }) }) } as unknown as Firestore;
    const groups = await readGroups(broken, "c1");
    expect(groups.length).toBe(2);
    expect(reads.students).toBe(3);
  });
});
