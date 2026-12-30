import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// A faculty transfer left in PROCESSING, or one that failed after the person had moved.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, moveThenFail: false, moves: 0, finishes: 0, handovers: 0 }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "hodB", role: "HOD" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/notify", () => ({ notify: async () => {} }));
vi.mock("@/lib/faculty/transfer", () => ({ transferBlockers: async () => [] }));
vi.mock("@/lib/faculty/transferRequests", () => ({
  sourceDepartments: async () => ({ scope: { ownDepartmentNames: ["ECE"] }, names: ["ECE"] }),
  applyHandover: async () => { h.handovers++; return ["Maths: not available."]; },
}));
vi.mock("@/lib/faculty/executeTransfer", () => ({
  executeTransfer: async () => {
    h.moves++;
    await h.db.doc("colleges/c1/facultyMembers/f1").update({ department: "ECE" });
    if (h.moveThenFail) { h.moveThenFail = false; throw new Error("stopped"); }
  },
  finishTransfer: async () => { h.finishes++; },
}));

import { PATCH } from "./route";

const C = "colleges/c1";
const decide = async (action: string) => {
  const res = await PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify({ action }) }), { params: Promise.resolve({ id: "r1" }) });
  return { status: res.status, body: (await res.json()) as { notMoved?: string[] } };
};
const request = async () => (await h.db.doc(`${C}/facultyTransferRequests/r1`).get()).data() as { status: string };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  Object.assign(h, { moveThenFail: false, moves: 0, finishes: 0, handovers: 0 });
  h.db = new FakeFirestore({
    [`${C}/facultyTransferRequests/r1`]: { facultyId: "f1", facultyName: "Ravi", fromDepartment: "CSE", toDepartment: "ECE", toDepartmentId: "d2", reason: "x", status: "PENDING", requestedBy: "hodA", handover: {} },
    [`${C}/facultyMembers/f1`]: { department: "CSE" },
    [`${C}/users/hodB`]: { name: "B" },
  });
});

describe("faculty transfer retry", () => {
  it("after a failure past the move: cannot be rejected, and Accept again finishes it", async () => {
    h.moveThenFail = true;
    expect((await decide("accept")).status).toBe(500);
    expect((await request()).status).toBe("PROCESSING");
    expect((await decide("reject")).status).toBe(409);
    const again = await decide("accept");
    expect(again.status).toBe(200);
    expect(again.body.notMoved).toEqual(["Maths: not available."]);
    expect((await request()).status).toBe("ACCEPTED");
    expect([h.moves, h.finishes, h.handovers]).toEqual([1, 1, 1]);
  });
  it("left in Processing before the move: Accept again after the wait moves the person", async () => {
    await h.db.doc(`${C}/facultyTransferRequests/r1`).update({ status: "PROCESSING", decidedAt: new Date(Date.now() - 3_600_000) });
    expect((await decide("accept")).status).toBe(200);
    expect((await request()).status).toBe("ACCEPTED");
    expect([h.moves, h.finishes]).toEqual([1, 0]);
  });
});
