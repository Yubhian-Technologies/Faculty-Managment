"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";
import { useWorkContextStore } from "@/store/workContextStore";
import {
  getCollegeAdminNavItems, getNavItemsForContext, getNavItemsForRole, getWorkContexts, isPersonalNavItem, isProfileNavItem, resolveWorkContext,
  type NavItem, type WorkContext, type WorkContextKey,
} from "@/components/layout/navConfig";
import { fromCollegeAdminPath, isCollegeAdminRole } from "@/lib/auth/collegeAdminPaths";
import type { UserRole } from "@/types/core";
import { ACTIVE_HOD_DEPT_COOKIE, departmentOfContext, encodeActiveHodDepartment } from "@/lib/roles/activeHodDepartment";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { decorateContextLabels } from "@/lib/departments/subDepartmentLabel";
import type { Department } from "@/types";

// Tells the server which department a multi-department HOD is working in (see
// lib/roles/activeHodDepartment.ts). Cleared in every other context.
export function syncActiveHodCookie(uid: string, active: string | null | undefined) {
  if (typeof document === "undefined") return;
  const dept = departmentOfContext(active);
  document.cookie = dept
    ? `${ACTIVE_HOD_DEPT_COOKIE}=${encodeActiveHodDepartment(uid, dept)}; path=/; max-age=31536000; SameSite=Lax`
    : `${ACTIVE_HOD_DEPT_COOKIE}=; path=/; max-age=0; SameSite=Lax`;
}

// What the sidebar / drawer show for the signed-in login: the items of the
// context it is working as, plus the contexts it can switch between (empty when
// it holds no seats).
// A College Admin can also work as the College Office: the Office's own dashboard and work menu (its personal
// items and its view-only "College" pages, which the admin has with full rights, stay hidden).
function officeDeskItems(): NavItem[] {
  return getNavItemsForRole("COLLEGE_OFFICE")
    .filter((i) => !isPersonalNavItem(i) && !isProfileNavItem(i) && !i.hideForRealRoles?.includes("COLLEGE_ADMIN"));
}

// A College Admin can also work as the Principal and the Vice Principal: each one's own menu, drawn under
// /college-admin by the Sidebar like its own menu - INCLUDING the decision pages its own menu leaves out
// (Leave Approvals, Hiring Requests, Budget ...; their hideForRealRoles is dropped here), so it can approve
// in their place. No personal items (the College Admin is a role-login: no profile, attendance, leave, payslips).
const ADMIN_OFFICER_CONTEXTS: WorkContext[] = [
  { key: "PRINCIPAL" as WorkContextKey, label: "Principal" },
  { key: "VICE_PRINCIPAL" as WorkContextKey, label: "Vice Principal" },
  { key: "COLLEGE_OFFICE" as WorkContextKey, label: "College Office" },
];

function officerItems(role: "PRINCIPAL" | "VICE_PRINCIPAL"): NavItem[] {
  return getNavItemsForRole(role as UserRole)
    .filter((i) => !isPersonalNavItem(i) && !isProfileNavItem(i) && !i.label.startsWith("My "))
    .map((i) => (i.hideForRealRoles?.includes("COLLEGE_ADMIN") ? { ...i, hideForRealRoles: i.hideForRealRoles.filter((r) => r !== "COLLEGE_ADMIN") } : i));
}

// A faculty member / HOD / supporting staff member who heads a Functional Unit (or a sub-unit) works as that too: "Working as" offers
// "Unit Head - <unit>" beside their own work. It is a context, not a seat - head
// power comes live from the unit document (lib/functionalUnits/server.ts), never from the session.
export const UNIT_CONTEXT = "FUNCTIONAL_UNIT" as WorkContextKey;
export const UNIT_BASE = "/functional-units";
const UNIT_ROLES: readonly string[] = ["PANEL_MEMBER", "HOD", "COLLEGE_STAFF"];
// The unit head's own menu (pages under /functional-units, components/functionalUnits/workspace). Sub-Units only for a main unit's head.
const unitItems = (headsMain: boolean, takesStudents = true): NavItem[] => {
  const r: UserRole[] = ["PANEL_MEMBER", "HOD", "COLLEGE_STAFF"];
  return [
    { label: "Unit Dashboard", href: UNIT_BASE, iconName: "LayoutDashboard", roles: r },
    { label: "Members", href: `${UNIT_BASE}/members`, iconName: "UsersRound", roles: r },
    ...(headsMain ? [{ label: "Sub-Units", href: `${UNIT_BASE}/sub-units`, iconName: "Building", roles: r }] : []),
    { label: "Leave Approvals", href: `${UNIT_BASE}/leave`, iconName: "CalendarClock", roles: r },
    { label: "Permissions", href: `${UNIT_BASE}/permissions`, iconName: "ShieldCheck", roles: r },
    { label: "Attendance", href: `${UNIT_BASE}/attendance`, iconName: "ClipboardCheck", roles: r },
    // A college unit (Exam Cell, Library ...) has no students.
    ...(takesStudents ? [{ label: "Student Attendance", href: `${UNIT_BASE}/students`, iconName: "GraduationCap", roles: r }] : []),
    { label: "Unit Settings", href: `${UNIT_BASE}/settings`, iconName: "Settings", roles: r },
  ];
};

