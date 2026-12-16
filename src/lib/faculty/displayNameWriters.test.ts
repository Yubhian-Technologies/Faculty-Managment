import { beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

// The college email is what a login without a uid link is matched to its display name by, so changing it must expire the
// cached list of display names - but only once the change is saved, and never for a change that did not happen.

let fake: FakeFirestore;
const calls: { tags: string[]; emailInRecordAtThatMoment: string | undefined }[] = [];
vi.mock("@/lib/cache/sharedCache", () => ({
  sharedCached: async (_k: string, _t: number, load: () => Promise<unknown>) => load(),
  expireSharedTags: (tags: string[]) => {
    calls.push({ tags, emailInRecordAtThatMoment: (fake.docs.get("colleges/c1/facultyMembers/f1")?.data as { collegeEmail?: string } | undefined)?.collegeEmail });
  },
}));
vi.mock("@/lib/notify", () => ({ notify: async () => undefined }));
vi.mock("@/lib/auth/liveRoles", () => ({ forgetHeldRoles: () => undefined }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => undefined }));

import { changeFacultyCollegeEmail, CollegeEmailError } from "./changeCollegeEmail";
import { displayNamesTag } from "./displayNameDirectory";

const db = () => asFirestore(fake) as unknown as FirebaseFirestore.Firestore;
const notFound = () => Object.assign(new Error("none"), { code: "auth/user-not-found" });
function fakeAuth(opts: { loginEmail?: string; failUpdate?: boolean } = {}) {
  const log: string[] = [];
  const auth = {
    getUser: async () => ({ email: opts.loginEmail ?? "old@college.edu" }),
    getUserByEmail: async () => { throw notFound(); },
    updateUser: async (_uid: string, p: { email: string }) => { if (opts.failUpdate) throw new Error("auth down"); log.push(`updateUser ${p.email}`); },
    revokeRefreshTokens: async () => undefined,
  };
  return { auth: auth as never, log };
}
const input = (newEmail: string) => ({ collegeId: "c1", facultyId: "f1", expectedEmployeeId: "E1", newEmail, actor: { uid: "office", name: "Office" } });

beforeEach(async () => {
  fake = new FakeFirestore({ latencyMs: 0 });
  calls.length = 0;
  const col = (n: string) => db().collection("colleges").doc("c1").collection(n);
  await col("facultyMembers").doc("f1").set({ employeeId: "E1", collegeEmail: "old@college.edu", userUid: "u1", legalName: "A B", displaySurname: "B", displayName: "A" });
  await col("users").doc("u1").set({ email: "old@college.edu", collegeEmail: "old@college.edu", role: "PANEL_MEMBER" });
});

describe("a college email change expires the display-name list after it is saved", () => {
  it("expires once, with the college's tag, after the record holds the new email", async () => {
    const { auth } = fakeAuth();
    const res = await changeFacultyCollegeEmail(db(), auth, input("New@College.edu"));
    expect(res.changed).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].tags).toEqual([displayNamesTag("c1")]);
    expect(calls[0].emailInRecordAtThatMoment).toBe("new@college.edu"); // never before the write
  });

  it("does not expire when nothing changes (same address)", async () => {
    const { auth } = fakeAuth();
    expect((await changeFacultyCollegeEmail(db(), auth, input("OLD@college.edu"))).changed).toBe(false);
    expect(calls).toEqual([]);
  });

  it("does not expire for a refused change (wrong Employee ID, invalid or taken address)", async () => {
    const { auth } = fakeAuth();
    await expect(changeFacultyCollegeEmail(db(), auth, { ...input("x@y.edu"), expectedEmployeeId: "WRONG" })).rejects.toBeInstanceOf(CollegeEmailError);
    await expect(changeFacultyCollegeEmail(db(), auth, input("not an email"))).rejects.toBeInstanceOf(CollegeEmailError);
    await db().collection("colleges").doc("c1").collection("facultyMembers").doc("f2").set({ employeeId: "E2", collegeEmail: "taken@college.edu" });
    await expect(changeFacultyCollegeEmail(db(), auth, input("taken@college.edu"))).rejects.toBeInstanceOf(CollegeEmailError);
    expect(calls).toEqual([]);
  });

  it("does not expire when the save fails (and the login email is put back)", async () => {
    const { auth, log } = fakeAuth();
    fake.failWhen = (ops) => ops.length > 1; // the three-document batch fails; the single "pending" marker write goes through
    await expect(changeFacultyCollegeEmail(db(), auth, input("new@college.edu"))).rejects.toThrow();
    expect(calls).toEqual([]);
    expect(log).toEqual(["updateUser new@college.edu", "updateUser old@college.edu"]);
    const rec = fake.docs.get("colleges/c1/facultyMembers/f1")?.data as { collegeEmail?: string };
    expect(rec.collegeEmail).toBe("old@college.edu");
  });

  it("does not expire when the login email could not be changed", async () => {
    const { auth } = fakeAuth({ failUpdate: true });
    await expect(changeFacultyCollegeEmail(db(), auth, input("new@college.edu"))).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});
