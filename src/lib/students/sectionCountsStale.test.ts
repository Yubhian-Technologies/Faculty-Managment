import { afterEach, describe, expect, it, vi } from "vitest";

// M2: the caller must be able to wait until the stored counts are really marked out of date.
const h = vi.hoisted(() => ({ release: () => {}, marked: false }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => ({}) }));
vi.mock("@/lib/students/strength/rowsStore", () => ({ markStrengthRowsStale: async () => {} }));
vi.mock("@/lib/students/sectionCountStore", () => ({
  markSectionCountsStale: () => new Promise<void>((done) => { h.release = () => { h.marked = true; done(); }; }),
  loadStoredCounts: async () => ({}),
  storeCounts: async () => {},
}));

import { invalidateSectionCountCache } from "./sectionCounts";

afterEach(() => vi.unstubAllEnvs());

describe("invalidateSectionCountCache", () => {
  it("resolves only once the stale mark has been written", async () => {
    vi.stubEnv("VITEST", "");
    let finished = false;
    const call = invalidateSectionCountCache("c1").then(() => { finished = true; });
    await Promise.resolve();
    expect(finished).toBe(false);
    h.release();
    await call;
    expect(h.marked && finished).toBe(true);
  });
});
