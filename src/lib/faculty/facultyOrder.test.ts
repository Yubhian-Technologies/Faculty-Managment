import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { arrangeFacultyRows, arrangeWithOrders, cleanFacultyOrder, orderRankOf, orderRanksByUid } from "./facultyOrder";
import { moveToPosition } from "./arrangeMove";
import { compareDefaultFacultyOrder } from "./listOrder";
import { compareFacultyForList } from "./sortFacultyForList";

const row = (id: string, extra: Record<string, unknown> = {}) => ({ id, legalName: id, department: "CSE", ...extra });
const ids = (rows: ReturnType<typeof row>[], cmp: (a: unknown, b: unknown) => number) => [...rows].sort(cmp).map((r) => r.id);

describe("HOD arranged order", () => {
  it("puts arranged rows first in position order, ahead of the default HOD-first rule", () => {
    const rows = [
      row("hod", { seatRoleCodes: ["HOD"], orderRank: 2 }),
      row("b", { orderRank: 0 }),
      row("a", { orderRank: 1 }),
    ];
    expect(ids(rows, compareDefaultFacultyOrder)).toEqual(["b", "a", "hod"]);
  });

  it("leaves a member the order doesn't name (tied rank) after the named ones, in the default order", () => {
    const rows = [row("zed", { orderRank: 2 }), row("amy", { orderRank: 2 }), row("first", { orderRank: 0 })];
    expect(ids(rows, compareDefaultFacultyOrder)).toEqual(["first", "amy", "zed"]);
  });

  it("keeps the default order for rows with no rank, after arranged rows (another department)", () => {
    const rows = [row("plain", { department: "ECE" }), row("arranged", { orderRank: 0 })];
    expect(ids(rows, compareDefaultFacultyOrder)).toEqual(["arranged", "plain"]);
  });

  it("is honoured by the plain-list comparator too, ahead of the department HOD", () => {
    const rows = [row("hod", { userUid: "u1" }), row("x", { orderRank: 0 })];
    expect(ids(rows, compareFacultyForList("u1"))).toEqual(["x", "hod"]);
  });
});

describe("moveToPosition", () => {
  const list = ["a", "b", "c", "d"];

  it("moves a card down to the position of the one it is dropped on", () => {
    expect(moveToPosition(list, "a", "c")).toEqual(["b", "c", "a", "d"]);
  });

  it("moves a card up to the position of the one it is dropped on", () => {
    expect(moveToPosition(list, "d", "b")).toEqual(["a", "d", "b", "c"]);
  });

  it("returns the same list for a drop on itself or an unknown id", () => {
    expect(moveToPosition(list, "b", "b")).toBe(list);
    expect(moveToPosition(list, "b", "zzz")).toBe(list);
  });
});

describe("cleanFacultyOrder", () => {
  const valid = new Set(["a", "b", "c"]);

  it("keeps order, drops unknown ids, non-strings and repeats", () => {
    expect(cleanFacultyOrder(["c", "zzz", "a", 5, "c", "b"], valid)).toEqual(["c", "a", "b"]);
  });

  it("answers null for a non-array body", () => {
    expect(cleanFacultyOrder("a", valid)).toBeNull();
  });

  it("accepts an empty list (reset)", () => {
    expect(cleanFacultyOrder([], valid)).toEqual([]);
  });
});

