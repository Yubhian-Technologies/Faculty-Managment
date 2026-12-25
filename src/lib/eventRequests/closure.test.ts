import { describe, expect, it } from "vitest";
import { closureBlockedReason, closureInputSchema } from "./rules";

describe("event closure", () => {
  const req = (status: "PENDING" | "APPROVED") => ({ status, payload: { endDate: "2026-12-12" } }) as Parameters<typeof closureBlockedReason>[0];
  it("opens only on an approved request, after the event's last day", () => {
    expect(closureBlockedReason(req("PENDING"), "2026-12-20")).toBeTruthy();
    expect(closureBlockedReason(req("APPROVED"), "2026-12-12")).toBeTruthy();
    expect(closureBlockedReason(req("APPROVED"), "2026-12-13")).toBeNull();
  });
  it("can be sent again only when Accounts returned it", () => {
    const closed = (s: string) => ({ status: "APPROVED", payload: { endDate: "2026-12-12", closure: { status: s } } }) as Parameters<typeof closureBlockedReason>[0];
    expect(closureBlockedReason(closed("PENDING"), "2026-12-13")).toBeTruthy();
    expect(closureBlockedReason(closed("VERIFIED"), "2026-12-13")).toBeTruthy();
    expect(closureBlockedReason(closed("RETURNED"), "2026-12-13")).toBeNull();
  });
  it("needs the certificate and the outcomes; allowances and bills are checked per kind by the service", () => {
    expect(closureInputSchema.safeParse({ certificateUrl: "https://c", outcomes: "o", travelAllowance: 0, dailyAllowance: 500 }).success).toBe(true);
    expect(closureInputSchema.safeParse({ certificateUrl: "https://c", outcomes: "o", bills: [{ particulars: "Hall", amount: 1000, proofUrl: "https://p" }] }).success).toBe(true);
    expect(closureInputSchema.safeParse({ certificateUrl: "https://c", outcomes: "o", bills: [{ particulars: "Hall", amount: 1000 }] }).success).toBe(false); // a bill needs its image
    expect(closureInputSchema.safeParse({ certificateUrl: "", outcomes: "o" }).success).toBe(false); // the certificate is required
    expect(closureInputSchema.safeParse({ outcomes: "o" }).success).toBe(false);
    expect(closureInputSchema.safeParse({ certificateUrl: "https://c", outcomes: "" }).success).toBe(false);
    expect(closureInputSchema.safeParse({ certificateUrl: "https://c", outcomes: "o", travelAllowance: -1 }).success).toBe(false);
    expect(closureInputSchema.safeParse({ certificateUrl: "https://c", outcomes: "o", bills: [{ particulars: "", amount: 5 }] }).success).toBe(false);
  });
});
