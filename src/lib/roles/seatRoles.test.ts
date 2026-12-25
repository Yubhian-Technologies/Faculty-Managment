import { describe, expect, it } from "vitest";
import { canAssignSeat, canHoldSeat, holdsRole, isSingletonSeatRole, orderHeldRoles, pickEffectiveRole, roleMatchesSeat, SEAT_ROLES, vicePrincipalHolderTitle, vicePrincipalTitle } from "./seatRoles";
import { getNavItemsForContext, getNavItemsForRoles, getWorkContexts, isPersonalNavItem, resolveWorkContext } from "@/components/layout/navConfig";

describe("pickEffectiveRole", () => {
  it("treats a faculty member who is also an HOD as an HOD where the endpoint accepts both", () => {
    expect(pickEffectiveRole(["HOD", "PANEL_MEMBER"], ["PANEL_MEMBER", "HOD"])).toBe("HOD");
  });
  it("uses the faculty role for a faculty-only endpoint", () => {
    expect(pickEffectiveRole(["HOD", "PANEL_MEMBER"], ["PANEL_MEMBER"])).toBe("PANEL_MEMBER");
  });
  it("denies when no held role is allowed", () => {
    expect(pickEffectiveRole(["PANEL_MEMBER"], ["PRINCIPAL"])).toBeNull();
  });
  it("picks the most senior of several seats", () => {
    expect(pickEffectiveRole(orderHeldRoles("PANEL_MEMBER", ["HOD", "VICE_PRINCIPAL"]), ["HOD", "VICE_PRINCIPAL"])).toBe("VICE_PRINCIPAL");
  });
});

describe("seat rules", () => {
  it("only supporting/office can't be HOD; anyone can be Principal or Library", () => {
    expect(canHoldSeat("PANEL_MEMBER", "HOD")).toBe(true);
    expect(canHoldSeat("COLLEGE_STAFF", "HOD")).toBe(false);
    expect(canHoldSeat("COLLEGE_OFFICE", "HOD")).toBe(false);
    expect(canHoldSeat("COLLEGE_STAFF", "LIBRARY")).toBe(true);
    expect(canHoldSeat("COLLEGE_OFFICE", "VICE_PRINCIPAL")).toBe(true);
  });
  it("lets all college leadership and the tiers above assign any seat, including the Principal seat", () => {
    // Every seat answers to one list now - the Principal seat carries no
    // special case, so college leadership appoints it like any other.
    expect(canAssignSeat({ role: "PRINCIPAL", realRole: "COLLEGE_ADMIN" })).toBe(true);
    expect(canAssignSeat({ role: "PRINCIPAL", realRole: "PRINCIPAL" })).toBe(true);
    expect(canAssignSeat({ role: "VICE_PRINCIPAL" })).toBe(true);
    expect(canAssignSeat({ role: "SUPER_ADMIN" })).toBe(true);
    expect(canAssignSeat({ role: "MANAGEMENT" })).toBe(true);
    expect(canAssignSeat({ role: "ADMINISTRATION" })).toBe(true);
  });
  it("judges a seat holder on the roles they hold, not just their account role", () => {
    // The usual shape: an ordinary faculty member holding a leadership seat.
    // Their account role stays PANEL_MEMBER, which on its own assigns nothing.
    expect(canAssignSeat({ role: "PANEL_MEMBER" })).toBe(false);
    expect(canAssignSeat({ role: "PANEL_MEMBER", roles: ["PRINCIPAL", "PANEL_MEMBER"] })).toBe(true);
    expect(canAssignSeat({ role: "PANEL_MEMBER", roles: ["VICE_PRINCIPAL", "PANEL_MEMBER"] })).toBe(true);
    // A seat that grants no authority over others leaves them where they were.
    expect(canAssignSeat({ role: "PANEL_MEMBER", roles: ["LIBRARY", "PANEL_MEMBER"] })).toBe(false);
    expect(canAssignSeat({ role: "PANEL_MEMBER", roles: ["HOD", "PANEL_MEMBER"] })).toBe(false);
    // An un-normalized stored role among the held list still resolves.
    expect(canAssignSeat({ role: "PANEL_MEMBER", roles: ["COLLEGE_ADMIN", "PANEL_MEMBER"] })).toBe(true);
  });
  it("refuses everyone below college leadership", () => {
    expect(canAssignSeat({ role: "HOD" })).toBe(false);
    expect(canAssignSeat({ role: "PANEL_MEMBER" })).toBe(false);
    expect(canAssignSeat({ role: "COLLEGE_OFFICE" })).toBe(false);
    expect(canAssignSeat({ role: "ACADEMICS" })).toBe(false);
  });
});

