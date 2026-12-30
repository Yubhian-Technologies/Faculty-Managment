import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuth, FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({ auth: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeAuth }));
vi.mock("@/lib/firebase/authRest", () => ({
  createFirebaseUser: async (email: string, password: string, displayName: string) =>
    (await h.auth.createUser({ email, password, displayName })).uid,
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminAuth: async () => h.auth }));

import { createPersonWithLogin, type NewPerson } from "./createPerson";
import { runImportJobs } from "./importRows";
import { buildDepartmentIndex } from "@/lib/departments/resolve";

const C = "colleges/c1";
let db: FakeFirestore;
const fs = () => db as unknown as FirebaseFirestore.Firestore;
const index = buildDepartmentIndex([{ id: "d1", name: "CSE", code: "CSE" }]);
const person = (id: string, email: string, employeeId = "E1"): NewPerson => ({
  collegeId: "c1",
  collection: "facultyMembers",
  ref: fs().collection("colleges").doc("c1").collection("facultyMembers").doc(id),
  record: { department: "CSE", employeeId },
  employeeId,
  login: { email, password: "longenough1", name: "A", role: "PANEL_MEMBER", profile: { department: "CSE" } },
});
const records = () => [...db.docs.keys()].filter((k) => /^colleges\/c1\/facultyMembers\/[^/]+$/.test(k));
const keys = () => [...db.docs.keys()].filter((k) => k.includes("employeeIdKeys/"));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.auth = new FakeAuth();
  db = new FakeFirestore({});
});

describe("createPersonWithLogin", () => {
  it("writes record (with department id), login profile, role mapping and the ID claim", async () => {
    const { id, uid } = await createPersonWithLogin(fs(), index, person("f1", "a@x.in"));
    expect(db.get(`${C}/facultyMembers/${id}`)).toMatchObject({ userUid: uid, departmentId: "d1" });
    expect(db.get(`${C}/users/${uid}`)).toMatchObject({ role: "PANEL_MEMBER" });
    expect(db.get(`systemUsers/${uid}`)).toMatchObject({ collegeId: "c1" });
    expect(keys()).toHaveLength(2);
  });

  it("two creates with one Employee ID: one wins and the other leaves nothing", async () => {
    const results = await Promise.allSettled([
      createPersonWithLogin(fs(), index, person("f1", "a@x.in")),
      createPersonWithLogin(fs(), index, person("f2", "b@x.in")),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(records()).toHaveLength(1);
    expect(h.auth.users.size).toBe(1);
  });

  it("a failed write leaves no login and no claim", async () => {
    db.batch = () => ({ set() { return this; }, commit: async () => { throw new Error("commit failed"); } }) as never;
    await expect(createPersonWithLogin(fs(), index, person("f1", "a@x.in"))).rejects.toThrow("commit failed");
    expect(h.auth.users.size).toBe(0);
    expect(keys()).toHaveLength(0);
  });
});

describe("runImportJobs", () => {
  it("reports failed rows and keeps the rest", async () => {
    const run = await runImportJobs([
      { row: 2, employeeId: "E1", run: () => createPersonWithLogin(fs(), index, person("f1", "a@x.in")) },
      { row: 3, employeeId: "E2", run: () => createPersonWithLogin(fs(), index, person("f2", "a@x.in", "E2")) },
    ]);
    expect(run.createdIds).toHaveLength(1);
    expect(run.failed).toHaveLength(1);
    expect(run.failed[0].error).toContain("already exists");
  });

  it("starts nothing past the time budget", async () => {
    const run = await runImportJobs([{ row: 2, employeeId: "E1", run: async () => ({ id: "x" }) }], Date.now() - 1);
    expect(run.createdIds).toHaveLength(0);
    expect(run.failed[0].error).toContain("ran out of time");
  });
});
