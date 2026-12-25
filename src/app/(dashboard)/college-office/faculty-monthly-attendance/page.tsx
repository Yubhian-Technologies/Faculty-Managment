"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { MarkDay } from "./MarkDay";
import { MonthGrid } from "./MonthGrid";
import { MonthImport } from "./MonthImport";
import { Summary } from "./Summary";
import { STAFF_VIEWS, type StaffFilters } from "./filters";
import type { RecordMode } from "./leaveEntries";

// College Office's monthly attendance and leave. One flow for both: what to record, the group, then day wise or monthly.
// Every part below takes the mode and the group, so nothing is written twice.

export default function FacultyMonthlyAttendancePage() {
  const [mode, setMode] = useState<RecordMode>("attendance");
  const [viewKey, setViewKey] = useState("");
  const view = STAFF_VIEWS.find((v) => v.key === viewKey);
  const [period, setPeriod] = useState("day");
  const [filters, setFilters] = useState<StaffFilters>({});
  const [saved, setSaved] = useState(0);
  const key = `${mode}-${viewKey}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Monthly Attendance"
        description="Attendance and leave the office records, kept separately for each staff group."
        actions={<Button variant="outline" asChild><Link href="/college-office/faculty"><ArrowLeft className="mr-2 h-4 w-4" />Back to Faculty</Link></Button>}
      />

      <div className="flex flex-wrap items-center gap-3">
        <SegmentedTabs options={[{ key: "attendance", label: "Attendance" }, { key: "leave", label: "Leave" }]} value={mode} onChange={(k) => setMode(k as RecordMode)} />
        <Select value={viewKey} onValueChange={(k) => { setViewKey(k); setFilters({}); }}>
          <SelectTrigger className="h-10 w-64 rounded-full text-sm" aria-label="Staff Group"><SelectValue placeholder="Select a group" /></SelectTrigger>
          <SelectContent>
            {STAFF_VIEWS.map((v) => <SelectItem key={v.key} value={v.key}>{v.title}</SelectItem>)}
          </SelectContent>
        </Select>
        {view && <SegmentedTabs options={[{ key: "day", label: "Day Wise" }, { key: "month", label: "Monthly" }]} value={period} onChange={setPeriod} />}
      </div>

      {!view ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Select a group to record its {mode}.</p>
      ) : period === "day" ? (
        <MarkDay key={key} mode={mode} view={view} filters={filters} onFilters={setFilters} />
      ) : (
        <div key={key} className="space-y-6">
          <MonthGrid mode={mode} view={view} filters={filters} onFilters={setFilters} reload={saved} onSaved={() => setSaved((n) => n + 1)} />
          <MonthImport mode={mode} view={view} filters={filters} onFilters={setFilters} onSaved={() => setSaved((n) => n + 1)} />
          <Summary key={saved} mode={mode} view={view} filters={filters} onFilters={setFilters} />
        </div>
      )}
    </div>
  );
}