describe("College Admin seat", () => {
  it("is a seat role, one per college, and anyone can hold it", () => {
    expect(SEAT_ROLES).toContain("COLLEGE_ADMIN");
    expect(isSingletonSeatRole("COLLEGE_ADMIN")).toBe(true);
    expect(isSingletonSeatRole("PRINCIPAL")).toBe(true);
    expect(canHoldSeat("COLLEGE_OFFICE", "COLLEGE_ADMIN")).toBe(true);
  });
  it("compares a stored College Admin role raw, so it never looks like the Principal's account", () => {
    expect(roleMatchesSeat("COLLEGE_ADMIN", "COLLEGE_ADMIN")).toBe(true);
    expect(roleMatchesSeat("COLLEGE_ADMIN", "PRINCIPAL")).toBe(false);
    expect(roleMatchesSeat("PRINCIPAL", "COLLEGE_ADMIN")).toBe(false);
    expect(roleMatchesSeat("DEPARTMENT_OFFICE", "HOD")).toBe(true);
  });
  it("gives a College Office person with the seat Principal-level access", () => {
    expect(pickEffectiveRole(orderHeldRoles("COLLEGE_OFFICE", ["COLLEGE_ADMIN"]), ["PRINCIPAL"])).toBe("PRINCIPAL");
  });
});

describe("multi-role navigation", () => {
  it("classifies personal items by href shape, not by section", () => {
    expect(isPersonalNavItem({ href: "/principal/profile" })).toBe(true);
    expect(isPersonalNavItem({ href: "/hod/leave" })).toBe(true);
    expect(isPersonalNavItem({ href: "/leave/adjustments" })).toBe(true);
    expect(isPersonalNavItem({ href: "/hod/teaching" })).toBe(true);
    // Position modules that merely look similar:
    expect(isPersonalNavItem({ href: "/principal/leave-approvals" })).toBe(false);
    expect(isPersonalNavItem({ href: "/principal/settings" })).toBe(false);
    expect(isPersonalNavItem({ href: "/college-office/staff-attendance" })).toBe(false);
    expect(isPersonalNavItem({ href: "/hod/leave/profiles" })).toBe(false);
  });

  it("gives a faculty HOD their own modules plus the HOD position modules - and no duplicate personal ones", () => {
    const items = getNavItemsForRoles("PANEL_MEMBER", ["HOD", "PANEL_MEMBER"]);
    const hrefs = items.map((i) => i.href);
    expect(hrefs).toContain("/panel/profile");
    expect(hrefs).toContain("/panel/leave");
    expect(hrefs).toContain("/hod/leave-approvals");
    expect(hrefs).toContain("/hod/faculty");
    expect(hrefs).not.toContain("/hod/profile");
    expect(hrefs).not.toContain("/hod/leave");
    expect(hrefs).not.toContain("/hod/attendance");
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(items.find((i) => i.href === "/hod")?.label).toBe("Head of Department Dashboard");
  });

  it("keeps the Principal's Settings page when it's a seat", () => {
    const hrefs = getNavItemsForRoles("PANEL_MEMBER", ["PRINCIPAL", "PANEL_MEMBER"]).map((i) => i.href);
    expect(hrefs).toContain("/principal/settings");
    expect(hrefs).toContain("/principal/role-assignments");
    expect(hrefs).not.toContain("/principal/profile");
  });

  it("is unchanged for a login with a single role", () => {
    expect(getNavItemsForRoles("PANEL_MEMBER", ["PANEL_MEMBER"]).map((i) => i.href)).toEqual(
      getNavItemsForRoles("PANEL_MEMBER").map((i) => i.href)
    );
  });
});

