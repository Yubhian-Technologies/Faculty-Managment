import { beforeEach, describe, expect, it } from "vitest";
import { resetRateLimits } from "@/lib/security/rateLimit";
import { THEATRE_LIMITS, theatreRateLimited } from "./http";

describe("theatre rate limits (per student, per minute)", () => {
  beforeEach(() => resetRateLimits());

  it("lets a student book within the budget and answers 429 with Retry-After beyond it", async () => {
    const t = 1_000_000;
    for (let i = 0; i < THEATRE_LIMITS.book; i++) expect(theatreRateLimited("book", "u1", t + i)).toBeNull();
    const r = theatreRateLimited("book", "u1", t + 100)!;
    expect(r.status).toBe(429);
    expect(Number(r.headers.get("Retry-After"))).toBeGreaterThanOrEqual(1);
    expect(((await r.json()) as { code: string }).code).toBe("RATE_LIMITED");
  });

  it("one student's flood never limits another student, and each action has its own budget", () => {
    const t = 2_000_000;
    for (let i = 0; i <= THEATRE_LIMITS.book; i++) theatreRateLimited("book", "u1", t);
    expect(theatreRateLimited("book", "u2", t)).toBeNull();
    expect(theatreRateLimited("hold", "u1", t)).toBeNull();
    expect(theatreRateLimited("cancel", "u1", t)).toBeNull();
  });

  it("the budget comes back after the minute", () => {
    const t = 3_000_000;
    for (let i = 0; i <= THEATRE_LIMITS.cancel; i++) theatreRateLimited("cancel", "u1", t);
    expect(theatreRateLimited("cancel", "u1", t + 1000)).not.toBeNull();
    expect(theatreRateLimited("cancel", "u1", t + 61_000)).toBeNull();
  });
});
