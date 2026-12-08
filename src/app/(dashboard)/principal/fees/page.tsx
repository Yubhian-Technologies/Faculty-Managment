"use client";

import { MyFeeDashboard } from "@/components/fees/MyFeeDashboard";

// Principal / VP > Fee Dashboard: the whole college, read only.
export default function PrincipalFeeDashboardPage() {
  return <MyFeeDashboard permissionsHref="/principal/fee-permissions" />;
}
