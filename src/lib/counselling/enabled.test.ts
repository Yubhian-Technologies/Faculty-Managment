import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";

const expired: string[][] = [];
// Behaves like the shared cache off Vercel (no caching) while recording expiries, and can be made to fail.
let sharedFails = false;
vi.mock("@/lib/cache/sharedCache", () => ({
  sharedCached: async (_k: string, _t: number, load: () => Promise<unknown>) => { if (sharedFails) throw new Error("cache down"); return load(); },
  expireSharedTags: (tags: string[]) => { expired.push(tags); },
}));

import { counsellingPeriodsEnabled, counsellingSwitchState, expireCounsellingSwitch } from "./enabled";

const C = "colleges/c1";
const db = (seed: Record<string, Record<string, unknown>> = {}) => fakeFs(seed).firestore;
beforeEach(() => { vi.stubEnv("COUNSELLING_PERIOD_COLLEGES", ""); expired.length = 0; sharedFails = false; });

describe("Counselling periods switch", () => {
  it("is off with no environment value and no setting", async () => {
    expect(await counsellingPeriodsEnabled(db(), "c1")).toBe(false);
    expect(await counsellingSwitchState(db(), "c1")).toEqual({ enabled: false, setting: false, byEnvironment: false });
  });

  it("is on when the College Admin's setting is on, and only for that college", async () => {
    const d = db({ [`${C}/settings/counselling`]: { periodsEnabled: true } });
    expect(await counsellingPeriodsEnabled(d, "c1")).toBe(true);
    expect(await counsellingPeriodsEnabled(d, "c2")).toBe(false);
  });

  it("stays on from the environment whatever the setting says (nothing already running changes)", async () => {
    vi.stubEnv("COUNSELLING_PERIOD_COLLEGES", "c1");
    const d = db({ [`${C}/settings/counselling`]: { periodsEnabled: false } });
    expect(await counsellingPeriodsEnabled(d, "c1")).toBe(true);
    expect(await counsellingSwitchState(d, "c1")).toEqual({ enabled: true, setting: false, byEnvironment: true });
    vi.stubEnv("COUNSELLING_PERIOD_COLLEGES", "ALL");
    expect(await counsellingPeriodsEnabled(d, "c2")).toBe(true);
  });

  it("only an explicit true counts", async () => {
    for (const v of ["true", 1, "yes", null]) {
      expect(await counsellingPeriodsEnabled(db({ [`${C}/settings/counselling`]: { periodsEnabled: v } }), "c1")).toBe(false);
    }
  });

  it("an unreadable setting or a failing cache counts as off, never an error", async () => {
    const broken = { collection: () => { throw new Error("db down"); } } as unknown as FirebaseFirestore.Firestore;
    expect(await counsellingPeriodsEnabled(broken, "c1")).toBe(false);
    sharedFails = true;
    expect(await counsellingPeriodsEnabled(db({ [`${C}/settings/counselling`]: { periodsEnabled: true } }), "c1")).toBe(false);
  });

  it("expires the college's copy, and only that college's", () => {
    expireCounsellingSwitch("c1");
    expect(expired).toEqual([["counsellingSwitch:c1"]]);
    expireCounsellingSwitch("");
    expect(expired).toHaveLength(1);
  });
});
