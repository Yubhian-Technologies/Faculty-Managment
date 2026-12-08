import { describe, expect, it } from "vitest";
import type { Payment } from "@/types";
import { LIVE_CHECK_EVERY_MS, needsLiveCheck, ownPaymentNeedsLiveCheck, OWN_PAYMENT_LIVE_WINDOW_MS } from "./liveCheck";

const created = "2026-12-08T10:00:00.000Z";
const at = (ms: number) => new Date(Date.parse(created) + ms);
const base: Pick<Payment, "status" | "createdAt" | "lastCheckedAt"> = { status: "INITIATED", createdAt: created };

describe("needsLiveCheck", () => {
  it("only an open payment, after the first 10 seconds, within its window", () => {
    expect(needsLiveCheck(base, Date.parse(created) + 60_000, at(5_000))).toBe(false);
    expect(needsLiveCheck(base, Date.parse(created) + 60_000, at(20_000))).toBe(true);
    expect(needsLiveCheck(base, Date.parse(created) + 60_000, at(61_000))).toBe(false);
    expect(needsLiveCheck({ ...base, status: "SUCCESS" }, Date.parse(created) + 60_000, at(20_000))).toBe(false);
  });
  it("asks CCAvenue at most every 15 seconds", () => {
    const p = { ...base, lastCheckedAt: at(20_000).toISOString() };
    expect(needsLiveCheck(p, Date.parse(created) + 3_600_000, at(20_000 + LIVE_CHECK_EVERY_MS - 1))).toBe(false);
    expect(needsLiveCheck(p, Date.parse(created) + 3_600_000, at(20_000 + LIVE_CHECK_EVERY_MS))).toBe(true);
  });
});

describe("ownPaymentNeedsLiveCheck", () => {
  it("covers the student's own payment for two hours", () => {
    expect(ownPaymentNeedsLiveCheck(base, at(OWN_PAYMENT_LIVE_WINDOW_MS - 1))).toBe(true);
    expect(ownPaymentNeedsLiveCheck(base, at(OWN_PAYMENT_LIVE_WINDOW_MS + 1))).toBe(false);
  });
});