// The "Working as" list once the login heads a unit (null = heads none): the unit's entry before "My Work"
// ("My Work" is added when the login holds no seats, so the switcher is drawn at all).
export function withUnitContext(
  contexts: WorkContext[], headed: { id: string; name: string; sub?: boolean; college?: boolean }[], pathname: string,
): { contexts: WorkContext[]; onUnitPage: boolean; headsMain: boolean; takesStudents: boolean } | null {
  if (headed.length === 0) return null;
  const label = headed.length === 1 ? `${headed[0].sub ? "Sub-Unit Head" : "Main Head"} - ${headed[0].name}` : "Unit Head";
  const base = contexts.length > 0 ? contexts : [{ key: "ME" as WorkContextKey, label: "My Work" }];
  return {
    contexts: [...base.filter((c) => c.key !== "ME"), { key: UNIT_CONTEXT, label }, ...base.filter((c) => c.key === "ME")],
    onUnitPage: pathname === UNIT_BASE || pathname.startsWith(`${UNIT_BASE}/`),
    headsMain: headed.some((u) => !u.sub),
    takesStudents: headed.some((u) => !u.college),
  };
}

const ownsPath = (items: NavItem[], path: string) =>
  items.some((i) => path === i.href || (i.href !== "/" && path.startsWith(i.href + "/")));

