import { describe, expect, it } from "vitest";
import { fieldChanges } from "./fieldChanges";
import { changedSinceLoaded } from "@/lib/firestore/staleWrite";

describe("fieldChanges", () => {
  it("records before and after, skips unchanged values, hides identity and bank numbers", () => {
    const before = { mobileNo: "9000000000", status: "ACTIVE", aadharNo: "111122223333", panNo: "ABCDE1234F", joiningDate: new Date("2020-01-02T00:00:00Z") };
    const changes = fieldChanges(before, {
      mobileNo: "9111111111", status: "ACTIVE", aadharNo: "444455556666", panNo: "ABCDE1234F",
      joiningDate: new Date("2020-01-02T00:00:00Z"), updatedAt: new Date(),
    });
    expect(changes).toEqual({ mobileNo: { from: "9000000000", to: "9111111111" }, aadharNo: "changed" });
  });

  it("names a profile by its section only", () => {
    expect(fieldChanges({ academicProfile: { books: [] } }, { "academicProfile.books": [{ title: "x" }] })).toEqual({ "academicProfile.books": "changed" });
    expect(fieldChanges({}, { technicalProfile: { a: 1 } })).toEqual({ technicalProfile: "changed" });
  });
});

describe("changedSinceLoaded", () => {
  const stored = { _seconds: 100, _nanoseconds: 5_000_000 };
  it("matches the same instant in any form, and judges nothing when either side has none", () => {
    expect(changedSinceLoaded(stored, { _seconds: 100, _nanoseconds: 5_000_000 })).toBe(false);
    expect(changedSinceLoaded(new Date(100005), stored)).toBe(false);
    expect(changedSinceLoaded(new Date(100006), stored)).toBe(true);
    expect(changedSinceLoaded(stored, undefined)).toBe(false);
    expect(changedSinceLoaded(undefined, stored)).toBe(false);
  });
});