describe("arrangeFacultyRows (server)", () => {
  const C = "colleges/c1";
  const mk = (docs: Record<string, Record<string, unknown>>) => new FakeFirestore(docs) as never;
  const rows = [
    { name: "zed", department: "CSE", fid: "f3" },
    { name: "amy", department: "CSE", fid: "f1" },
    { name: "bob", department: "CSE", fid: "f2" },
    { name: "eve", department: "ECE", fid: "g1" },
  ];
  const get = (r: { department: string; fid: string }) => ({ department: r.department, facultyId: r.fid });

  it("follows the arranged order of a department, and reads one cheap collection when nothing was ever arranged", async () => {
    const db = mk({ [`${C}/departments/cse`]: { name: "CSE" }, [`${C}/departments/ece`]: { name: "ECE" } });
    expect(await arrangeFacultyRows(db, "c1", rows, get)).toEqual(rows);
    const arranged = mk({
      [`${C}/departments/cse`]: { name: "CSE" }, [`${C}/departments/ece`]: { name: "ECE" },
      [`${C}/facultyOrders/cse`]: { order: ["f2", "f3"] },
    });
    // f2, f3 named in that order; f1 not named -> after them
    expect((await arrangeFacultyRows(arranged, "c1", rows, get)).map((r) => r.name)).toEqual(["bob", "zed", "amy", "eve"]);
  });

  it("a person with no faculty id in an arranged department goes after the named ones; a failed read leaves the list alone", async () => {
    const db = mk({ [`${C}/departments/cse`]: { name: "CSE" }, [`${C}/facultyOrders/cse`]: { order: ["f1"] } });
    const list = [{ name: "hod", department: "CSE", fid: "" }, { name: "amy", department: "CSE", fid: "f1" }];
    expect((await arrangeFacultyRows(db, "c1", list, get)).map((r) => r.name)).toEqual(["amy", "hod"]);
    const broken = { collection: () => { throw new Error("boom"); } } as never;
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await arrangeFacultyRows(broken, "c1", rows, get)).toBe(rows);
  });
});

describe("arrangeWithOrders / orderRankOf / orderRanksByUid", () => {
  const C = "colleges/c1";
  const orders = new Map([["CSE", ["f2", "f1"]]]);

  it("orderRankOf: position in the order, the length for someone not named, nothing for an unarranged department", () => {
    expect(orderRankOf(orders, "CSE", "f2")).toBe(0);
    expect(orderRankOf(orders, " CSE ", "f1")).toBe(1);
    expect(orderRankOf(orders, "CSE", "other")).toBe(2);
    expect(orderRankOf(orders, "CSE", undefined)).toBe(2);
    expect(orderRankOf(orders, "ECE", "f1")).toBeUndefined();
  });

  it("arrangeWithOrders: arranged inside each group, groups keep their priority, no orders = the list untouched", () => {
    const rows = [
      { n: "a", fid: "f1", first: true }, { n: "b", fid: "f2", first: true }, { n: "c", fid: "f9", first: false }, { n: "d", fid: "f2x", first: false },
    ].map((r) => ({ ...r, department: "CSE" }));
    const get = (r: (typeof rows)[number]) => ({ department: r.department, facultyId: r.fid, group: r.first });
    expect(arrangeWithOrders(rows, orders, get).map((r) => r.n)).toEqual(["b", "a", "c", "d"]);
    const none = new Map<string, string[]>();
    expect(arrangeWithOrders(rows, none, get)).toBe(rows);
  });

  it("orderRanksByUid: ranks people by login, nothing when no department was ever arranged", async () => {
    const people = [{ uid: "u1", department: "CSE" }, { uid: "u2", department: "CSE" }, { uid: "u3", department: "ECE" }];
    const plain = new FakeFirestore({ [`${C}/departments/cse`]: { name: "CSE" } }) as never;
    expect((await orderRanksByUid(plain, "c1", people)).size).toBe(0);
    const db = new FakeFirestore({
      [`${C}/departments/cse`]: { name: "CSE" }, [`${C}/facultyOrders/cse`]: { order: ["f2", "f1"] },
      [`${C}/facultyMembers/f1`]: { userUid: "u1", department: "CSE" }, [`${C}/facultyMembers/f2`]: { userUid: "u2", department: "CSE" },
    }) as never;
    const ranks = await orderRanksByUid(db, "c1", people);
    expect([...ranks]).toEqual([["u1", 1], ["u2", 0]]);
  });
});
