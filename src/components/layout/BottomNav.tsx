"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/authStore";
import { useAssignedInterviews } from "@/hooks/useAssignedInterviews";
import { usePrincipalPendingHiring } from "@/hooks/usePrincipalPendingHiring";
import { BOTTOM_NAV_ITEMS, isNavItemActive, filterVisibleNavItems, isPathHidden, type NavItem } from "./navConfig";
import { NavIcon } from "./NavIcon";
import type { UserRole } from "@/types";

const INTERVIEW_NAV_ITEM: NavItem = {
  label: "Interviews",
  href: "/panel/interviews",
  iconName: "CalendarDays",
  roles: ["PANEL_MEMBER"],
};

// See Sidebar.tsx - same badge, mirrored here for the mobile bottom bar.
const PENDING_HIRING_HREF = "/principal/vacancies";

// Roles that navigate on mobile ONLY through the left drawer, where every tab
// is listed on its own. The bottom bar shows a hand-picked handful of these
// tabs (and, for some roles, relabels/merges them), so it's dropped for them
// rather than offering two different menus for the same pages.
const DRAWER_ONLY_ROLES: ReadonlySet<UserRole> = new Set<UserRole>([
  "PANEL_MEMBER", // faculty
  "HOD",
  "PRINCIPAL",
  "VICE_PRINCIPAL",
  "ACADEMICS",
  "STUDENT",
]);

/** Whether the mobile bottom bar renders at all for this session (layout padding depends on it). */
export function hasBottomNav(role: UserRole | undefined, _pathname?: string | null): boolean {
  if (!role) return false;
  return !DRAWER_ONLY_ROLES.has(role);
}

interface BottomNavProps {
  hiddenModules: string[];
  hiddenItems: string[];
}

export function BottomNav({ hiddenModules, hiddenItems }: BottomNavProps) {
  const user = useAuthStore((s) => s.user);
  const pathname = usePathname();
  const { hasInterviews } = useAssignedInterviews();
  const { pendingCount: pendingHiringCount } = usePrincipalPendingHiring();

  if (!user || !hasBottomNav(user.role, pathname)) return null;

  const baseItems = filterVisibleNavItems(BOTTOM_NAV_ITEMS[user.role] ?? [], hiddenModules, hiddenItems, user.realRole);

  // Faculty: inject Interviews after Home when assigned, keep total ≤ 5 slots — respects hidden
  const isInterviewHidden = isPathHidden(INTERVIEW_NAV_ITEM.href, user.role, hiddenModules, hiddenItems);
  const items: NavItem[] =
    user.role === "PANEL_MEMBER" && hasInterviews && !isInterviewHidden
      ? [baseItems[0], INTERVIEW_NAV_ITEM, ...baseItems.slice(1, 4)]
      : baseItems;

  if (items.length === 0) return null;

  return (
    <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-background border-t safe-area-pb">
      <div className="flex items-stretch h-16">
        {items.map((item) => {
          const isActive = isNavItemActive(item, pathname, items);
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch={false}
              className={cn(
                "flex flex-1 flex-col items-center justify-center gap-0.5 min-w-0 px-1 transition-colors",
                isActive ? "text-primary" : "text-muted-foreground"
              )}
            >
              <div className="relative">
                <NavIcon name={item.iconName} className="h-5 w-5 shrink-0" />
                {item.href === PENDING_HIRING_HREF && pendingHiringCount > 0 && (
                  <span className="absolute -top-1 -right-2 bg-red-500 text-white text-[9px] rounded-full h-4 min-w-4 px-0.5 flex items-center justify-center font-bold">
                    {pendingHiringCount > 9 ? "9+" : pendingHiringCount}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-medium truncate w-full text-center">
                {item.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
