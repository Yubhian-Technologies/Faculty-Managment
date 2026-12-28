import { describe, expect, it, vi } from "vitest";
import type { Query } from "firebase-admin/firestore";
import { getMonthRecords } from "./monthRecordsRead";

const from = new Date("2026-12-01T00:00:00+05:30");
const to = new Date("2027-01-01T00:00:00+05:30");

describe("getMonthRecords", () => {
  it("reads only the month through a date range", async () => {
    const calls: unknown[][] = [];
    const q: { where: (...a: unknown[]) => unknown; get: () => Promise<string> } = {
      where: (...a) => { calls.push(a); return q; },
      get: async () => "month",
    };
    expect(await getMonthRecords(q as unknown as Query, from, to, 4_000_000_000_000)).toBe("month");
    expect(calls).toEqual([["date", ">=", from], ["date", "<", to]]);
  });

  it("falls back to the whole history when the database refuses the range", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const base: { where: (...a: unknown[]) => unknown; get: () => Promise<string> } = {
      where: () => ({ where: () => ({ get: async () => { throw new Error("FAILED_PRECONDITION: index") } }) }),
      get: async () => "all",
    };
    const t0 = 5_000_000_000_000;
    expect(await getMonthRecords(base as unknown as Query, from, to, t0)).toBe("all");
    // not tried again straight away (no failing request on every call)...
    const asked = vi.fn();
    const quiet = { where: asked, get: async () => "all" };
    expect(await getMonthRecords(quiet as unknown as Query, from, to, t0 + 1000)).toBe("all");
    expect(asked).not.toHaveBeenCalled();
    // ...but retried later, once the index may have been deployed
    const later = { where: () => ({ where: () => ({ get: async () => "month" }) }), get: async () => "all" };
    expect(await getMonthRecords(later as unknown as Query, from, to, t0 + 11 * 60_000)).toBe("month");
  });
});
