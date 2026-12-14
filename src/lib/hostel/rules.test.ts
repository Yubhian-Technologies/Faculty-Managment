import { describe, expect, it } from "vitest";
import { bedProblem, blockGenderOf, canWorkOnBlock, checkAllotable, cleanBlockInput, cleanRoomInput, minBedsAllowed, roomNumbersForFloor } from "./rules";

const boysBlock = { gender: "BOYS" as const, active: true, name: "A" };

describe("who can be given a bed", () => {
  it("accepts a male hosteller in a boys block", () => {
    expect(checkAllotable({ hosteller: true, gender: "Male" }, boysBlock).ok).toBe(true);
  });
  it("refuses a day scholar, the other gender, a missing gender and a student who left", () => {
    expect(checkAllotable({ hosteller: false, gender: "Male" }, boysBlock).ok).toBe(false);
    expect(checkAllotable({ hosteller: true, gender: "Female" }, boysBlock).ok).toBe(false);
    expect(checkAllotable({ hosteller: true }, boysBlock).ok).toBe(false);
    expect(checkAllotable({ hosteller: true, gender: "Male", status: "DISCONTINUED" }, boysBlock).ok).toBe(false);
    expect(checkAllotable({ hosteller: true, gender: "Male" }, { ...boysBlock, active: false }).ok).toBe(false);
  });
  it("maps gender to a block type", () => {
    expect(blockGenderOf("Male")).toBe("BOYS");
    expect(blockGenderOf("female")).toBe("GIRLS");
    expect(blockGenderOf("Other")).toBeNull();
  });
});

describe("who can work on a block", () => {
  const block = { wardenUids: ["w1"] };
  it("lets Administration and the Deputy Chief Warden work on every block", () => {
    expect(canWorkOnBlock({ role: "ADMINISTRATION", uid: "x" }, block)).toBe(true);
    expect(canWorkOnBlock({ role: "DEPUTY_CHIEF_WARDEN", uid: "x" }, block)).toBe(true);
  });
  it("limits a Warden to their own blocks", () => {
    expect(canWorkOnBlock({ role: "WARDEN", uid: "w1" }, block)).toBe(true);
    expect(canWorkOnBlock({ role: "WARDEN", uid: "w2" }, block)).toBe(false);
    expect(canWorkOnBlock({ role: "HOSTEL", uid: "w1" }, block)).toBe(false);
  });
});

describe("input cleaning", () => {
  it("cleans a block", () => {
    expect(cleanBlockInput({ name: "  Block  A ", code: "a-1", gender: "BOYS", floors: 4 })).toEqual({ ok: true, value: { name: "Block A", code: "A1", gender: "BOYS", floors: 4 } });
    expect(cleanBlockInput({ name: "A", code: "A", gender: "x", floors: 4 }).ok).toBe(false);
    expect(cleanBlockInput({ name: "A", code: "A", gender: "GIRLS", floors: 0 }).ok).toBe(false);
  });
  it("keeps a room on a floor the block has", () => {
    expect(cleanRoomInput({ floor: 2, roomNo: "201", beds: 4, ac: true }, 3)).toEqual({ ok: true, value: { floor: 2, roomNo: "201", ac: true, beds: 4 } });
    expect(cleanRoomInput({ floor: 3, roomNo: "301", beds: 4 }, 3).ok).toBe(false);
    expect(cleanRoomInput({ floor: 0, roomNo: "G01", beds: 0 }, 3).ok).toBe(false);
  });
  it("numbers the rooms of a floor", () => {
    expect(roomNumbersForFloor(0, 2)).toEqual(["G01", "G02"]);
    expect(roomNumbersForFloor(2, 3)).toEqual(["201", "202", "203"]);
    expect(roomNumbersForFloor(1, 2, 11)).toEqual(["111", "112"]);
  });
  it("checks a bed number and the smallest bed count a room may shrink to", () => {
    expect(bedProblem({ beds: 4, active: true }, 4)).toBeNull();
    expect(bedProblem({ beds: 4, active: true }, 5)).not.toBeNull();
    expect(bedProblem({ beds: 4, active: false }, 1)).not.toBeNull();
    expect(minBedsAllowed([1, 3])).toBe(3);
    expect(minBedsAllowed([])).toBe(1);
  });
});
