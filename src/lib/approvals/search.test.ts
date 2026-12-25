import { describe, expect, it } from "vitest";
import { createMemoryStore } from "./memoryStore";
import { chunkFilters, SEARCH_CHUNK, validateSpec } from "./search";
import type { ApprovalRequest } from "./types";

const req = (id: string, createdAt: string, over: Partial<ApprovalRequest> & { payload?: Record<string, unknown> } = {}): ApprovalRequest => ({
  id, kind: "K", collegeId: "c1", status: "PENDING", chain: ["HOD"], stageIndex: 0, pendingKey: "HOD|CSE", scope: "CSE",
  requesterUid: "u1", requesterName: "U", requesterType: "STUDENT", payload: { ownerDepartment: "CSE", studentIds: ["s1"] }, history: [],
  effectStatus: "NONE", version: 1, createdAt, updatedAt: createdAt, ...over,
});

describe("approval search (specification)", () => {
  it("answers an equality / in filter from the store, newest first", async () => {
    const s = createMemoryStore();
    await s.create(req("a", "2026-01-01T00:00:00Z"));
    await s.create(req("b", "2026-01-02T00:00:00Z", { payload: { ownerDepartment: "ECE", studentIds: ["s2"] } }));
    await s.create(req("c", "2026-01-03T00:00:00Z"));
    const page = await s.search("c1", { kind: "K", filters: [{ field: "payload.ownerDepartment", op: "in", value: ["CSE"] }] });
    expect(page.items.map((r) => r.id)).toEqual(["c", "a"]);
    expect(page.nextBefore).toBeNull();
  });

  it("pages with a cursor and says when there is more", async () => {
    const s = createMemoryStore();
    for (let i = 1; i <= 5; i++) await s.create(req(`r${i}`, `2026-01-0${i}T00:00:00Z`));
    const spec = { kind: "K", filters: [{ field: "scope", op: "==" as const, value: "CSE" }] };
    const p1 = await s.search("c1", spec, { limit: 2 });
    expect(p1.items.map((r) => r.id)).toEqual(["r5", "r4"]);
    expect(p1.nextBefore).toBe("2026-01-04T00:00:00Z");
    const p2 = await s.search("c1", spec, { limit: 2, before: p1.nextBefore! });
    expect(p2.items.map((r) => r.id)).toEqual(["r3", "r2"]);
    const p3 = await s.search("c1", spec, { limit: 2, before: p2.nextBefore! });
    expect(p3.items.map((r) => r.id)).toEqual(["r1"]);
    expect(p3.nextBefore).toBeNull();
  });

  it("array-contains-any finds the requests of any of the students; status narrows in the query", async () => {
    const s = createMemoryStore();
    await s.create(req("a", "2026-01-01T00:00:00Z", { payload: { studentIds: ["s1", "s2"] } }));
    await s.create(req("b", "2026-01-02T00:00:00Z", { payload: { studentIds: ["s3"] }, status: "APPROVED" }));
    const any = await s.search("c1", { kind: "K", filters: [{ field: "payload.studentIds", op: "array-contains-any", value: ["s2", "s3"] }] });
    expect(any.items.map((r) => r.id)).toEqual(["b", "a"]);
    const approved = await s.search("c1", { kind: "K", status: "APPROVED", filters: [{ field: "payload.studentIds", op: "array-contains-any", value: ["s2", "s3"] }] });
    expect(approved.items.map((r) => r.id)).toEqual(["b"]);
  });

  it("never crosses colleges or kinds", async () => {
    const s = createMemoryStore();
    await s.create(req("a", "2026-01-01T00:00:00Z"));
    await s.create(req("x", "2026-01-02T00:00:00Z", { collegeId: "c2" }));
    await s.create(req("y", "2026-01-03T00:00:00Z", { kind: "OTHER" }));
    expect((await s.search("c1", { kind: "K", filters: [] })).items.map((r) => r.id)).toEqual(["a"]);
  });

  it("splits a long value list into index-sized chunks and merges them", async () => {
    const names = Array.from({ length: SEARCH_CHUNK + 5 }, (_, i) => `D${i}`);
    expect(chunkFilters({ kind: "K", filters: [{ field: "scope", op: "in", value: names }] })).toHaveLength(2);
    const s = createMemoryStore();
    await s.create(req("first", "2026-01-01T00:00:00Z", { scope: "D0" }));
    await s.create(req("last", "2026-01-02T00:00:00Z", { scope: `D${SEARCH_CHUNK + 4}` }));
    const page = await s.search("c1", { kind: "K", filters: [{ field: "scope", op: "in", value: names }] });
    expect(page.items.map((r) => r.id)).toEqual(["last", "first"]);
  });

  it("returns nothing for an empty list (a HOD with no departments sees no rows)", async () => {
    const s = createMemoryStore();
    await s.create(req("a", "2026-01-01T00:00:00Z"));
    expect((await s.search("c1", { kind: "K", filters: [{ field: "scope", op: "in", value: [] }] })).items).toEqual([]);
  });

  it("refuses specs no single index could serve", () => {
    expect(() => validateSpec({ kind: "K", filters: [{ field: "a", op: "in", value: ["x"] }, { field: "b", op: "in", value: ["y"] }] })).toThrow();
    expect(() => validateSpec({ kind: "K", filters: [{ field: "a", op: "array-contains-any", value: ["x"] }, { field: "b", op: "array-contains", value: "y" }] })).toThrow();
  });
});
