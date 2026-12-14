import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Cover / handover requests waiting on the caller. Leave that has ended can no longer be answered, so it is not read.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore, reads: [] as string[] }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "me", role: "PANEL_MEMBER", realRole: "PANEL_MEMBER" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));

import { GET } from "./route";

const day = 86_400_000;
const leave = (id: string, status: string, endsInDays: number, assignee = "me") => [`colleges/c1/leaveRequests/${id}`, {
  uid: "other", employeeName: id, status, fromDate: new Date(Date.now() + (endsInDays - 2) * day), toDate: new Date(Date.now() + endsInDays * day),
  totalDays: 1, reason: "x", handoverNote: "note",
  adjustmentRequests: [{ kind: "HANDOVER", status: "PENDING", assigneeUid: assignee, assigneeName: "Me" }],
}] as const;

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("GET /api/leave/adjustment-requests", () => {
  it("lists a pending request on leave that has not ended, never one on leave that ended long ago", async () => {
    h.db = new FakeFirestore(Object.fromEntries([
      leave("ended-approved", "APPROVED", -30),
      leave("ended-pending", "PENDING_HOD", -10),
      leave("running-approved", "APPROVED", 3),
      leave("upcoming-pending", "PENDING_HOD", 20),
      leave("not-mine", "APPROVED", 5, "someone-else"),
    ]));
    const res = await GET();
    const ids = ((await res.json()) as { items: { requestId: string }[] }).items.map((i) => i.requestId).sort();
    expect(ids).toEqual(["running-approved", "upcoming-pending"]);
  });
});
