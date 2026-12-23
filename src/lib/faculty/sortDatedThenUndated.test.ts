import { describe, expect, it } from "vitest";
import { sortDatedThenUndated } from "./latestFirst";

describe("sortDatedThenUndated", () => {
  const key = (x: { d: string }) => x.d;
  it("puts dated records newest first and undated ones after them, in their own order", () => {
    const out = sortDatedThenUndated([{ d: "" }, { d: "2025-01-01" }, { d: "" }, { d: "2026-06-01" }].map((x, i) => ({ ...x, i })), key).map((x) => x.i);
    expect(out).toEqual([3, 1, 0, 2]);
  });
  it("keeps equal dates in order and does not mutate", () => {
    const list = [{ d: "2026-01-01", n: 1 }, { d: "2026-01-01", n: 2 }];
    expect(sortDatedThenUndated(list, key).map((x) => x.n)).toEqual([1, 2]);
    expect(list.map((x) => x.n)).toEqual([1, 2]);
  });
});
