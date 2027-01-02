"use client";

import { PageHeader } from "@/components/shared/PageHeader";
import { MyDashboardOverview } from "@/components/dashboard/MyDashboardOverview";
import { UnitHeadDashboard } from "@/components/officeUnits/UnitHeadDashboard";
import { UnitWorkLinks } from "@/components/officeUnits/UnitWorkLinks";
import { useAuthStore } from "@/store/authStore";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";

export default function CollegeStaffDashboard() {
  const user = useAuthStore((s) => s.user);
  const { nameFor } = useFacultyDisplayNames();
  const title = user?.designation;

  return (
    <div className="space-y-6">
      <UnitHeadDashboard
        fallback={
          <PageHeader
            title={`Hello, ${user ? nameFor("dashboardName", { uid: user.uid }, user.name) : "there"}`}
            description={title ?? "College Staff"}
          />
        }
      />
      <UnitWorkLinks />
      <MyDashboardOverview />
    </div>
  );
}
