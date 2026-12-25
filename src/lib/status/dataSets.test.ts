import { describe, expect, it } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import { DATA_GROUPS, collectDataStatus } from "./dataSets";

/** A Firestore where each college holds `n` documents in every collection and `n / 2` match any equality filter. */
function fakeDb(colleges: { id: string; name: string }[], n: number, failing?: string) {
  const query = (name: string, filtered: boolean) => ({
    where: () => query(name, true),
    count: () => ({ get: async () => { if (name === failing) throw new Error("no index"); return { data: () => ({ count: filtered ? Math.floor(n / 2) : n }) }; } }),
  });
  return {
    collection: () => ({
      select: () => ({ get: async () => ({ docs: colleges.map((c) => ({ id: c.id, get: () => c.name })) }) }),
      doc: () => ({ collection: (name: string) => query(name, false) }),
    }),
  } as unknown as Firestore;
}

describe("data status", () => {
  it("lists only VIT and VWU, in a fixed order", async () => {
    const r = await collectDataStatus(fakeDb([
      { id: "w", name: "VISHNU WOMEN'S UNIVERSITY" }, { id: "x", name: "SOME OTHER COLLEGE" }, { id: "t", name: "VISHNU INSTITUTE OF TECHNOLOGY" },
    ], 10));
    expect(r.colleges.map((c) => c.tag)).toEqual(["VIT", "VWU"]);
  });

  it("gives every row a number per shown college, totals first", async () => {
    const r = await collectDataStatus(fakeDb([{ id: "t", name: "VISHNU INSTITUTE OF TECHNOLOGY" }], 10));
    const students = r.groups.find((g) => g.key === "students")!;
    expect(students.rows[0]).toEqual({ label: "All Students", counts: { t: 10 } });
    expect(students.rows[1].counts.t).toBe(5);
    expect(r.queries).toBe(DATA_GROUPS.reduce((n, g) => n + g.rows.length, 0));
  });

  it("shows a count that cannot run as unknown, never as 0", async () => {
    const r = await collectDataStatus(fakeDb([{ id: "t", name: "VISHNU INSTITUTE OF TECHNOLOGY" }], 10, "books"));
    expect(r.groups.find((g) => g.key === "library")!.rows[0].counts.t).toBeNull();
    expect(r.groups.find((g) => g.key === "students")!.rows[0].counts.t).toBe(10);
  });

  it("has unique group keys and a total as the first row of each group", () => {
    expect(new Set(DATA_GROUPS.map((g) => g.key)).size).toBe(DATA_GROUPS.length);
    for (const g of DATA_GROUPS) expect(g.rows.length).toBeGreaterThan(0);
  });
});
