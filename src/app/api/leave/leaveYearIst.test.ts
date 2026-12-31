import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { getISTParts } from "@/lib/attendance/istTime";

// The server runs in UTC: "this year" must be India's, so the new year's balances show from midnight IST on 1 January,
// not from 05:30 IST (UTC midnight).
const ROUTES = ["balances/route.ts", "profile/route.ts", "permissions/cl-deductions/route.ts"];

describe("leave routes take this year from the India date", () => {
  it.each(ROUTES)("%s does not use the server's own year", (path) => {
    const src = readFileSync(new URL(`./${path}`, import.meta.url), "utf8");
    expect(src).not.toMatch(/new Date\(\)\.getFullYear\(\)/);
    expect(src).toContain("getISTParts().year");
  });

  it("00:10 IST on 1 January is already the new year", () => {
    expect(getISTParts(new Date("2026-12-31T18:40:00Z")).year).toBe(2027);
    expect(getISTParts(new Date("2026-12-31T18:20:00Z")).year).toBe(2026);
  });
});
