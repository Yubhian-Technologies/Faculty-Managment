"use client";

import { useEffect, useState } from "react";
import { useRouter, usePathname, notFound } from "next/navigation";
import { Sidebar } from "@/components/layout/Sidebar";
import { BottomNav, hasBottomNav } from "@/components/layout/BottomNav";
import { MobileDrawer } from "@/components/layout/MobileDrawer";
import { TopBar } from "@/components/layout/TopBar";
import { SummerHolidayBanner } from "@/components/layout/SummerHolidayBanner";
import { TodayHolidayBanner } from "@/components/timetable/TodayHolidayBanner";
import { ROLE_DASHBOARD_PATHS } from "@/types";
import { HolidayReminder } from "@/components/layout/HolidayReminder";
import { PopupBannerHost } from "@/components/popupBanners/PopupBannerHost";
import { ReadOnlyAccessGate } from "@/components/layout/ReadOnlyAccessGate";
import { readOnlyHiddenHrefs } from "@/components/layout/readOnlyNav";
import { isPathHidden } from "@/components/layout/navConfig";
import { fromCollegeAdminPath, isCollegeAdminRewriteSource, isCollegeAdminRole, toCollegeAdminPath } from "@/lib/auth/collegeAdminPaths";
import { useAuthStore } from "@/store/authStore";
import { useUIStore } from "@/store/uiStore";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { useHostelEnabled } from "@/hooks/useHostelEnabled";
import { isHostelPagePath } from "@/lib/hostel/enabled";
import { useSessionRevocationWatch } from "@/hooks/useSessionRevocationWatch";
import { DashboardSkeleton } from "@/components/shared/SkeletonLoader";
import { getISTParts } from "@/lib/attendance/istTime";

// Pages reached only from a button on another page have no nav item, so Nav
// Visibility has no checkbox for them and a stale saved entry can never be
// cleared. They follow their parent page's visibility instead (same pairing as
// SUB_PAGE_PARENT in navConfig.ts, used there for the active highlight).
const SUB_PAGE_VISIBILITY_PARENT: Record<string, string> = {
  "/hod/assignment-requests": "/hod/teaching-assignments",
  // A tab of the Faculty page (it once had its own menu entry - VWU still had it saved as hidden, which blocked the tab).
  "/hod/supporting-staff": "/hod/faculty",
  // Tabs of the Holidays module (a College Admin's path is turned back into the Principal's before this lookup).
  "/principal/classwork-suspended": "/principal/holiday-calendar",
  "/college-office/classwork-suspended": "/college-office/holidays",
};
// The parent whose visibility a page follows: the page itself or any page under it (e.g. /hod/supporting-staff/new).
const visibilityParentOf = (path: string): string | undefined => {
  const key = Object.keys(SUB_PAGE_VISIBILITY_PARENT).find((k) => path === k || path.startsWith(`${k}/`));
  return key ? SUB_PAGE_VISIBILITY_PARENT[key] : undefined;
};

