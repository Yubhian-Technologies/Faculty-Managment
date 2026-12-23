import { describe, expect, it } from "vitest";
import { resolveRoleDefinitions, roleAcceptsPerson, roleKeyFromLabel, validateRoleDefinitions } from "./roles";
import { cleanSharedWith, computeVisibleTo, labDisplayName, labNameKey, labUsableBy, validateStaff } from "./labRules";

describe("lab roles", () => {
  it("a department that never customised them gets Lab In-charge and Lab Programmer", () => {
    expect(resolveRoleDefinitions(null).map((r) => r.label)).toEqual(["Lab In-charge", "Lab Programmer"]);
    expect(resolveRoleDefinitions([]).map((r) => r.label)).toEqual(["Lab In-charge", "Lab Programmer"]);
  });

  it("returns copies, so a caller can never edit the shared defaults", () => {
    const a = resolveRoleDefinitions(null);
    a[0].label = "changed";
    expect(resolveRoleDefinitions(null)[0].label).toBe("Lab In-charge");
  });

  it("a saved list replaces the defaults", () => {
    const saved = [{ key: "tech", label: "Technician", allows: "ANY" as const }];
    expect(resolveRoleDefinitions(saved)).toEqual(saved);
  });

  it("builds keys from labels and keeps an existing key when the label is renamed", () => {
    expect(roleKeyFromLabel("Lab  Assistant (Night)")).toBe("lab-assistant-night");
    const out = validateRoleDefinitions([{ key: "incharge", label: "Lab Head", allows: "FACULTY" }, { label: "Lab Assistant" }]);
    expect(out.ok && out.roles.map((r) => r.key)).toEqual(["incharge", "lab-assistant"]);
  });

  it("rejects duplicates, blanks, an empty list and too many roles", () => {
    expect(validateRoleDefinitions([])).toMatchObject({ ok: false });
    expect(validateRoleDefinitions([{ label: " " }])).toMatchObject({ ok: false });
    expect(validateRoleDefinitions([{ label: "Tech" }, { label: "tech" }])).toMatchObject({ ok: false });
    expect(validateRoleDefinitions(Array.from({ length: 13 }, (_, i) => ({ label: `R${i}` })))).toMatchObject({ ok: false });
  });

  it("numbers a new role whose key would collide", () => {
    const out = validateRoleDefinitions([{ label: "Lab-Tech" }, { label: "Lab Tech" }]);
    expect(out.ok && out.roles.map((r) => r.key)).toEqual(["lab-tech", "lab-tech-2"]);
  });

  it("an unknown 'allows' value falls back to ANY", () => {
    const out = validateRoleDefinitions([{ label: "X", allows: "ROBOT" }]);
    expect(out.ok && out.roles[0].allows).toBe("ANY");
  });

  it("roleAcceptsPerson honours the role's audience", () => {
    expect(roleAcceptsPerson({ key: "k", label: "L", allows: "FACULTY" }, "SUPPORTING_STAFF")).toBe(false);
    expect(roleAcceptsPerson({ key: "k", label: "L", allows: "ANY" }, "SUPPORTING_STAFF")).toBe(true);
  });
});

describe("lab rules", () => {
  const roles = resolveRoleDefinitions(null);

  it("visibleTo is the owner then each shared department once", () => {
    expect(computeVisibleTo("AI", ["CSE", "AI", "", "CSE", "IT"])).toEqual(["AI", "CSE", "IT"]);
    expect(cleanSharedWith("AI", ["AI", "CSE", "CSE"])).toEqual(["CSE"]);
  });

  it("a lab is usable by its owner and by departments it is shared with, never when inactive", () => {
    const lab = { department: "AI", sharedWith: ["CSE"], isActive: true };
    expect(labUsableBy(lab, ["AI"])).toBe(true);
    expect(labUsableBy(lab, ["CSE"])).toBe(true);
    expect(labUsableBy(lab, ["IT"])).toBe(false);
    expect(labUsableBy({ ...lab, isActive: false }, ["AI"])).toBe(false);
  });

  it("names compare ignoring case and spacing", () => {
    expect(labNameKey("  Data   Analytics Lab ")).toBe(labNameKey("data analytics lab"));
  });

  it("shows the room code before the name", () => {
    expect(labDisplayName({ name: "Juniper Lab", roomCode: "C-114" })).toBe("C-114 Juniper Lab");
    expect(labDisplayName({ name: "Juniper Lab" })).toBe("Juniper Lab");
  });

  it("accepts two in-charges (C-114 has two) and copies the role label", () => {
    const out = validateStaff(
      [
        { roleKey: "incharge", personType: "FACULTY", personId: "f1", personName: "M. Bhargavi" },
        { roleKey: "incharge", personType: "FACULTY", personId: "f2", personName: "J. Sai Divya" },
        { roleKey: "programmer", personType: "SUPPORTING_STAFF", personId: "s1", personName: "S. Susmitha" },
      ],
      roles
    );
    expect(out.ok && out.staff.map((s) => s.roleLabel)).toEqual(["Lab In-charge", "Lab In-charge", "Lab Programmer"]);
  });

  it("rejects an unknown role, a wrong kind of person, a missing person and the same person twice", () => {
    expect(validateStaff([{ roleKey: "ghost", personType: "FACULTY", personId: "f1" }], roles)).toMatchObject({ ok: false });
    expect(validateStaff([{ roleKey: "incharge", personType: "SUPPORTING_STAFF", personId: "s1" }], roles)).toMatchObject({ ok: false });
    expect(validateStaff([{ roleKey: "incharge", personType: "FACULTY" }], roles)).toMatchObject({ ok: false });
    const dup = { roleKey: "incharge", personType: "FACULTY", personId: "f1", personName: "A" };
    expect(validateStaff([dup, dup], roles)).toMatchObject({ ok: false });
  });
});
