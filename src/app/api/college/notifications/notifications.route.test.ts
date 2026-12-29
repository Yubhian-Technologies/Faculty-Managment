// The bell's route: every login reads only its own alerts - students included (they get exam fee, permission and
// gate pass alerts through notify()).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";

const state = vi.hoisted(() => ({ db: null as unknown, session: { uid: "stu1", role: "STUDENT", collegeId: "c1" } }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => state.db }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeContext: async (_req: Request, ...roles: string[]) => {
    if (!roles.includes(state.session.role)) throw new Error("UNAUTHORIZED");
    return state.session;
  },
}));

import { GET, PATCH } from "./route";

const at = (m: number) => new Date(Date.UTC(2026, 11, 29, 6, m));
beforeEach(() => {
  state.db = fakeFs({
    "colleges/c1/notifications/n1": { toUid: "stu1", type: "EXAM_FEE_NOTIFICATION", title: "Exam Fee Open", message: "m", read: false, createdAt: at(1) },
    "colleges/c1/notifications/n2": { toUid: "stu1", type: "GATE_PASS_APPROVED", title: "Gate Pass Approved", message: "m", read: true, createdAt: at(2) },
    "colleges/c1/notifications/n3": { toUid: "other", type: "EXAM_FEE_NOTIFICATION", title: "Not mine", message: "m", read: false, createdAt: at(3) },
  }).firestore;
});

describe("students' bell", () => {
  it("a student sees their own alerts and unread count, never someone else's", async () => {
    const list = await (await GET(new Request("http://x/api/college/notifications"))).json();
    expect(list.notifications.map((n: { id: string }) => n.id)).toEqual(["n2", "n1"]);
    const count = await (await GET(new Request("http://x/api/college/notifications?count=1"))).json();
    expect(count.unread).toBe(1);
  });

  it("a student can mark their own alert read, not another's", async () => {
    const req = (body: unknown) => new Request("http://x", { method: "PATCH", body: JSON.stringify(body), headers: { "Content-Type": "application/json" } });
    expect((await PATCH(req({ id: "n1" }))).status).toBe(200);
    expect((await PATCH(req({ id: "n3" }))).status).toBe(404);
  });
});
