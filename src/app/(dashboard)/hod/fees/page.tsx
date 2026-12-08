"use client";

import { MyFeeDashboard } from "@/components/fees/MyFeeDashboard";

// HOD > Fee Dashboard: their department's students (the Fee Permissions rule), read only.
export default function HodFeeDashboardPage() {
  return <MyFeeDashboard permissionsHref="/hod/fee-permissions" />;
}
