import { describe, expect, it } from "vitest";
import { nextPick } from "./pick";

describe("nextPick: the picked periods stay one continuous stretch", () => {
  it("starts with the first tap", () => {
    expect(nextPick([], 4)).toEqual([4]);
  });
  it("grows beside the stretch, in order", () => {
    expect(nextPick([4], 5)).toEqual([4, 5]);
    expect(nextPick([4, 5], 3)).toEqual([3, 4, 5]);
  });
  it("starts a new stretch when the tap is away from it", () => {
    expect(nextPick([3, 4], 7)).toEqual([7]);
    expect(nextPick([3, 4], 6)).toEqual([6]);
  });
  it("shrinks from an end", () => {
    expect(nextPick([3, 4, 5], 5)).toEqual([3, 4]);
    expect(nextPick([3, 4, 5], 3)).toEqual([4, 5]);
    expect(nextPick([4], 4)).toEqual([]);
  });
  it("cuts the stretch at a period inside it", () => {
    expect(nextPick([3, 4, 5, 6], 4)).toEqual([3, 4]);
  });
});
