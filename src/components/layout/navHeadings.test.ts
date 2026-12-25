import { describe, expect, it } from "vitest";
import { filterVisibleNavItems, getCollegeAdminNavItems, getNavItemsForContext, getNavItemsForRole, getRolesWithNavModules } from "./navConfig";

// A sidebar heading (module) must appear once: a second "Administration" heading further down, holding one stray item,
// is what a College Admin saw. Checked for every role's menu as it is drawn.

function repeatedHeadings(items: { section?: string }[]): string[] {
  const seen = new Set<string>();
  const repeated = new Set<string>();
  for (const i of items) {
    if (!i.section) continue;
    if (seen.has(i.section)) repeated.add(i.section);
    seen.add(i.section);
  }
  return [...repeated];
}

describe("sidebar headings appear once", () => {
  it("in the College Admin menu", () => {
    const items = filterVisibleNavItems(getCollegeAdminNavItems(), [], [], "COLLEGE_ADMIN", true);
    expect(repeatedHeadings(items)).toEqual([]);
  });

  it("keeps the College Admin's Leave Adjustment Requests under the one Administration heading", () => {
    const items = filterVisibleNavItems(getCollegeAdminNavItems(), [], [], "COLLEGE_ADMIN", true);
    const heading = (label: string) => {
      const idx = items.findIndex((i) => i.label === label);
      for (let k = idx; k >= 0; k--) if (items[k].section) return items[k].section;
      return undefined;
    };
    expect(heading("Leave Adjustment Requests")).toBe("Administration");
    expect(heading("Audit Logs")).toBe("Administration");
  });

  for (const role of getRolesWithNavModules().filter((r) => r !== "PANEL_MEMBER" && r !== "COLLEGE_ADMIN")) {
    it(`in the ${role} menu when worked as a seat of a faculty login`, () => {
      const items = filterVisibleNavItems(getNavItemsForContext("PANEL_MEMBER", [role], role), [], [], "PANEL_MEMBER", true);
      expect(repeatedHeadings(items)).toEqual([]);
    });
  }

  for (const role of getRolesWithNavModules()) {
    it(`in the ${role} menu`, () => {
      const items = role === "COLLEGE_ADMIN"
        ? filterVisibleNavItems(getCollegeAdminNavItems(), [], [], role, true)
        : filterVisibleNavItems(getNavItemsForRole(role), [], [], role, true);
      expect(repeatedHeadings(items)).toEqual([]);
    });
  }
});
