import { useEffect, useMemo } from "react";
import { usePathname } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuthStore } from "@/store/authStore";
import { useMyAssignments } from "@/hooks/useMyAssignments";
import { useOfficeUnitWork } from "@/hooks/useOfficeUnitWork";
import { useOfficeAllowedHrefs } from "@/hooks/useOfficeAllowedHrefs";
import { officeHiddenHrefs } from "@/lib/departments/officeAccess";
import { getNavItemsForRole, groupNavItemsByModule } from "@/components/layout/navConfig";
import { isCollegeAdminRole } from "@/lib/auth/collegeAdminPaths";
import type { UserRole } from "@/types";

type PerRole = Partial<Record<UserRole, string[]>>;

// Tabs that only make sense for someone holding the matching duty - hidden for
// everyone else, regardless of the Super Admin's own settings. Which duties a
// login holds comes from useMyAssignments (one request, cached).
const TIMETABLE_INCHARGE_HREFS = [
  "/panel/timetable-incharge", "/panel/assignment-requests",
  "/college-staff/timetable-incharge", "/college-staff/assignment-requests", "/college-staff/faculty-timetable",
];
// Class Fees (/panel/fees): the class in-charge's own sections' fees - nothing to show anyone else.
const SECTION_INCHARGE_HREFS = ["/panel/students", "/panel/students/batches", "/panel/section", "/panel/fees"];
const LAB_BATCHES_HREF = "/panel/students/batches";
// Office (non-technical) supporting staff have no classes, so no class adjustments or CRT attendance: their menu is
// Leave, Payslips and Attendance only.
const NON_TECHNICAL_STAFF_HIDDEN_HREFS = ["/leave/adjustments", "/college-staff/mark-attendance"];
// College Staff: Library menu entries by the module they have, My Unit for a unit's head.
const LIBRARY_STAFF_HREFS: Record<string, string> = { "/library/books": "books", "/library/loans": "loans", "/library/reservations": "reservations" };
const MY_UNIT_HREF = "/unit-approvals";
const UNIT_APPROVALS_HREF = "/unit-approvals/leave";
const UNIT_HEAD_HREFS = ["/unit-approvals/leave-register", "/unit-approvals/leave-balances"];
const QUESTION_BANK_HREFS = ["/panel/mid-bank"];
// Faculty > Mid Marks: only where the Exam Cell turned on the Faculty Mid Marks Page (examSettings/mid.midMarksPage).
const MID_MARKS_HREFS = ["/panel/mid-marks"];
const INTERNAL_EXAM_HREFS = ["/panel/internal-exam"];
// Faculty > Budget: only for a faculty member an HOD has named budget in-charge on a department budget.
const BUDGET_INCHARGE_HREFS = ["/panel/budget"];
// Mid Timetable shows for students and faculty only once a timetable they may see is published.
const MID_TIMETABLE_HREFS = ["/student/mid-timetable", "/panel/mid-timetable"];
const MID_TIMETABLE_ROLES: UserRole[] = ["STUDENT", "PANEL_MEMBER"];
const DUTY_ROLES: UserRole[] = ["PANEL_MEMBER", "COLLEGE_STAFF"];
// Invigilation Duties shows once the Exam Cell has published a duty for them.
const INVIGILATION_HREFS = ["/panel/invigilation"];
// The faculty's own Certificates entry shows only for an approver / issuer: named as a person in an active
// certificate's approvals or as its issuer, or with a request waiting on them now (as mentor / class in-charge). A seat's own Certificates entry (HOD, Principal, Exam Cell ...) is a different page.
const PANEL_CERTIFICATES_HREF = "/panel/certificates";

// The sidebar's "is there one?" checks (Mid Timetable published, an invigilation duty, the Faculty Mid Marks page) change
// rarely but were asked on almost every page load (thousands of API calls a day): the answer is kept for 30 minutes,
// in memory and in this tab's sessionStorage (so a reload doesn't ask again). Signing in again starts afresh.
const MENU_CHECK_TTL = 30 * 60_000;
async function menuCheck(key: string, fetcher: () => Promise<boolean>): Promise<boolean> {
  const k = `fms-menu-check:${key}`;
  try {
    const raw = sessionStorage.getItem(k);
    if (raw) { const { at, v } = JSON.parse(raw) as { at: number; v: boolean }; if (Date.now() - at < MENU_CHECK_TTL) return v; }
  } catch { /* private mode / blocked storage */ }
  const v = await fetcher();
  try { sessionStorage.setItem(k, JSON.stringify({ at: Date.now(), v })); } catch { /* ignore */ }
  return v;
}

