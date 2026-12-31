import { describe, expect, it } from "vitest";
import { isLapsedRequest } from "./rules";

describe("isLapsedRequest", () => {
  it("is a waiting request whose date has passed", () => {
    expect(isLapsedRequest({ status: "PENDING", date: "2026-12-30" }, "2026-12-31")).toBe(true);
  });
  it("is not a request for today or later", () => {
    expect(isLapsedRequest({ status: "PENDING", date: "2026-12-31" }, "2026-12-31")).toBe(false);
    expect(isLapsedRequest({ status: "PENDING", date: "2027-01-02" }, "2026-12-31")).toBe(false);
  });
  it("leaves answered requests alone", () => {
    expect(isLapsedRequest({ status: "ACCEPTED", date: "2026-12-01" }, "2026-12-31")).toBe(false);
    expect(isLapsedRequest({ status: "DECLINED", date: "2026-12-01" }, "2026-12-31")).toBe(false);
  });
});
