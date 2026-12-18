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
// A College Admin can also work as the Principal and the Vice Principal: each one's own menu, drawn under
// /college-admin by the Sidebar like its own menu - INCLUDING the decision pages its own menu leaves out
// (Leave Approvals, Hiring Requests, Budget ...; their hideForRealRoles is dropped here), so it can approve
// in their place. No personal items (the College Admin is a role-login: no profile, attendance, leave, payslips).
const ADMIN_OFFICER_CONTEXTS: WorkContext[] = [
  { key: "PRINCIPAL" as WorkContextKey, label: "Principal" },
  { key: "VICE_PRINCIPAL" as WorkContextKey, label: "Vice Principal" },
];

function officerItems(role: "PRINCIPAL" | "VICE_PRINCIPAL"): NavItem[] {
  return getNavItemsForRole(role as UserRole)
    .filter((i) => !isPersonalNavItem(i) && !isProfileNavItem(i) && !i.label.startsWith("My "))
    .map((i) => (i.hideForRealRoles?.includes("COLLEGE_ADMIN") ? { ...i, hideForRealRoles: i.hideForRealRoles.filter((r) => r !== "COLLEGE_ADMIN") } : i));
}

// A student the class in-charge made Class Representative works as that too: "Working as" offers "Class Representative"
// beside "Student". It is a context, not a seat - the data belongs to the section (see api/college/class-representative).
export const CR_CONTEXT = "CLASS_REPRESENTATIVE" as WorkContextKey;
export const CR_BASE = "/student/class-representative";
const CR_ITEMS: NavItem[] = [
  { label: "Attendance", href: CR_BASE, iconName: "TrendingUp", roles: ["STUDENT"] },
  { label: "Class Adjustments", href: `${CR_BASE}/adjustments`, iconName: "Send", roles: ["STUDENT"] },
  { label: "Permissions", href: `${CR_BASE}/permissions`, iconName: "ShieldCheck", roles: ["STUDENT"] },
];

const ownsPath = (items: NavItem[], path: string) =>
  items.some((i) => path === i.href || (i.href !== "/" && path.startsWith(i.href + "/")));

export function useWorkContext(): { items: NavItem[]; contexts: WorkContext[]; active: WorkContextKey | null } {
  const user = useAuthStore((s) => s.user);
  const chosen = useWorkContextStore((s) => (user ? s.chosen[user.uid] : undefined));
  const pathname = usePathname();
  const uid = user?.uid;
  const { data: crState } = useQuery({
    queryKey: ["cr", "nav", uid],
    queryFn: () => fetch("/api/college/class-representative/overview?part=me").then((r) => (r.ok ? r.json() : {})).then((d: { isClassRepresentative?: boolean }) => d.isClassRepresentative === true),
    enabled: user?.role === "STUDENT" && !!user?.collegeId,
    staleTime: 5 * 60_000,
  });
  const roles = user?.roles ?? user?.seatRoles ?? [];
  // The college's departments, only to word a sub-department's "Working as" entry as "Parent (Child)" (display only).
  const { data: deptTree } = useQuery({
    queryKey: ["departments", "work-context-labels", user?.collegeId],
    queryFn: () => fetchDepartments().then((r) => (r.ok ? r.json() : { departments: [] })).then((d: { departments?: Department[] }) => d.departments ?? []),
    enabled: !!user?.collegeId && (isCollegeAdminRole(user?.realRole) || roles.includes("HOD" as UserRole)),
    staleTime: 10 * 60_000,
  });
  const label = <C extends { key: string; label: string }>(list: C[]): C[] => decorateContextLabels(list, departmentOfContext, deptTree ?? []);
  const hodDepartments = user?.departments ?? (user?.department ? [user.department] : []);
  // A College Admin is one role-login with one dashboard: no "My Work", no seat dropdown (no contexts at
  // all, so the switcher is not drawn). The menu is always the admin's own (no HOD department, no seat
  // context), so every page it manages is in that one place.
  const collegeAdmin = isCollegeAdminRole(user?.realRole);
  // A College Admin always holds every department's HOD seat and the office roles (lib/roles/collegeAdminPowers.ts):
  // the "Working as" switcher offers "College Admin" (its own menu) plus each of them.
  // Principal / Vice Principal are offered separately (ADMIN_OFFICER_CONTEXTS), not as seats.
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
    else if ((chosen === "PRINCIPAL" || chosen === "VICE_PRINCIPAL") && (ownsPath(officerItems(chosen), page) || !seatOwner)) active = chosen as WorkContextKey;
  }

  useEffect(() => {
    if (uid) syncActiveHodCookie(uid, active);
  }, [uid, active]);

  if (!user) return { items: [], contexts: [], active: null };
  if (user.role === "STUDENT" && crState === true) {
    const current = pathname === CR_BASE || pathname.startsWith(`${CR_BASE}/`) ? CR_CONTEXT : ("ME" as WorkContextKey);
    return {
      items: current === CR_CONTEXT ? CR_ITEMS : getNavItemsForContext(user.role, roles, "ME"),
      contexts: [{ key: "ME" as WorkContextKey, label: "Student" }, { key: CR_CONTEXT, label: "Class Representative" }],
      active: current,
    };
  }
  if (collegeAdmin) {
    const seats = getWorkContexts(user.role, takenOver, hodDepartments).filter((c) => c.key !== "ME");
    const current = active ?? "ME";
    return {
      items: current === "ME" ? getCollegeAdminNavItems()
        : current === "PRINCIPAL" || current === "VICE_PRINCIPAL" ? officerItems(current)
        : getNavItemsForContext(user.role, takenOver, current),
      contexts: [{ key: "ME" as WorkContextKey, label: "College Admin" }, ...ADMIN_OFFICER_CONTEXTS, ...label(seats)],
      active: current,
    };
  }
  return {
    items: getNavItemsForContext(user.role, roles, active ?? "ME"),
    contexts: label(getWorkContexts(user.role, roles, hodDepartments)),
    active,
  };
}
