import { describe, expect, it } from "vitest";
import { canClaimTransfer, isStuckTransfer, TRANSFER_STUCK_AFTER_MS } from "./transferClaim";

const now = 1_000_000_000_000;
const processing = (age: number) => ({ status: "PROCESSING", decidedAt: new Date(now - age) });

describe("transfer claim", () => {
  it("a waiting request takes any action", () => {
    for (const a of ["accept", "reject", "cancel"] as const) expect(canClaimTransfer({ status: "PENDING" }, a, now)).toBe(true);
  });
  it("a request being processed is not taken until it is stuck, and then only by Accept", () => {
    expect(canClaimTransfer(processing(60_000), "accept", now)).toBe(false);
    const old = processing(TRANSFER_STUCK_AFTER_MS);
    expect(isStuckTransfer(old, now)).toBe(true);
    expect(canClaimTransfer(old, "accept", now)).toBe(true);
    expect(canClaimTransfer(old, "reject", now)).toBe(false);
    expect(canClaimTransfer(old, "cancel", now)).toBe(false);
  });
  it("a decided request takes nothing", () => {
    for (const status of ["ACCEPTED", "REJECTED", "CANCELLED"]) expect(canClaimTransfer({ status }, "accept", now)).toBe(false);
  });
});
