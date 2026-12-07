"use client";

import { useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { AttendancePermissionsPanel } from "./AttendancePermissionsPanel";

// Faculty Attendance page: the daily report and the Permissions tab (?tab=permissions keeps it on reload / links).
export function AttendanceWithPermissionsTabs({ children }: { children: ReactNode }) {
  const params = useSearchParams();
  const [tab, setTab] = useState<"daily" | "permissions">(params.get("tab") === "permissions" ? "permissions" : "daily");
  function change(next: string) {
    const t = next === "permissions" ? "permissions" : "daily";
    setTab(t);
    const url = new URL(window.location.href);
    if (t === "permissions") url.searchParams.set("tab", "permissions"); else url.searchParams.delete("tab");
    window.history.replaceState(null, "", url.toString());
  }
  return (
    <div className="space-y-4">
      <SegmentedTabs options={[{ key: "daily", label: "Daily Attendance" }, { key: "permissions", label: "Permissions" }]} value={tab} onChange={change} />
      {tab === "daily" ? children : <AttendancePermissionsPanel />}
    </div>
  );
}
