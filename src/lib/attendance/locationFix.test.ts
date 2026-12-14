import { describe, expect, it } from "vitest";
import { fixQuality, GOOD_ACCURACY_M, poorLocationMessage, shouldTakeFix, STALE_FIX_MS, type LocationFix } from "./locationFix";

const fix = (accuracy: number, at: number, latitude = 16.5, longitude = 81.5): LocationFix => ({ latitude, longitude, accuracy, at });

describe("shouldTakeFix", () => {
  it("takes the first fix", () => expect(shouldTakeFix(null, fix(900, 0))).toBe(true));
  it("takes a fix that is as accurate or better", () => {
    expect(shouldTakeFix(fix(60, 0), fix(40, 1000))).toBe(true);
    expect(shouldTakeFix(fix(60, 0), fix(60, 1000))).toBe(true);
  });
  it("keeps a more accurate fix against a worse one that follows right after", () => {
    expect(shouldTakeFix(fix(30, 0), fix(120, 2000))).toBe(false);
  });
  it("replaces a wrong-but-confident early fix once it is stale (the real GPS fix reports a larger radius)", () => {
    expect(shouldTakeFix(fix(30, 0), fix(80, STALE_FIX_MS + 1))).toBe(true);
  });
});

describe("fixQuality / message", () => {
  it("judges against the boundary only when the reading is good enough", () => {
    expect(fixQuality(GOOD_ACCURACY_M)).toBe("good");
    expect(fixQuality(GOOD_ACCURACY_M + 1)).toBe("poor");
    expect(fixQuality(null)).toBe("unknown");
    expect(fixQuality(NaN)).toBe("unknown");
  });
  it("says how imprecise the reading is", () => {
    expect(poorLocationMessage(420)).toContain("about 420 m");
    expect(poorLocationMessage(2500)).toContain("about 2.5 km");
  });
});
