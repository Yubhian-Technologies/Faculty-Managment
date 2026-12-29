import { beforeEach, describe, expect, it, vi } from "vitest";

// The dashboards' date box: `part=today&date=` gives a past day's figures (loadDashDay); today / no date / a later
// or bad date gives today's live figures (loadDashToday).

const h = vi.hoisted(() => ({ calls: [] as unknown[][], role: "PRINCIPAL" }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "u1", role: h.role }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => ({}) }));
vi.mock("@/lib/leave/dayCounter", () => ({ nowInIndia: () => ({ dateISO: "2026-12-27", timeHHMM: "10:00", date: new Date() }) }));
vi.mock("@/lib/dashboard/hodDashboardServer", () => ({
  loadDashDay: async (...a: unknown[]) => { h.calls.push(["day", ...a.slice(2)]); return { day: true }; },
  loadDashToday: async (...a: unknown[]) => { h.calls.push(["today", ...a.slice(2)]); return { today: true }; },
  loadHodToday: async (...a: unknown[]) => { h.calls.push(["hodToday", ...a.slice(2)]); return { today: true }; },
  loadDashSemester: async () => ({}),
  loadHodSemester: async () => ({}),
}));
vi.mock("@/lib/dashboard/principalDashboardServer", () => ({ loadDashFilters: async () => ({}), loadDashInsights: async () => ({}), loadFacultyMonth: async () => ({}) }));

import { GET as principalGET } from "./route";
import { GET as hodGET } from "../../hod/dashboard/route";

beforeEach(() => { h.calls = []; });

describe("dashboard date (part=today&date=)", () => {
  it("Principal: a past day loads that day, with the filter", async () => {
    await principalGET(new Request("http://x/api/college/principal/dashboard?part=today&date=2026-12-24&branch=CSE"));
    expect(h.calls).toEqual([["day", { kind: "college", filter: { course: undefined, year: undefined, department: "CSE" } }, "2026-12-24"]]);
  });

  it("Principal: today, a later day or a bad date loads today", async () => {
    for (const d of ["2026-12-27", "2026-12-30", "nope", ""]) await principalGET(new Request(`http://x/api/college/principal/dashboard?part=today&date=${d}`));
    expect(h.calls.every((c) => c[0] === "today")).toBe(true);
    expect(h.calls).toHaveLength(4);
  });

  it("HOD: a past day loads that day for the HOD's own scope; no date loads today", async () => {
    h.role = "HOD";
    await hodGET(new Request("http://x/api/college/hod/dashboard?part=today&date=2026-12-24"));
    await hodGET(new Request("http://x/api/college/hod/dashboard?part=today"));
    expect(h.calls).toEqual([["day", { kind: "hod", uid: "u1" }, "2026-12-24"], ["hodToday", "u1"]]);
  });
});