describe("working-as contexts", () => {
  const roles = ["PRINCIPAL", "HOD", "PANEL_MEMBER"] as never;
  it("has no contexts without seats", () => {
    expect(getWorkContexts("PANEL_MEMBER", ["PANEL_MEMBER"])).toEqual([]);
  });
  it("lists seats first, then My Work, and defaults to the most senior seat", () => {
    expect(getWorkContexts("PANEL_MEMBER", roles).map((c) => c.key)).toEqual(["PRINCIPAL", "HOD", "ME"]);
    expect(resolveWorkContext("PANEL_MEMBER", roles, undefined, "/principal")).toBe("PRINCIPAL");
  });
  it("shows only the chosen seat's modules, with personal items left to My Work", () => {
    const hrefs = getNavItemsForContext("PANEL_MEMBER", roles, "HOD").map((i) => i.href);
    expect(hrefs).toContain("/hod/leave-approvals");
    expect(hrefs).not.toContain("/panel/profile");
    expect(hrefs).not.toContain("/principal/settings");
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
  it("My Work is the primary role's own sidebar, without seat modules", () => {
    const hrefs = getNavItemsForContext("PANEL_MEMBER", roles, "ME").map((i) => i.href);
    expect(hrefs).toEqual(getNavItemsForRoles("PANEL_MEMBER").map((i) => i.href));
  });
  it("follows the page: landing on another seat's page switches to that context", () => {
    expect(resolveWorkContext("PANEL_MEMBER", roles, "PRINCIPAL", "/hod/leave-approvals")).toBe("HOD");
    expect(resolveWorkContext("PANEL_MEMBER", roles, "HOD", "/hod/leave-approvals")).toBe("HOD");
  });
  it("gives a head of several departments one context per department", () => {
    const ctx = getWorkContexts("PANEL_MEMBER", ["HOD", "PANEL_MEMBER"] as never, ["CSE", "ECE"]);
    expect(ctx.map((c) => c.key)).toEqual(["HOD:CSE", "HOD:ECE", "ME"]);
    expect(ctx[0].label).toBe("Head of the Department - CSE");
    // A single-department HOD still gets a department-qualified key ("HOD:CSE", not
    // bare "HOD") - syncActiveHodCookie/departmentOfContext needs it to set the
    // "Working as HOD" cookie, or a login who also holds a more senior seat/role
    // (e.g. College Admin) never gets the server-side HOD override in requireRole
    // and their API calls silently resolve as that senior role instead. Only the
    // LABEL collapses for a single department, to keep the switcher uncluttered.
    const single = getWorkContexts("PANEL_MEMBER", ["HOD", "PANEL_MEMBER"] as never, ["CSE"]);
    expect(single.map((c) => c.key)).toEqual(["HOD:CSE", "ME"]);
    expect(single[0].label).toBe("Head of the Department");
    const hrefs = getNavItemsForContext("PANEL_MEMBER", ["HOD", "PANEL_MEMBER"] as never, "HOD:ECE").map((i) => i.href);
    expect(hrefs).toContain("/hod/leave-approvals");
    expect(resolveWorkContext("PANEL_MEMBER", ["HOD", "PANEL_MEMBER"] as never, "HOD:ECE", "/hod/students", ["CSE", "ECE"])).toBe("HOD:ECE");
  });
});

describe("holdsRole", () => {
  // The reported bug: the college's R&D head also held an HOD seat. Both are
  // ROLE_LEVEL 4, so on every route accepting both, requireRole resolved them
  // to whichever seat came first - "HOD" - and `session.role === "R_AND_D"`
  // was false for the person whose job it is to verify submissions. Approving
  // one answered 403 "Only R&D can verify a publication".
  const rajesh = { role: "HOD", roles: orderHeldRoles("PANEL_MEMBER", ["HOD", "R_AND_D"]) };

  it("sees the seat the resolved role hid", () => {
    expect(pickEffectiveRole(rajesh.roles, ["PANEL_MEMBER", "HOD", "R_AND_D"])).toBe("HOD");
    expect(rajesh.role === "R_AND_D").toBe(false);
    expect(holdsRole(rajesh, "R_AND_D")).toBe(true);
  });

  it("still sees a role held as the primary one", () => {
    expect(holdsRole({ role: "R_AND_D", roles: ["R_AND_D"] }, "R_AND_D")).toBe(true);
    // A cookie issued before seats existed carries no `roles`.
    expect(holdsRole({ role: "R_AND_D" }, "R_AND_D")).toBe(true);
  });

  it("grants nothing to someone who does not hold the role", () => {
    expect(holdsRole({ role: "HOD", roles: ["HOD", "PANEL_MEMBER"] }, "R_AND_D")).toBe(false);
    expect(holdsRole({ role: "PANEL_MEMBER", roles: ["PANEL_MEMBER"] }, "R_AND_D")).toBe(false);
    expect(holdsRole({ role: "PRINCIPAL", roles: ["PRINCIPAL", "PANEL_MEMBER"] }, "R_AND_D")).toBe(false);
    // The R&D Coordinator is a different seat and must not pass as R&D.
    expect(holdsRole({ role: "PRINCIPAL", roles: orderHeldRoles("PANEL_MEMBER", ["PRINCIPAL", "RND_COORDINATOR"]) }, "R_AND_D")).toBe(false);
  });

  it("answers for any of several roles, and normalizes a stored form", () => {
    expect(holdsRole({ role: "HOD", roles: ["HOD", "R_AND_D", "PANEL_MEMBER"] }, "EXAM_CELL", "R_AND_D")).toBe(true);
    expect(holdsRole({ role: "PANEL_MEMBER", roles: ["DEPARTMENT_OFFICE", "PANEL_MEMBER"] }, "HOD")).toBe(true);
  });
});

describe("Work Adjustments in the HOD menu", () => {
  const hrefs = (items: { href: string }[]) => items.map((i) => i.href);

  it("is shown to a faculty member working as HOD, right after Leave Approvals", () => {
    const menu = hrefs(getNavItemsForContext("PANEL_MEMBER", ["HOD", "PANEL_MEMBER"], "HOD:CSE" as never));
    expect(menu.indexOf("/leave/adjustments")).toBe(menu.indexOf("/hod/leave-approvals") + 1);
  });

  it("stays in the faculty member's own My Work menu", () => {
    expect(hrefs(getNavItemsForContext("PANEL_MEMBER", ["HOD", "PANEL_MEMBER"], "ME"))).toContain("/leave/adjustments");
  });

  it("does not let the other personal pages into the seat's menu", () => {
    const menu = hrefs(getNavItemsForContext("PANEL_MEMBER", ["HOD", "PANEL_MEMBER"], "HOD:CSE" as never));
    for (const h of ["/hod/leave", "/hod/attendance", "/hod/teaching", "/hod/profile"]) expect(menu).not.toContain(h);
  });
});

describe("Vice Principal level titles", () => {
  it("accepts the four titles in any case and nothing else", () => {
    expect(vicePrincipalTitle(undefined)).toBe("Vice Principal");
    expect(vicePrincipalTitle("  pro vice  chancellor ")).toBe("Pro Vice Chancellor");
    expect(vicePrincipalTitle("REGISTRAR")).toBe("Registrar");
    expect(vicePrincipalTitle("Dean")).toBeNull();
  });
  it("calls a holder of several by the first of them", () => {
    expect(vicePrincipalHolderTitle(["Registrar", "Vice Principal"])).toBe("Vice Principal");
    expect(vicePrincipalHolderTitle(["Registrar"])).toBe("Registrar");
    expect(vicePrincipalHolderTitle([])).toBeNull();
  });
});