// Every login's dashboard home, and the faculty / HOD "My Timetable" (/panel/teaching, /hod/teaching), also get the
// "Today is a holiday" notice.
const DASHBOARD_HOMES = new Set<string>([...Object.values(ROLE_DASHBOARD_PATHS), "/college-admin"]);

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuthStore();
  const router = useRouter();
  const pathname = usePathname();
  const sidebarCollapsed = useUIStore((s) => s.sidebarCollapsed);
  const { hiddenModules, hiddenItems, loading: navLoading } = useNavVisibility();
  // A login signed out everywhere (e.g. its college email was changed) is signed out here too, within about a minute.
  useSessionRevocationWatch(!!user);

  // Signing in needs internet: with no connection, say so here instead of sending the person to a Login page
  // that can't load (e.g. Mark Attendance reopened from the home screen in a classroom with no signal).
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const update = () => setOffline(navigator.onLine === false);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => { window.removeEventListener("online", update); window.removeEventListener("offline", update); };
  }, []);

  useEffect(() => {
    if (!isLoading && !user && !offline) {
      router.replace("/login");
    }
  }, [user, isLoading, router, offline]);

  // A College Admin lives under /college-admin. A link inside a shared Principal / R&D page (or an old
  // bookmark) that points at /principal/... or /r-and-d/... is moved to the same page there, so the menu
  // keeps highlighting where they are.
  const collegeAdmin = isCollegeAdminRole(user?.realRole);
  const strayPath = collegeAdmin && isCollegeAdminRewriteSource(pathname) ? toCollegeAdminPath(pathname) : null;
  useEffect(() => {
    if (strayPath) router.replace(strayPath + window.location.search);
  }, [strayPath, router]);

  // Hostel is on for every college unless HOSTEL_COLLEGES restricts it; when it is off for a college: a direct visit to a hostel page goes to a safe page
  // (the person's own home; a Deputy Chief Warden / Warden, whose home IS hostel, to their profile) and the page never shows.
  const { hostelEnabled, settled: hostelSettled } = useHostelEnabled();
  const hostelPage = !!user && isHostelPagePath(collegeAdmin ? fromCollegeAdminPath(pathname) : pathname);
  const hostelBlocked = hostelPage && hostelSettled && !hostelEnabled;
  const safePath =
    user?.role === "DEPUTY_CHIEF_WARDEN" ? "/deputy-chief-warden/profile"
    : user?.role === "WARDEN" ? "/warden/profile"
    : collegeAdmin ? "/college-admin"
    : (user ? ROLE_DASHBOARD_PATHS[user.role] : undefined) ?? "/";
  useEffect(() => {
    if (hostelBlocked) router.replace(safePath);
  }, [hostelBlocked, safePath, router]);

  if (isLoading || navLoading || strayPath || (hostelPage && (!hostelSettled || !hostelEnabled))) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="w-full max-w-4xl px-4">
          <DashboardSkeleton />
        </div>
      </div>
    );
  }

  if (!user) {
    if (!offline) return null;
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-center">
        <div className="max-w-sm space-y-2">
          <p className="text-lg font-semibold">No internet connection</p>
          <p className="text-sm text-muted-foreground">You are signed out on this phone, and signing in needs internet. Connect once and sign in; after that Mark Attendance opens without a connection.</p>
        </div>
      </div>
    );
  }

  // Nav Visibility is keyed on the pages' own URLs, which a College Admin reaches under /college-admin.
  const pagePath = collegeAdmin ? fromCollegeAdminPath(pathname) : pathname;
  if (isPathHidden(visibilityParentOf(pagePath) ?? pagePath, collegeAdmin ? "COLLEGE_ADMIN" : user.role, hiddenModules, hiddenItems)) {
    notFound();
  }

  // A read-only person (RESIGNED/RETIRED faculty) only sees the menu entries they can open. Applied to the
  // menus only - NOT to the notFound() check above - so visiting a blocked page directly shows the read-only
  // notice (ReadOnlyAccessGate) instead of a 404.
  const navHiddenItems = user.readOnlyAccess ? [...hiddenItems, ...readOnlyHiddenHrefs()] : hiddenItems;

  return (
    <div className="min-h-screen bg-muted/30">
      <Sidebar hiddenModules={hiddenModules} hiddenItems={navHiddenItems} />
      <MobileDrawer hiddenModules={hiddenModules} hiddenItems={navHiddenItems} />
      <div className={`${sidebarCollapsed ? "md:ml-[4.5rem]" : "md:ml-64"} flex min-w-0 flex-col min-h-screen overflow-x-hidden transition-[margin] duration-300 ease-in-out`}>
        <TopBar hiddenItems={navHiddenItems} />
        <SummerHolidayBanner />
        <HolidayReminder />
        <PopupBannerHost />
        <main className="flex-1 min-w-0 p-4 md:p-6 max-w-7xl mx-auto w-full">
          {(/timetable/i.test(pathname) || /\/teaching$/.test(pathname) || DASHBOARD_HOMES.has(pathname)) && <TodayHolidayBanner />}
          <ReadOnlyAccessGate>{children}</ReadOnlyAccessGate>
        </main>
        <footer className={`flex flex-col sm:flex-row items-center justify-between gap-1 px-4 md:px-6 py-3 border-t bg-background text-center sm:text-left text-xs text-muted-foreground ${hasBottomNav(user.role, pathname) ? "pb-20 md:pb-3" : ""}`}>
          <span>© {getISTParts().year} Sri Vishnu Educational Society. All rights reserved.</span>
          <span>Developed by <a href="https://vishnutechhub.in" target="_blank" rel="noopener noreferrer" className="underline-offset-2 hover:text-foreground hover:underline">Vishnu Tech Hub</a> &amp; Yubhian Technologies LLP</span>
        </footer>
      </div>
      <BottomNav hiddenModules={hiddenModules} hiddenItems={navHiddenItems} />
    </div>
  );
}
