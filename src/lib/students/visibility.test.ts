import { describe, expect, it } from "vitest";
import { buildRecordProfile } from "@/lib/mentoring/profileRecord";
import { ROSTER_FIELDS } from "@/lib/students/rosterFields";
import { DATA_FIELDS, VISIBILITY_COLUMNS, cleanHiddenInput, columnOf, defaultHidden, hiddenKeysOf, redactStudent, storedHidden } from "./visibility";

describe("Student Data Visibility rules", () => {
  it("never hides identity and only names real roster fields", () => {
    const known = new Set(ROSTER_FIELDS.map((f) => f.key));
    const all = DATA_FIELDS.flatMap((f) => f.keys);
    expect(new Set(all).size).toBe(all.length);
    for (const key of ["name", "rollNumber", "department", "year", "section", "status", "profilePhotoUrl"]) expect(all).not.toContain(key);
    expect(all.filter((k) => !known.has(k) && !["permanentAddressSameAsTemporary", "subCaste"].includes(k))).toEqual([]);
  });

  it("offers a tick for every roster field except the identity and class ones", () => {
    const covered = new Set(DATA_FIELDS.flatMap((f) => f.keys));
    const locked = ["rollNumber", "name", "course", "department", "secondaryDepartment", "year"];
    expect(ROSTER_FIELDS.map((f) => f.key).filter((k) => !covered.has(k))).toEqual(locked);
  });

  it("reads a choice saved by groups as the same fields", () => {
    const old = { ...defaultHidden(), HOD: ["bank", "caste", "parentContact"], LIBRARY: [] };
    const read = storedHidden({ hidden: old });
    expect(read.HOD).toEqual(["caste", "subCaste", "fatherContactNo", "motherContactNo", "guardianContact", "bankAccountNo", "bankName", "ifscCode"]);
    expect(read.LIBRARY).toContain("gender");
    expect(storedHidden({ hidden: { ...old, HOD: ["caste"] }, version: 2 }).HOD).toEqual(["caste"]);
  });

  it("leaves leadership and the College Office unrestricted", () => {
    for (const role of ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "SUPER_ADMIN"]) expect(columnOf(role)).toBeNull();
    expect(columnOf("PANEL_MEMBER")).toBe("FACULTY");
    expect(columnOf("WARDEN")).toBe("HOSTEL");
    expect(columnOf("ACCOUNTS")).toBe("OTHER");
  });

  it("redacts a copy and keeps the original", () => {
    const student = { name: "A", aadharNo: "1", mobileNo: "9" };
    expect(redactStudent(student, hiddenKeysOf(["aadharNo"]))).toEqual({ name: "A", mobileNo: "9" });
    expect(student.aadharNo).toBe("1");
  });

  it("accepts only every column with known groups", () => {
    expect(cleanHiddenInput(defaultHidden())).toEqual(defaultHidden());
    expect(cleanHiddenInput({ ...defaultHidden(), HOD: ["nope"] })).toBeNull();
    expect(cleanHiddenInput(Object.fromEntries(VISIBILITY_COLUMNS.slice(1).map((c) => [c.id, []])))).toBeNull();
  });

  it("removes hidden details from the counselling record, with the ones derived from them", () => {
    const student = { name: "A", rollNumber: "1", caste: "BC-A", fatherContactNo: "9876543210", mobileNo: "9876543211", aadharNo: "123412341234" };
    const hidden = hiddenKeysOf(["caste", "fatherContactNo", "aadharNo"]);
    const profile = buildRecordProfile(student, { fatherLandline: "08816", hod_category: "SC" }, false, hidden);
    const keys = profile.groups.flatMap((g) => g.fields.map((f) => f.key));
    expect(keys).not.toContain("category");
    expect(keys).not.toContain("fatherContactNo");
    expect(keys).toContain("mobileNo");
    const text = JSON.stringify(profile);
    for (const secret of ["BC-A", "9876543210", "123412341234", "08816", "\"SC\""]) expect(text).not.toContain(secret);
    expect(JSON.stringify(buildRecordProfile(student))).toContain("9876543210");
  });
});
