import { describe, expect, it } from "vitest";
import { counterNeedsLiveCheck, counterPayUrl, counterState, counterTokenOk } from "./counterPay";

const counter = (o: Partial<{ expiresAt: string; cancelledAt: string | null }> = {}) => ({ byUid: "u", byName: "Office", token: "a".repeat(32), expiresAt: "2026-11-28T10:30:00.000Z", cancelledAt: null, ...o });
const at = new Date("2026-11-28T10:10:00.000Z");

describe("fee counter payment (CCAvenue QR)", () => {
  it("is open until paid, failed, cancelled or 30 minutes up", () => {
    expect(counterState({ status: "INITIATED", counter: counter() }, at)).toBe("READY");
    expect(counterState({ status: "INITIATED", counter: counter() }, new Date("2026-11-28T10:31:00.000Z"))).toBe("EXPIRED");
    expect(counterState({ status: "INITIATED", counter: counter({ cancelledAt: "2026-11-28T10:05:00.000Z" }) }, at)).toBe("CANCELLED");
    expect(counterState({ status: "SUCCESS", counter: counter({ cancelledAt: "2026-11-28T10:05:00.000Z" }) }, at)).toBe("PAID");
    expect(counterState({ status: "ABORTED", counter: counter() }, at)).toBe("FAILED");
    expect(counterState({ status: "REFUNDED", counter: counter() }, at)).toBe("REFUNDED");
  });
  it("opens only with the payment's own token", () => {
    const t = "f".repeat(32);
    expect(counterTokenOk(t, t)).toBe(true);
    expect(counterTokenOk(t, "e".repeat(32))).toBe(false);
    expect(counterTokenOk(t, null)).toBe(false);
    expect(counterTokenOk(t, t.slice(1))).toBe(false);
    expect(counterTokenOk(undefined, t)).toBe(false);
  });
  it("builds the QR link on the app's own address", () => {
    expect(counterPayUrl("https://www.vishnupeople.in", "c3a1", "FMSX1", "k1")).toBe("https://www.vishnupeople.in/pay/c3a1/FMSX1?k=k1");
  });
});

describe("counter payment: asking CCAvenue directly while the QR is open", () => {
  const base = { status: "INITIATED" as const, createdAt: "2026-12-08T10:00:00.000Z", counter: { byUid: "u", byName: "Office", token: "t", expiresAt: "2026-12-08T10:30:00.000Z", cancelledAt: null } };
  const at = (iso: string) => new Date(iso);
  it("asks once the payment is 10 s old, then at most every 15 s", () => {
    expect(counterNeedsLiveCheck(base, at("2026-12-08T10:00:05.000Z"))).toBe(false);
    expect(counterNeedsLiveCheck(base, at("2026-12-08T10:00:12.000Z"))).toBe(true);
    expect(counterNeedsLiveCheck({ ...base, lastCheckedAt: "2026-12-08T10:01:00.000Z" }, at("2026-12-08T10:01:10.000Z"))).toBe(false);
    expect(counterNeedsLiveCheck({ ...base, lastCheckedAt: "2026-12-08T10:01:00.000Z" }, at("2026-12-08T10:01:16.000Z"))).toBe(true);
  });
  it("keeps asking 30 minutes past the QR's expiry, then leaves it to the sweep", () => {
    expect(counterNeedsLiveCheck(base, at("2026-12-08T10:59:00.000Z"))).toBe(true);
    expect(counterNeedsLiveCheck(base, at("2026-12-08T11:01:00.000Z"))).toBe(false);
  });
  it("never for a paid, failed or cancelled payment", () => {
    expect(counterNeedsLiveCheck({ ...base, status: "SUCCESS" }, at("2026-12-08T10:05:00.000Z"))).toBe(false);
    expect(counterNeedsLiveCheck({ ...base, status: "FAILED" }, at("2026-12-08T10:05:00.000Z"))).toBe(false);
    expect(counterNeedsLiveCheck({ ...base, counter: { ...base.counter, cancelledAt: "2026-12-08T10:02:00.000Z" } }, at("2026-12-08T10:05:00.000Z"))).toBe(false);
  });
});
