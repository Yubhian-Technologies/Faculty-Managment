"use client";

import { OfficeDashboardHome } from "@/components/college-office/OfficeDashboardHome";
import { UnitWorkLinks } from "@/components/officeUnits/UnitWorkLinks";

// College Office home: students, fees, the Office's own staff and the college's classes today, and the everyday
// actions - see OfficeDashboardHome.
export default function CollegeOfficeDashboard() {
  return (
    <div className="space-y-6">
      <UnitWorkLinks />
      <OfficeDashboardHome />
    </div>
  );
}