export function useWorkContext(): { items: NavItem[]; contexts: WorkContext[]; active: WorkContextKey | null } {
  const user = useAuthStore((s) => s.user);
  const chosen = useWorkContextStore((s) => (user ? s.chosen[user.uid] : undefined));
  const pathname = usePathname();
  const uid = user?.uid;
  const roles = user?.roles ?? user?.seatRoles ?? [];
  // The units this login heads itself (none = no Unit Head context). Asked once per 2 minutes.
  const { data: myUnits } = useQuery({
    queryKey: ["functional-unit-head", user?.collegeId, uid],
    queryFn: () => fetch("/api/college/functional-units?view=exists").then((r) => (r.ok ? r.json() : {})).then((d: { headed?: { id: string; name: string; sub?: boolean; college?: boolean }[]; songDesk?: boolean }) => ({ headed: d.headed ?? [], songDesk: !!d.songDesk })),
    enabled: !!user?.collegeId && !isCollegeAdminRole(user?.realRole) && [user?.role, ...roles].some((r) => !!r && UNIT_ROLES.includes(r)),
    staleTime: 2 * 60_000,
  });
  // The college's departments, only to word a sub-department's "Working as" entry as "Parent (Child)" (display only).
  const { data: deptTree } = useQuery({
    queryKey: ["departments", "work-context-labels", user?.collegeId],
    queryFn: () => fetchDepartments().then((r) => (r.ok ? r.json() : { departments: [] })).then((d: { departments?: Department[] }) => d.departments ?? []),
    enabled: !!user?.collegeId && (isCollegeAdminRole(user?.realRole) || roles.includes("HOD" as UserRole)),
    staleTime: 10 * 60_000,
  });
  // `seatTitle` (Registrar ...) renames the Principal entry; on a not yet converted post, the Vice Principal entry.
  const titledContext = roles.includes("PRINCIPAL" as UserRole) ? "PRINCIPAL" : "VICE_PRINCIPAL";
  const label = <C extends { key: string; label: string }>(list: C[]): C[] =>
    decorateContextLabels(list, departmentOfContext, deptTree ?? [])
      .map((c) => (c.key === titledContext && user?.seatTitle ? { ...c, label: user.seatTitle } : c))
      .map((c) => (c.key === "VICE_PRINCIPAL" && user?.viceSeatTitle ? { ...c, label: user.viceSeatTitle } : c))
      // A Department Office delegate works through the HOD's entry but is not the HOD (a department suffix stays).
      .map((c) => (user?.realRole === "DEPARTMENT_OFFICE" && (c.key === "HOD" || departmentOfContext(c.key) !== null)
        ? { ...c, label: c.label.replace(/^Head of (the )?Department/, "Department Officer") }
        : c));
  const hodDepartments = user?.departments ?? (user?.department ? [user.department] : []);
  // A College Admin is one role-login with one dashboard: no "My Work", no seat dropdown (no contexts at
  // all, so the switcher is not drawn). The menu is always the admin's own (no HOD department, no seat
  // context), so every page it manages is in that one place.
  const collegeAdmin = isCollegeAdminRole(user?.realRole);
  // A College Admin always holds every department's HOD seat and the office roles (lib/roles/collegeAdminPowers.ts):
  // the "Working as" switcher offers "College Admin" (its own menu) plus each of them.
  // Principal / Vice Principal / College Office are offered separately (ADMIN_OFFICER_CONTEXTS), not as seats.
  const takenOver = collegeAdmin && user ? roles.filter((r) => r !== user.role && r !== "COLLEGE_OFFICE" && r !== "PRINCIPAL" && r !== "VICE_PRINCIPAL") : [];
  const switchable = !collegeAdmin || takenOver.length > 0;
  let active = user ? (!switchable ? "ME" as WorkContextKey : resolveWorkContext(user.role, collegeAdmin ? takenOver : roles, chosen, pathname, hodDepartments)) : null;
  if (collegeAdmin && user) {
    // The page behind the URL (/college-admin/x is the Principal's /principal/x). The Vice Principal's own
    // dashboard always means that context; otherwise a picked Principal / Vice Principal context stays while
    // the page is one of its menu's (or no seat context owns it - e.g. the College Admin home).
    const page = fromCollegeAdminPath(pathname);
    const seatOwner = getWorkContexts(user.role, takenOver, hodDepartments)
      .find((c) => c.key !== "ME" && ownsPath(getNavItemsForContext(user.role, takenOver, c.key), pathname));
    if (page === "/vice-principal" || page.startsWith("/vice-principal/")) active = "VICE_PRINCIPAL" as WorkContextKey;
    else if (page === "/college-office") active = "COLLEGE_OFFICE" as WorkContextKey;
    else if ((chosen === "PRINCIPAL" || chosen === "VICE_PRINCIPAL") && (ownsPath(officerItems(chosen), page) || !seatOwner)) active = chosen as WorkContextKey;
    else if (chosen === "COLLEGE_OFFICE" && (ownsPath(officeDeskItems(), page) || !seatOwner)) active = chosen as WorkContextKey;
  }

  useEffect(() => {
    if (uid) syncActiveHodCookie(uid, active);
  }, [uid, active]);

  if (!user) return { items: [], contexts: [], active: null };
  if (collegeAdmin) {
    const seats = getWorkContexts(user.role, takenOver, hodDepartments).filter((c) => c.key !== "ME");
    const current = active ?? "ME";
    return {
      items: current === "ME" ? getCollegeAdminNavItems()
        : current === "PRINCIPAL" || current === "VICE_PRINCIPAL" ? officerItems(current)
        : current === "COLLEGE_OFFICE" ? officeDeskItems()
        : getNavItemsForContext(user.role, takenOver, current),
      contexts: [{ key: "ME" as WorkContextKey, label: "College Admin" }, ...ADMIN_OFFICER_CONTEXTS, ...label(seats)],
      active: current,
    };
  }
  const contexts = label(getWorkContexts(user.role, roles, hodDepartments));
  const unit = withUnitContext(contexts, myUnits?.headed ?? [], pathname);
  // Radio Vishnu's head and members get the Song List in their menu.
  const desk: NavItem[] = myUnits?.songDesk ? [{ label: "Song List", href: `${UNIT_BASE}/songs`, iconName: "Music", roles: [user.role] }] : [];
  if (unit) {
    if (unit.onUnitPage) return { items: [...unitItems(unit.headsMain, unit.takesStudents), ...desk], contexts: unit.contexts, active: UNIT_CONTEXT };
    return { items: [...getNavItemsForContext(user.role, roles, active ?? "ME"), ...desk], contexts: unit.contexts, active: active ?? ("ME" as WorkContextKey) };
  }
  return {
    items: [...getNavItemsForContext(user.role, roles, active ?? "ME"), ...desk],
    contexts,
    active,
  };
}
