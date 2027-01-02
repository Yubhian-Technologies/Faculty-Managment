import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

// PATCH / DELETE /api/college/subjects/[id] - status mapping and who may call. The rules themselves
// (identity lock, cascade, delete guards) are tested on the service in SubjectMasterService*.test.ts.

const h = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof import("@/test-support/fakeFirestore").asFirestore>,
  guardRoles: [] as string[][],
  guardError: null as Error | null,
}));
// The password confirmation of critical deletes is tested in lib/auth/passwordConfirm.test.ts; here it is accepted.
vi.mock("@/lib/auth/passwordConfirm", () => ({ requirePasswordConfirm: async () => null }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    h.guardRoles.push(roles);
    if (h.guardError) throw h.guardError;
    return { collegeId: "c1", uid: "u1", role: "PRINCIPAL", email: "p@x" };
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/timetable/catalogSubjects", () => ({ expireCatalogSubjects: vi.fn() }));

import { DELETE, PATCH } from "./route";

const C = "colleges/c1";
let fake: FakeFirestore;
beforeEach(() => {
  fake = new FakeFirestore();
  fake.seed(`${C}/courseCatalog/cat1`, { name: "B.Tech", regulations: ["R20"] });
  fake.seed(`${C}/courses/c-cse`, { name: "B.Tech", catalogId: "cat1", departmentId: "cse", isActive: true });
  fake.seed(`${C}/subjects/s1`, {
    name: "Data Structures", nameKey: "data structures", code: "CS201", regulation: "R20", courseId: "c-cse", catalogId: "cat1", category: "PCC", type: "THEORY",
    lectureHours: 3, tutorialHours: 0, practicalHours: 0, hoursPerWeek: 3, credits: 3, isActive: true,
  });
  h.db = asFirestore(fake);
  h.guardRoles = [];
  h.guardError = null;
});

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const patch = (id: string, body: unknown) => PATCH(new Request("http://app.test/x", { method: "PATCH", body: JSON.stringify(body) }), ctx(id));
const del = (id: string) => DELETE(new Request("http://app.test/x", { method: "DELETE" }), ctx(id));
const CURRICULUM = ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "ACADEMICS"];

describe("PATCH /subjects/[id]", () => {
  it("edits a field and reports what it carried to the semester copies", async () => {
    fake.seed(`${C}/subjectSemesterAssignments/s1_cse_3`, { subjectId: "s1", departmentId: "cse", semester: 3, year: 2, lectureHours: 3, tutorialHours: 0, practicalHours: 0, hoursPerWeek: 3, credits: 3 });
    const res = await patch("s1", { credits: 4 });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, cascaded: { instances: 1, teachingAssignments: 0 } });
    expect(fake.read(`${C}/subjects/s1`)!.credits).toBe(4);
  });

  it("404 for an unknown subject", async () => {
    expect((await patch("nope", { credits: 4 })).status).toBe(404);
  });

  it("409 when the code of an assigned subject would change; nothing is written", async () => {
    fake.seed(`${C}/subjectSemesterAssignments/s1_cse_3`, { subjectId: "s1", departmentId: "cse", semester: 3, year: 2 });
    const res = await patch("s1", { code: "CS999" });
    expect(res.status).toBe(409);
    expect(fake.read(`${C}/subjects/s1`)!.code).toBe("CS201");
  });

  it("400 for a bad number, and for a body that is not an object", async () => {
    expect((await patch("s1", { credits: "abc" })).status).toBe(400);
    const arr = await patch("s1", [1, 2]);
    expect(arr.status).toBe(400);
    expect((await arr.json()).error).toBe("Request body must be an object");
  });
});

describe("DELETE /subjects/[id]", () => {
  it("deletes an unused subject", async () => {
    expect((await del("s1")).status).toBe(200);
    expect(fake.read(`${C}/subjects/s1`)).toBeUndefined();
  });

  it("409 while it is assigned, taught or on a timetable", async () => {
    fake.seed(`${C}/subjectSemesterAssignments/x`, { subjectId: "s1" });
    expect((await del("s1")).status).toBe(409);
    expect(fake.read(`${C}/subjects/s1`)).toBeDefined();
  });

  it("404 for an unknown subject", async () => {
    expect((await del("nope")).status).toBe(404);
  });
});

describe("who may call it", () => {
  it("both ask for exactly the curriculum roles - HODs only read", async () => {
    await patch("s1", { credits: 4 });
    await del("s1");
    expect(h.guardRoles).toEqual([CURRICULUM, CURRICULUM]);
  });

  it("a failed guard is a 401 and nothing is touched", async () => {
    h.guardError = new Error("UNAUTHORIZED");
    expect((await patch("s1", { credits: 9 })).status).toBe(401);
    expect((await del("s1")).status).toBe(401);
    expect(fake.read(`${C}/subjects/s1`)!.credits).toBe(3);
  });
});
