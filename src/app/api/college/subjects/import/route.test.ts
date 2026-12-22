import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

// POST /api/college/subjects/import - validate (dry run) then commit, all or nothing.

const h = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof import("@/test-support/fakeFirestore").asFirestore>,
  guardRoles: [] as string[][],
  guardError: null as Error | null,
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    h.guardRoles.push(roles);
    if (h.guardError) throw h.guardError;
    return { collegeId: "c1", uid: "u1", role: "PRINCIPAL", email: "p@x" };
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
const expire = vi.hoisted(() => vi.fn());
vi.mock("@/lib/timetable/catalogSubjects", () => ({ expireCatalogSubjects: expire }));

import { POST } from "./route";

const C = "colleges/c1";
const row = (over: Record<string, unknown> = {}) => ({
  category: "PCC", name: "Data Structures", code: "CS201", lectureHours: 3, tutorialHours: 0, practicalHours: 0, credits: 3, ...over,
});
const call = (body: unknown) => POST(new Request("http://app.test/x", { method: "POST", body: JSON.stringify(body) }));
const base = { courseId: "c-cse", regulation: "R20" };
const count = () => [...fake.docs.keys()].filter((k) => k.startsWith(`${C}/subjects/`)).length;

let fake: FakeFirestore;
beforeEach(() => {
  fake = new FakeFirestore();
  fake.seed(`${C}/courseCatalog/cat1`, { name: "B.Tech", regulations: ["R20"] });
  fake.seed(`${C}/courses/c-cse`, { name: "B.Tech", catalogId: "cat1", departmentId: "cse", isActive: true });
  h.db = asFirestore(fake);
  h.guardRoles = [];
  h.guardError = null;
  expire.mockClear();
});

describe("POST /subjects/import", () => {
  it("validate: 200 for a clean file, writes nothing, does not expire the subject cache", async () => {
    const res = await call({ ...base, mode: "validate", records: [row(), row({ name: "Algorithms", code: "CS202" })] });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, mode: "validate", created: 2 });
    expect(count()).toBe(0);
    expect(expire).not.toHaveBeenCalled();
  });

  it("commit: 201, saves every row and expires the subject cache", async () => {
    const res = await call({ ...base, mode: "commit", records: [row(), row({ name: "Algorithms", code: "CS202" })] });
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ ok: true, mode: "commit", created: 2 });
    expect(count()).toBe(2);
    expect(expire).toHaveBeenCalledWith("c1");
  });

  it("422 with every problem listed, and nothing saved, when any row is bad", async () => {
    const res = await call({ ...base, mode: "commit", records: [row(), row({ code: "CS202", credits: "abc" }), row({ code: "CS201", name: "Dup" })] });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.failed.map((f: { row: number }) => f.row)).toEqual([3, 4]);
    expect(count()).toBe(0);
  });

  it("400 without a course, a regulation or any records", async () => {
    expect((await call({ regulation: "R20", records: [row()] })).status).toBe(400);
    expect((await call({ courseId: "c-cse", records: [row()] })).status).toBe(400);
    expect((await call({ ...base, records: [] })).status).toBe(400);
    expect((await call({ ...base })).status).toBe(400);
  });

  it("asks for exactly the curriculum roles, and a failed guard is a 401", async () => {
    await call({ ...base, records: [row()] });
    expect(h.guardRoles[0]).toEqual(["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "ACADEMICS"]);
    h.guardError = new Error("UNAUTHORIZED");
    expect((await call({ ...base, records: [row({ code: "CS9" })] })).status).toBe(401);
  });
});