export function useNavVisibility() {
  const user = useAuthStore((s) => s.user);

  const primary = user?.role;
  const seatRoles = user?.roles ?? user?.seatRoles;
  // A College Admin has its OWN hidden modules / items (saved under "College Admin" in Nav Visibility) and
  // nothing else applies: not the College Office's or the Principal's, which it only borrows pages from.
  const collegeAdmin = isCollegeAdminRole(user?.realRole);
  const canBeIncharge = !!primary && !!user?.collegeId &&
    [primary, ...(seatRoles ?? [])].some((r) => DUTY_ROLES.includes(r));
  // null = not yet known; the nav stays in its loading state until it is.
  const assignments = useMyAssignments(canBeIncharge);
  // A Department Office head's sidebar is narrowed to what their HOD allowed.
  const officeAllowed = useOfficeAllowedHrefs(user?.realRole === "DEPARTMENT_OFFICE");

  // Hidden-module/item config is a Super Admin setting that's the same for
  // every role at a college and rarely changes - cached via the shared
  // query client (lib/queryClient.ts) instead of re-fetched on every
  // navigation, which is what the previous `cache: "no-store"` fetch did.
  const { data: raw = { hiddenModules: {}, hiddenItems: {} }, isLoading } = useQuery({
    queryKey: ["nav-visibility", user?.collegeId],
    queryFn: () =>
      fetch("/api/college/settings/nav-visibility")
        .then((r) => r.json() as Promise<{ hiddenModules?: PerRole; hiddenItems?: PerRole }>)
        .then((d) => ({ hiddenModules: d.hiddenModules ?? {}, hiddenItems: d.hiddenItems ?? {} })),
    enabled: !!user?.collegeId,
    // A Super Admin's change reaches people who already have the app open: re-checked when they move to
    // another page or come back to the tab, once the copy is 30 s old (it used to wait for a full reload).
    staleTime: 30_000,
    refetchOnWindowFocus: true,
  });
  const loading = Boolean(user?.collegeId) && isLoading;
  const pathname = usePathname();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (!user?.collegeId) return;
    void queryClient.refetchQueries({ queryKey: ["nav-visibility", user.collegeId], stale: true });
  }, [pathname, user?.collegeId, queryClient]);

  const wantsTimetable = !!primary && !!user?.collegeId && [primary, ...(seatRoles ?? [])].some((r) => MID_TIMETABLE_ROLES.includes(r));
  const { data: hasTimetable } = useQuery({
    queryKey: ["mid-timetable-exists", user?.collegeId, user?.uid],
    queryFn: () => menuCheck(`mid-timetable:${user?.uid}`, () => fetch("/api/college/mid-timetables/published?exists=1").then((r) => (r.ok ? r.json() : { exists: false })).then((d: { exists?: boolean }) => Boolean(d.exists))),
    enabled: wantsTimetable,
    staleTime: MENU_CHECK_TTL,
  });

  const wantsDuties = !!primary && !!user?.collegeId && [primary, ...(seatRoles ?? [])].includes("PANEL_MEMBER");
  const { data: hasDuties } = useQuery({
    queryKey: ["invigilation-exists", user?.collegeId, user?.uid],
    queryFn: () => menuCheck(`invigilation:${user?.uid}`, () => fetch("/api/college/invigilation/my?exists=1").then((r) => (r.ok ? r.json() : { exists: false })).then((d: { exists?: boolean }) => Boolean(d.exists))),
    enabled: wantsDuties,
    staleTime: MENU_CHECK_TTL,
  });

  const wantsCertificates = !!primary && !!user?.collegeId && [primary, ...(seatRoles ?? [])].includes("PANEL_MEMBER");
  const { data: hasCertificates } = useQuery({
    queryKey: ["certificates-waiting", user?.collegeId, user?.uid],
    queryFn: () => fetch("/api/college/certificate-requests?view=exists").then((r) => (r.ok ? r.json() : { exists: false })).then((d: { exists?: boolean }) => Boolean(d.exists)),
    enabled: wantsCertificates,
    staleTime: 2 * 60_000,
  });

  const { data: midMarksPage } = useQuery({
    queryKey: ["mid-marks-page", user?.collegeId],
    queryFn: () => menuCheck(`mid-marks-page:${user?.collegeId}`, () => fetch("/api/college/exam-mid-settings").then((r) => (r.ok ? r.json() : {})).then((d: { settings?: { midMarksPage?: boolean } }) => d.settings?.midMarksPage === true)),
    enabled: wantsDuties,
    staleTime: MENU_CHECK_TTL,
  });

  const { data: unitWork, isLoading: unitWorkLoading } = useOfficeUnitWork((primary === "COLLEGE_STAFF" || primary === "LIBRARY") && !!user?.collegeId);

  const hiddenItems = useMemo(() => {
    if (!primary) return [];
    // The Super Admin configures rules per role, but a login can act as several
    // (e.g. a faculty account holding the Principal or HOD seat) and its sidebar
    // shows that seat's items. Apply the rules of EVERY held role, not just the
    // primary one, and expand each role's hidden modules into that role's own
    // item hrefs (module names like "Personal" repeat across roles, so they
    // can't be matched by name once roles are combined).
    const held = collegeAdmin ? (["COLLEGE_ADMIN"] as UserRole[]) : Array.from(new Set<UserRole>([primary, ...(seatRoles ?? [])]));
    const hrefs = new Set<string>();
    for (const role of held) {
      raw.hiddenItems[role]?.forEach((h) => hrefs.add(h));
      const hiddenMods = raw.hiddenModules[role];
      if (hiddenMods?.length) {
        for (const mod of groupNavItemsByModule(getNavItemsForRole(role))) {
          if (hiddenMods.includes(mod.name)) mod.items.forEach((i) => hrefs.add(i.href));
        }
      }
    }
    if (officeAllowed.hrefs) officeHiddenHrefs(officeAllowed.hrefs).forEach((h) => hrefs.add(h));
    // Hidden until known to exist (no flash of a menu item that leads nowhere).
    if (wantsTimetable && hasTimetable !== true) MID_TIMETABLE_HREFS.forEach((h) => hrefs.add(h));
    if (hasDuties !== true) INVIGILATION_HREFS.forEach((h) => hrefs.add(h));
    if (hasCertificates !== true) hrefs.add(PANEL_CERTIFICATES_HREF);
    if (midMarksPage !== true) MID_MARKS_HREFS.forEach((h) => hrefs.add(h));
    // Hidden until known. Never for a login holding the Library role: that role has the whole Library menu.
    if (primary === "COLLEGE_STAFF" && !held.includes("LIBRARY")) {
      for (const [href, module] of Object.entries(LIBRARY_STAFF_HREFS)) if (!unitWork?.libraryModules.includes(module)) hrefs.add(href);
    }
    if (primary === "COLLEGE_STAFF" && !unitWork?.approves.length && !unitWork?.heads.length) hrefs.add(MY_UNIT_HREF);
    if (!unitWork?.approves.length) hrefs.add(UNIT_APPROVALS_HREF);
    if (!unitWork?.heads.length) UNIT_HEAD_HREFS.forEach((h) => hrefs.add(h));
    if (assignments) {
      if (!assignments.timetableIncharge) TIMETABLE_INCHARGE_HREFS.forEach((h) => hrefs.add(h));
      // Lab Batches also belongs to a Timetable Incharge (the sections of their course and year).
      if (!assignments.sectionIncharge) {
        SECTION_INCHARGE_HREFS.filter((h) => !(h === LAB_BATCHES_HREF && assignments.timetableIncharge)).forEach((h) => hrefs.add(h));
      }
      if (assignments.questionBank === false) QUESTION_BANK_HREFS.forEach((h) => hrefs.add(h));
      if (assignments.internalExam === false) INTERNAL_EXAM_HREFS.forEach((h) => hrefs.add(h));
      if (assignments.budgetIncharge === false) BUDGET_INCHARGE_HREFS.forEach((h) => hrefs.add(h));
      if (assignments.nonTechnicalStaff === true && primary === "COLLEGE_STAFF") NON_TECHNICAL_STAFF_HIDDEN_HREFS.forEach((h) => hrefs.add(h));
    }
    return Array.from(hrefs);
  }, [raw, primary, seatRoles, collegeAdmin, assignments, officeAllowed.hrefs, wantsTimetable, hasTimetable, hasDuties, hasCertificates, midMarksPage, unitWork]);

  const hiddenModules = useMemo(() => {
    if (!primary) return [];
    const held = collegeAdmin ? (["COLLEGE_ADMIN"] as UserRole[]) : Array.from(new Set<UserRole>([primary, ...(seatRoles ?? [])]));
    const mods = new Set<string>();
    for (const role of held) {
      raw.hiddenModules[role]?.forEach((m) => mods.add(m));
    }
    return Array.from(mods);
  }, [raw, primary, seatRoles, collegeAdmin]);

  // These pages are hidden until the unit answer arrives: opened directly (a refresh, a notification link), wait for
  // it instead of answering "not found".
  const awaitingUnit = unitWorkLoading && [UNIT_APPROVALS_HREF, ...UNIT_HEAD_HREFS, ...Object.keys(LIBRARY_STAFF_HREFS)].some((h) => pathname === h || pathname.startsWith(`${h}/`));

  return { hiddenModules, hiddenItems, loading: loading || awaitingUnit || (canBeIncharge && assignments === null) || officeAllowed.loading };
}
