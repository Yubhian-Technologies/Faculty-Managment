import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

// POST /api/college/subjects/owner-department - request checking and status mapping.
// The SET / ADD / REMOVE rules are tested on the service (SubjectMasterService.test.ts).

const h = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof import("@/test-support/fakeFirestore").asFirestore>,
  guardRoles: [] as string[][],
  guardError: null as Error | null,
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    h.guardRoles.push(roles);
    if (h.guardError) throw h.guardError;
    return { collegeId: "c1", uid: "u1", role: "ACADEMICS", email: "a@x" };
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/timetable/catalogSubjects", () => ({ expireCatalogSubjects: vi.fn() }));

import { POST } from "./route";

const C = "colleges/c1";
const call = (body: unknown) => POST(new Request("http://app.test/x", { method: "POST", body: JSON.stringify(body) }));

let fake: FakeFirestore;
beforeEach(() => {
  fake = new FakeFirestore();
  fake.seed(`${C}/departments/bsm`, { name: "Basic Science - Maths" });
  fake.seed(`${C}/subjects/s1`, { name: "Maths I", code: "MA101", courseId: "c-cse", regulation: "R20" });
  h.db = asFirestore(fake);
  h.guardRoles = [];
  h.guardError = null;
});

describe("POST /subjects/owner-department", () => {
  it("sets a Subject Department and says how many subjects changed", async () => {
    const res = await call({ subjectIds: ["s1"], mode: "SET", departmentIds: ["bsm"] });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updated: 1 });
    expect(fake.read(`${C}/subjects/s1`)!.ownerDepartmentIds).toEqual(["bsm"]);
  });

  it("400 when the lists or the mode are not what the endpoint expects", async () => {
    expect((await call({ subjectIds: "s1", mode: "SET", departmentIds: [] })).status).toBe(400);
    expect((await call({ subjectIds: ["s1"], mode: "SET", departmentIds: "bsm" })).status).toBe(400);
    expect((await call({ subjectIds: ["s1"], mode: "NOPE", departmentIds: [] })).status).toBe(400);
  });

  it("404 for an unknown department or subject, and nothing is written", async () => {
    expect((await call({ subjectIds: ["s1"], mode: "SET", departmentIds: ["nope"] })).status).toBe(404);
    expect((await call({ subjectIds: ["s1", "missing"], mode: "SET", departmentIds: ["bsm"] })).status).toBe(404);
    expect(fake.read(`${C}/subjects/s1`)!.ownerDepartmentIds).toBeUndefined();
  });

  it("asks for exactly the curriculum roles, and a failed guard is a 401", async () => {
    await call({ subjectIds: ["s1"], mode: "SET", departmentIds: ["bsm"] });
    expect(h.guardRoles[0]).toEqual(["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "ACADEMICS"]);
    h.guardError = new Error("UNAUTHORIZED");
    expect((await call({ subjectIds: ["s1"], mode: "REMOVE", departmentIds: ["bsm"] })).status).toBe(401);
  });
});
