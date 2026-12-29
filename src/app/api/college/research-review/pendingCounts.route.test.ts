import { beforeEach, describe, expect, it, vi } from "vitest";

// The R&D landing page's count route: only the college's R&D head may ask, and it answers from pendingCountsByModule.
const state = vi.hoisted(() => ({ session: null as null | { uid: string; role: string; roles: string[]; collegeId: string }, unauthorized: false }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => {
    if (state.unauthorized || !state.session) throw new Error("UNAUTHORIZED");
    return state.session;
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => ({}) }));
const counts = vi.hoisted(() => vi.fn(async (_db: unknown, collegeId: string) => ({ publications: collegeId === "c1" ? 3 : 0, hackathons: null })));
vi.mock("@/lib/research/pendingCounts", () => ({ pendingCountsByModule: counts }));

import { GET } from "./pending-counts/route";

beforeEach(() => { state.unauthorized = false; counts.mockClear(); });

describe("GET /api/college/research-review/pending-counts", () => {
  it("answers the college's counts to the R&D head", async () => {
    state.session = { uid: "r1", role: "R_AND_D", roles: ["R_AND_D"], collegeId: "c1" };
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ counts: { publications: 3, hackathons: null } });
    expect(counts).toHaveBeenCalledWith(expect.anything(), "c1");
  });

  it("answers an R&D head who holds the seat beside another role (the lists' own rule)", async () => {
    state.session = { uid: "r2", role: "HOD", roles: ["HOD", "R_AND_D"], collegeId: "c2" };
    expect((await GET()).status).toBe(200);
  });

  it("refuses anyone else: no count is made", async () => {
    state.session = { uid: "f1", role: "PANEL_MEMBER", roles: ["PANEL_MEMBER"], collegeId: "c1" };
    const res = await GET();
    expect(res.status).toBe(403);
    expect(counts).not.toHaveBeenCalled();
  });

  it("an expired session is a 401", async () => {
    state.unauthorized = true;
    expect((await GET()).status).toBe(401);
    expect(counts).not.toHaveBeenCalled();
  });
});
