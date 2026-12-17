import { beforeEach, describe, expect, it, vi } from "vitest";

// "On Leave Right Now" must follow the part of the day: a forenoon half day is over at 1 PM, an afternoon one starts then.

const requests: Record<string, unknown>[] = [];
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "p1", role: "PRINCIPAL" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => ({}) }));
vi.mock("@/lib/leave/balanceEngine", () => ({
  REQUESTS_COL: () => ({ where: () => ({ get: async () => ({ docs: requests.map((r, i) => ({ id: `r${i}`, data: () => r })) }) }) }),
}));
vi.mock("@/lib/budget/departmentScope", () => ({ resolveHodDepartments: async () => [] }));

import { GET } from "./route";

const day = (iso: string) => ({ toDate: () => new Date(`${iso}T00:00:00+05:30`) });
const leave = (over: Record<string, unknown>) => ({ uid: "u1", employeeName: "A", leaveTypeCode: "CL", fromDate: day("2026-12-16"), toDate: day("2026-12-16"), ...over });
// 16 Dec 2026, India time -> UTC
const at = (hhmm: string) => new Date(`2026-12-16T${hhmm}:00+05:30`);

async function who(now: Date) {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  try {
    const res = await GET();
    return ((await res.json()) as { entries: { uid: string; part?: string }[] }).entries;
  } finally { vi.useRealTimers(); }
}

describe("leave-history-report/active-now", () => {
  beforeEach(() => { requests.length = 0; });

  it("a forenoon half day is on leave in the morning and not after 1 PM", async () => {
    requests.push(leave({ isHalfDay: true, halfDaySession: "FN" }));
    expect((await who(at("10:30"))).map((e) => e.part)).toEqual(["FN"]);
    expect(await who(at("13:20"))).toEqual([]);
  });
  it("an afternoon half day starts at 1 PM", async () => {
    requests.push(leave({ isHalfDay: true, halfDaySession: "AN" }));
    expect(await who(at("10:30"))).toEqual([]);
    expect((await who(at("13:20"))).map((e) => e.part)).toEqual(["AN"]);
  });
  it("a whole day is on leave all day", async () => {
    requests.push(leave({}));
    expect((await who(at("08:00"))).map((e) => e.part)).toEqual(["FULL"]);
    expect((await who(at("16:45"))).map((e) => e.part)).toEqual(["FULL"]);
  });
  it("leave on another date, and the automatic late-check-in deduction, never count", async () => {
    requests.push(leave({ fromDate: day("2026-12-15"), toDate: day("2026-12-15") }));
    requests.push(leave({ isLateAttendancePenalty: true }));
    expect(await who(at("10:30"))).toEqual([]);
  });
});
