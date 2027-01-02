import { describe, expect, it } from "vitest";
import { accountKey, SWEEP_MAX_AGE_MS, sweepOrder, type SweepCandidate } from "./sweep";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const ago = (min: number) => new Date(NOW - min * 60_000).toISOString();
const p = (id: string, createdMin: number, checkedMin?: number, gateway: "FEES" | "EXAM" = "FEES"): SweepCandidate =>
  ({ collegeId: "c1", id, gateway, createdAt: ago(createdMin), ...(checkedMin !== undefined ? { lastCheckedAt: ago(checkedMin) } : {}) });

describe("sweepOrder", () => {
  it("leaves out payments younger than 3 minutes or older than 7 days", () => {
    const out = sweepOrder([p("young", 2), p("ok", 5), p("old", SWEEP_MAX_AGE_MS / 60_000 + 1)], NOW);
    expect(out.map((x) => x.id)).toEqual(["ok"]);
  });

  it("asks about never-asked payments first, newest first, then the one asked longest ago", () => {
    const out = sweepOrder([p("asked-recently", 300, 10), p("never-old", 600), p("asked-long-ago", 400, 200), p("never-new", 20)], NOW);
    expect(out.map((x) => x.id)).toEqual(["never-new", "never-old", "asked-long-ago", "asked-recently"]);
  });

  it("a refused (now marked as asked) order moves behind every order not yet asked, so 60 refused ones cannot fill every run", () => {
    const refused = Array.from({ length: 80 }, (_, i) => p(`exam${i}`, 1000 + i, 15, "EXAM"));
    const fees = [p("fee-a", 2000), p("fee-b", 3000)];
    const first60 = sweepOrder([...refused, ...fees], NOW).slice(0, 60).map((x) => x.id);
    expect(first60.slice(0, 2)).toEqual(["fee-a", "fee-b"]);
  });

  it("names one account per college and gateway", () => {
    expect(accountKey({ collegeId: "c1", gateway: "EXAM" })).toBe("c1|EXAM");
    expect(accountKey({ collegeId: "c1", gateway: "FEES" })).not.toBe(accountKey({ collegeId: "c1", gateway: "EXAM" }));
  });
});
