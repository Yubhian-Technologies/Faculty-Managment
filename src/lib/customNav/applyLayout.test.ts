import { describe, expect, it } from "vitest";
import { applyNavLayout, customPagesToNavItems } from "./applyLayout";
import type { NavItem } from "@/components/layout/navConfig";

const item = (href: string, section?: string): NavItem => ({ label: href, href, iconName: "X", roles: ["HOD"], section });
const base = [item("/a"), item("/b", "Staff"), item("/c"), item("/d", "Reports"), item("/e")];
const hrefs = (xs: NavItem[]) => xs.map((x) => x.href);

describe("applyNavLayout", () => {
  it("returns the input untouched with no order and no custom tabs", () => {
    expect(applyNavLayout(base, {})).toBe(base);
  });

  it("sorts by the saved order and keeps unlisted tabs after the listed ones, each with its own module", () => {
    const out = applyNavLayout(base, { order: ["/e", "/a"] });
    // Reports (/e first) then General (/a) then Staff; unlisted /d joins Reports.
    expect(hrefs(out)).toEqual(["/e", "/d", "/a", "/b", "/c"]);
  });

  it("recomputes section headers and keeps each module in one block (no module shown twice)", () => {
    const out = applyNavLayout(base, { order: ["/d", "/b", "/a"] });
    // Modules in the order they first appear (Reports, Staff, General); unlisted /e and /c join their own module.
    expect(out.map((x) => [x.href, x.section])).toEqual([
      ["/d", "Reports"], ["/e", undefined], ["/b", "Staff"], ["/c", undefined], ["/a", undefined],
    ]);
  });

  it("a tab that moved module since the order was saved joins its new module, not the old position", () => {
    // Saved when Meetings was under Students (after WhatsApp); it is under Academics now.
    const nav = [
      item("/dash"),
      item("/students", "Students"), item("/whatsapp"), item("/counselling"),
      item("/faculty", "Faculty & Staff"), item("/leave"),
      item("/courses", "Academics"), item("/calendar"), item("/meetings"), item("/mid"),
    ];
    const order = ["/dash", "/students", "/whatsapp", "/meetings", "/counselling", "/faculty", "/leave", "/courses", "/calendar", "/mid"];
    const out = applyNavLayout(nav, { order });
    expect(out.map((x) => [x.href, x.section])).toEqual([
      ["/dash", undefined],
      ["/students", "Students"], ["/whatsapp", undefined], ["/counselling", undefined],
      ["/faculty", "Faculty & Staff"], ["/leave", undefined],
      ["/courses", "Academics"], ["/calendar", undefined], ["/meetings", undefined], ["/mid", undefined],
    ]);
    // Two moved tabs together go back together, in default order.
    const nav2 = [...nav.slice(0, 8), item("/monthly"), ...nav.slice(8)];
    const out2 = applyNavLayout(nav2, { order: ["/dash", "/students", "/whatsapp", "/monthly", "/meetings", "/counselling", "/faculty", "/leave", "/courses", "/calendar", "/mid"] });
    expect(hrefs(out2)).toEqual(["/dash", "/students", "/whatsapp", "/counselling", "/faculty", "/leave", "/courses", "/calendar", "/monthly", "/meetings", "/mid"]);
    // Every header appears once.
    const headers = out.map((x) => x.section).filter(Boolean);
    expect(new Set(headers).size).toBe(headers.length);
  });

  it("keeps the Dashboard first when the saved order does not list it (a College Admin's pages sit under /college-admin)", () => {
    const nav = [
      item("/dash"),
      item("/students", "Students"), item("/whatsapp"),
      item("/admin", "Administration"), item("/audit"),
      item("/faculty", "Faculty & Staff"), item("/leave"),
    ];
    // The order was saved for the Principal's own URLs: it lists some tabs but not the Dashboard.
    const out = applyNavLayout(nav, { order: ["/students", "/whatsapp", "/admin", "/audit"] });
    expect(hrefs(out)[0]).toBe("/dash");
    expect(out.map((x) => [x.href, x.section])).toEqual([
      ["/dash", undefined],
      ["/students", "Students"], ["/whatsapp", undefined],
      ["/admin", "Administration"], ["/audit", undefined],
      ["/faculty", "Faculty & Staff"], ["/leave", undefined],
    ]);
  });
  it("inserts a custom tab at its saved position, inheriting the section it lands in", () => {
    const custom = [item("/pages/p1")];
    const out = applyNavLayout(base, { order: ["/a", "/b", "/pages/p1", "/c"], customItems: custom });
    expect(hrefs(out).slice(0, 4)).toEqual(["/a", "/b", "/pages/p1", "/c"]);
    expect(out[2].section).toBeUndefined(); // same module (Staff) as /b
  });

  it("gives a custom tab with its own section a header, and appends one with no saved position", () => {
    const out = applyNavLayout(base, { customItems: [{ ...item("/pages/p2"), section: "Notices" }] });
    expect(out[out.length - 1]).toMatchObject({ href: "/pages/p2", section: "Notices" });
  });

  it("drops hidden custom tabs and ignores order entries for tabs the login doesn't have", () => {
    const out = applyNavLayout(base, { order: ["/zzz", "/pages/p1"], customItems: [item("/pages/p1")], hiddenHrefs: ["/pages/p1"] });
    expect(hrefs(out)).toEqual(hrefs(base));
  });

  it("does not duplicate a custom tab already in the list", () => {
    const withCustom = [...base, item("/pages/p1")];
    const out = applyNavLayout(withCustom, { customItems: [item("/pages/p1")], order: ["/pages/p1"] });
    expect(hrefs(out).filter((h) => h === "/pages/p1")).toHaveLength(1);
  });
});

describe("customPagesToNavItems", () => {
  const pages = [
    { id: "1", title: "Notices", iconName: "Bell", roles: ["HOD"] },
    { id: "2", title: "Finance", iconName: "Wallet", roles: ["PRINCIPAL"], section: "Money" },
  ];
  it("keeps only pages for a held role and maps them to nav items", () => {
    const out = customPagesToNavItems(pages, ["HOD", "PANEL_MEMBER"], (id) => `/pages/${id}`);
    expect(out).toEqual([{ label: "Notices", href: "/pages/1", iconName: "Bell", roles: ["HOD"], section: undefined }]);
  });
});

describe("applyNavLayout edits", () => {
  it("groups a moved tab with its new section, so no heading is shown twice", () => {
    const out = applyNavLayout(base, { edits: [{ href: "/e", section: "Staff" }], order: ["/a", "/b", "/c", "/d", "/e"] });
    expect(out.map((x) => x.section).filter(Boolean)).toEqual(["Staff", "Reports"]);
    expect(hrefs(out)).toEqual(["/a", "/b", "/c", "/e", "/d"]);
  });

  it("renames a tab and puts it under another section", () => {
    const out = applyNavLayout(base, { order: ["/a", "/b", "/e", "/c", "/d"], edits: [{ href: "/e", label: "Five", section: "Staff" }] });
    expect(out.map((x) => [x.href, x.label, x.section])).toEqual([
      ["/a", "/a", undefined], ["/b", "/b", "Staff"], ["/e", "Five", undefined], ["/c", "/c", undefined], ["/d", "/d", "Reports"],
    ]);
  });
});
