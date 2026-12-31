"use client";

import { usePathname } from "next/navigation";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";
import { isCollegeAdminRole, toCollegeAdminPath } from "@/lib/auth/collegeAdminPaths";
import { useAuthStore } from "@/store/authStore";

// The tabs of the Holidays module: Compensatory Working Days and Class Work Suspended are parts of it, not menu items
// of their own. The College Office has its own addresses and no Compensatory tab (that decision is the Principal's).
export function PrincipalHolidaysTabs({ active }: { active: "holidays" | "compensatory" | "classwork" }) {
  const pathname = usePathname();
  const viewOnly = useCollegeViewOnly();
  const collegeAdmin = useAuthStore((s) => isCollegeAdminRole(s.user?.realRole));
  const office = viewOnly || !!pathname?.startsWith("/college-office");
  const own = (path: string) => (collegeAdmin ? toCollegeAdminPath(path) : path);

  return (
    <SegmentedTabs
      value={active}
      options={office
        ? [
          { key: "holidays", label: "List of Holidays", href: "/college-office/holidays" },
          { key: "classwork", label: "Class Work Suspended", href: "/college-office/classwork-suspended" },
        ]
        : [
          { key: "holidays", label: "Holidays", href: own("/principal/holiday-calendar") },
          { key: "compensatory", label: "Compensatory Working Days", href: own("/principal/holidays") },
          { key: "classwork", label: "Class Work Suspended", href: own("/principal/classwork-suspended") },
        ]}
    />
  );
}
