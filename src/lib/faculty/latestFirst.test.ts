import { describe, expect, it } from "vitest";
import { dateSortKey, sortLatestFirst } from "./latestFirst";

describe("dateSortKey", () => {
  it("reads a full date, a month, a year, or nothing", () => {
    expect(dateSortKey("2026-06-30")).toBe("2026-06-30");
    expect(dateSortKey("2026-06")).toBe("2026-06-00");
    expect(dateSortKey(undefined, 2024)).toBe("2024-00-00");
    expect(dateSortKey("not a date")).toBe("");
    expect(dateSortKey(undefined, undefined)).toBe("");
  });
});

describe("sortLatestFirst", () => {
  const key = (r: { d?: string; y?: number }) => dateSortKey(r.d, r.y);

  it("puts the newest first, a year-only record after the dated ones of that year, and undated ones after them in stored order", () => {
    const rows = [{ n: "a", d: "2025-05-01" }, { n: "b" }, { n: "c", d: "2026-01-10" }, { n: "d", y: 2025 }, { n: "e" }];
    expect(sortLatestFirst(rows, key).map((r) => r.n)).toEqual(["c", "a", "d", "b", "e"]);
  });

  it("keeps the stored order for equal dates, accepts undefined, and never mutates", () => {
    const rows = [{ n: "a", d: "2026-01-01" }, { n: "b", d: "2026-01-01" }];
    expect(sortLatestFirst(rows, key).map((r) => r.n)).toEqual(["a", "b"]);
    expect(sortLatestFirst(undefined, key)).toEqual([]);
    expect(rows.map((r) => r.n)).toEqual(["a", "b"]);
  });
});
