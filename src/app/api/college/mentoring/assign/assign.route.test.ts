import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Assign / Change Counsellor: a student who already has a counsellor is skipped unless the HOD asks to move them.
const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, notified: [] as { to: string; title: string }[] }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "hod1", role: "HOD", email: "hod@x" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/mentoring/access", () => ({
  loadHodStudentScope: async () => ({ scope: {}, canAssign: async () => true }),
}));
vi.mock("@/lib/mentoring/assignMentor", async (orig) => ({
  ...(await orig<typeof import("@/lib/mentoring/assignMentor")>()),
  resolveMentorForHod: async () => ({ ok: true, name: "New Counsellor", otherDepartment: false, covers: () => true }),
}));
vi.mock("@/lib/notify", () => ({ notify: async (_db: unknown, _c: string, to: string, _t: string, title: string) => { h.notified.push({ to, title }); } }));
vi.mock("@/lib/audit/actorOf", () => ({ actorOf: async () => ({ name: "HOD" }) }));

import { POST } from "./route";

const C = "colleges/c1/students";
const call = (body: unknown) => POST(new Request("http://x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const mentorOf = (id: string) => (h.db.docs.get(`${C}/${id}`) as { mentorUid?: string }).mentorUid;

beforeEach(() => {
  h.notified = [];
  h.db = new FakeFirestore({
    [`${C}/s1`]: { name: "A", status: "REGULAR", department: "CSE" },
    [`${C}/s2`]: { name: "B", status: "REGULAR", department: "CSE", mentorUid: "old", mentorName: "Old" },
  });
});

describe("assign / change counsellor", () => {
  it("skips a student who already has a counsellor", async () => {
    const r = await (await call({ mentorUid: "new", studentIds: ["s1", "s2"] })).json();
    expect(r.assigned).toEqual(["s1"]);
    expect(r.skipped[0]).toMatchObject({ id: "s2" });
    expect(r.skipped[0].reason).toMatch(/Change Counsellor/);
    expect(mentorOf("s2")).toBe("old");
  });

  it("moves them with replace, and tells the counsellor who lost them", async () => {
    const r = await (await call({ mentorUid: "new", studentIds: ["s1", "s2"], replace: true })).json();
    expect(r.assigned.sort()).toEqual(["s1", "s2"]);
    expect(r.skipped).toEqual([]);
    expect(mentorOf("s2")).toBe("new");
    expect(h.notified.map((n) => n.to).sort()).toEqual(["new", "old"]);
    expect(h.notified.find((n) => n.to === "old")?.title).toMatch(/moved to another counsellor/i);
  });
});
