import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  saved: {} as Record<string, unknown>,
  audits: [] as { details: { changes?: unknown } }[],
  reroute: vi.fn(async () => ({ leaves: 1, permissions: 0, failed: 0 })),
}));

vi.mock("@/lib/auth/verifySession", () => ({
  requireRole: async () => ({ uid: "u1", role: "PRINCIPAL", realRole: "PRINCIPAL", collegeId: "c1" }),
}));
vi.mock("@/lib/firebase/admin", () => {
  const doc: Record<string, unknown> = {
    get: async () => ({ data: () => ({ name: "Admin" }), exists: true }),
    set: async () => {},
    update: async () => {},
  };
  const collection = () => ({ doc: () => doc, add: async (entry: never) => { m.audits.push(entry); } });
  doc.collection = collection;
  return { getAdminDb: () => ({ collection }) };
});
vi.mock("@/lib/firestore/collegeSettings", () => ({
  loadCollegeSettings: async () => m.current,
  collegeSettingsRef: () => ({ set: async () => {}, update: async (patch: object) => { Object.assign(m.saved, patch); } }),
}));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => {} }));
vi.mock("@/lib/leave/rerouteWaiting", () => ({ rerouteWaitingRequests: m.reroute }));
vi.mock("@/lib/leave/postOptions", () => ({
  leavePostOptions: async () => ({ posts: [{ key: "seat:vc", title: "Vice Chancellor", holderName: "A" }], units: [] }),
  unknownPostSeat: async () => null,
}));

const put = async (body: object) => {
  const { PUT } = await import("./route");
  return PUT(new Request("http://test/api/college/settings/general", { method: "PUT", body: JSON.stringify(body) }));
};

describe("PUT settings/general: leave routing to a post", () => {
  beforeEach(() => {
    m.current = {
      studentFacultyRatio: 20, teachingHoursPerWeek: 16, defaultMinFacultyPerDept: 4, newJoiningYears: 1,
      academicYearStartMonth: 6, academicYearStartDay: 1, academicYearEndMonth: 5, academicYearEndDay: 31,
      leavePostRouting: { "seat:vp": "seat:vc", "role:HOD": "seat:vc" },
    };
    m.saved = {};
    m.audits.length = 0;
    m.reroute.mockClear();
  });

  it("the role card replaces only the role rules, records the post and moves waiting requests once", async () => {
    const res = await put({ leaveApprovalRouting: {}, leavePostRouting: { "role:PANEL_MEMBER": "seat:vc" }, leavePostScope: "roles" });
    expect(res.status).toBe(200);
    const posts = { "seat:vp": "seat:vc", "role:PANEL_MEMBER": "seat:vc" };
    expect(m.saved.leavePostRouting).toEqual(posts);
    expect(m.audits[0].details.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: "PANEL_MEMBER", to: "Vice Chancellor" }),
      expect.objectContaining({ role: "HOD", from: "Vice Chancellor" }),
    ]));
    expect(m.reroute).toHaveBeenCalledTimes(1);
    expect(m.reroute).toHaveBeenCalledWith(expect.anything(), "c1", {}, expect.any(Set), { postRouting: posts, changed: true });
  });

  it("the post card keeps the role rules", async () => {
    await put({ leavePostRouting: {}, leavePostScope: "posts" });
    expect(m.saved.leavePostRouting).toEqual({ "role:HOD": "seat:vc" });
  });
});
