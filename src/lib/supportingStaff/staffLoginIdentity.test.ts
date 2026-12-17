import { describe, expect, it } from "vitest";
import { isStaffPlaceholderEmail, mobileFromIdentifier, staffLoginEmailFor } from "./staffLoginIdentity";

describe("mobileFromIdentifier", () => {
  it.each([
    ["9876543210", "9876543210"],
    [" +91 98765 43210 ", "9876543210"],
    ["919876543210", "9876543210"],
    ["09876543210", "9876543210"],
    ["(98765)-43210", "9876543210"],
  ])("reads %j as a mobile number", (typed, expected) => {
    expect(mobileFromIdentifier(typed)).toBe(expected);
  });

  it.each(["24PA1A1222", "VWU0042", "EMP-001", "12345", "5876543210", "98765432101", "", "a9876543210", "name@x.com"])(
    "does not treat %j as a mobile number",
    (typed) => {
      expect(mobileFromIdentifier(typed)).toBe("");
    },
  );
});

describe("staff sign-in address", () => {
  it("names the record, never the number, and is recognised as a placeholder", () => {
    expect(staffLoginEmailFor("AbC123")).toBe("staff.abc123@staff.internal");
    expect(isStaffPlaceholderEmail("staff.abc123@staff.internal")).toBe(true);
    expect(isStaffPlaceholderEmail("someone@vit.edu")).toBe(false);
  });
});
