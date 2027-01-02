import { describe, expect, it } from "vitest";
import { NAV_ITEMS, isNavItemActive } from "./navConfig";

const items = NAV_ITEMS.filter((i) => i.roles.includes("LIBRARY"));
const lit = (path: string) => items.filter((i) => isNavItemActive(i, path, items)).map((i) => i.label);

describe("Library menu", () => {
  it("lights only the section a sub-page belongs to, never Dashboard as well", () => {
    expect(lit("/library")).toEqual(["Dashboard"]);
    expect(lit("/library/configs/shifts/m")).toEqual(["Library Configs"]);
    expect(lit("/library/books/import")).toEqual(["Book Catalog"]);
    expect(lit("/library/staff/new")).toEqual(["Staff"]);
    expect(lit("/library/purchase-clearance/new")).toEqual(["Purchase Clearance"]);
    expect(lit("/library/profile/personal/edit")).toEqual(["My Profile"]);
  });

  it("has My Unit and no Certificate Requests", () => {
    expect(items.map((i) => i.label)).toContain("My Unit");
    expect(items.map((i) => i.label)).not.toContain("Certificate Requests");
  });
});
