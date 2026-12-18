import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";

const expired: string[][] = [];
let sharedFails = false;
vi.mock("@/lib/cache/sharedCache", () => ({
  sharedCached: async (_k: string, _t: number, load: () => Promise<unknown>) => { if (sharedFails) throw new Error("cache down"); return load(); },
  expireSharedTags: (tags: string[]) => { expired.push(tags); },
}));

import { expireSingleSourceSwitch, facultySingleSourceOn, singleSourceSwitchState } from "./singleSourceSwitch";

const C = "colleges/c1";
const db = (seed: Record<string, Record<string, unknown>> = {}) => fakeFs(seed).firestore;
beforeEach(() => { vi.stubEnv("FACULTY_SINGLE_SOURCE_COLLEGES", ""); expired.length = 0; sharedFails = false; });

describe("Faculty single source switch", () => {
  it("is off with no environment value and no setting", async () => {
    expect(await facultySingleSourceOn(db(), "c1")).toBe(false);
    expect(await singleSourceSwitchState(db(), "c1")).toEqual({ enabled: false, setting: false, byEnvironment: false });
  });

  it("is on from the stored setting, only for that college", async () => {
    const d = db({ [`${C}/settings/features`]: { facultySingleSource: true } });
    expect(await facultySingleSourceOn(d, "c1")).toBe(true);
    expect(await facultySingleSourceOn(d, "c2")).toBe(false);
  });

  it("stays on from the environment whatever the setting says, and needs no read to say so", async () => {
    vi.stubEnv("FACULTY_SINGLE_SOURCE_COLLEGES", "c1, c3");
    const d = db({ [`${C}/settings/features`]: { facultySingleSource: false } });
    expect(await facultySingleSourceOn(d, "c1")).toBe(true);
    expect(await singleSourceSwitchState(d, "c1")).toEqual({ enabled: true, setting: false, byEnvironment: true });
    expect(await facultySingleSourceOn(d, "c2")).toBe(false);
    sharedFails = true; // an environment college never touches the cache
    expect(await facultySingleSourceOn(d, "c3")).toBe(true);
  });

  it("only an explicit true counts", async () => {
    for (const v of ["true", 1, "yes", null]) {
      expect(await facultySingleSourceOn(db({ [`${C}/settings/features`]: { facultySingleSource: v } }), "c1")).toBe(false);
    }
  });

  it("a failing read or cache counts as off (the old default)", async () => {
    sharedFails = true;
    expect(await facultySingleSourceOn(db({ [`${C}/settings/features`]: { facultySingleSource: true } }), "c1")).toBe(false);
  });

  it("has no college, no answer", async () => {
    expect(await facultySingleSourceOn(db(), "")).toBe(false);
    expect(await facultySingleSourceOn(db(), undefined)).toBe(false);
  });

  it("expiry names the college's tag", () => {
    expireSingleSourceSwitch("c1");
    expect(expired).toEqual([["singleSourceSwitch:c1"]]);
    expireSingleSourceSwitch("");
    expect(expired).toHaveLength(1);
  });
});
