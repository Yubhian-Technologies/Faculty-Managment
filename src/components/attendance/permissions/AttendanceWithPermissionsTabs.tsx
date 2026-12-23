"use client";

import { useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { AttendancePermissionsPanel } from "./AttendancePermissionsPanel";
import { FacultyMonthlyReportView } from "../FacultyMonthlyReportView";
import { ForgotCheckOutPanel } from "../ForgotCheckOutPanel";

// Faculty Attendance page: the daily report, the Permissions, Forgot Check-Out and Monthly Report tabs (?tab=permissions / forgot / monthly keeps it on reload / links).
export function AttendanceWithPermissionsTabs({ children }: { children: ReactNode }) {
  const params = useSearchParams();
  type Tab = "daily" | "permissions" | "forgot" | "monthly";
  const asTab = (v: string | null): Tab => (v === "permissions" || v === "forgot" || v === "monthly" ? v : "daily");
  const [tab, setTab] = useState<Tab>(asTab(params.get("tab")));
  function change(next: string) {
    const t = asTab(next);
    setTab(t);
    const url = new URL(window.location.href);
    if (t !== "daily") url.searchParams.set("tab", t); else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url.toString());
  }
  return (
    <div className="space-y-4">
      <SegmentedTabs options={[{ key: "daily", label: "Daily Attendance" }, { key: "permissions", label: "Permissions" }, { key: "forgot", label: "Forgot Check-Out" }, { key: "monthly", label: "Monthly Report" }]} value={tab} onChange={change} />
      {tab === "daily" ? children : tab === "permissions" ? <AttendancePermissionsPanel /> : tab === "forgot" ? <ForgotCheckOutPanel /> : <FacultyMonthlyReportView />}
    </div>
  );
}
