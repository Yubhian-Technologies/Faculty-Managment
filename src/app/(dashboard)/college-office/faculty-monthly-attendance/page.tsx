"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { MonthGrid } from "./MonthGrid";
import { MonthImport } from "./MonthImport";
import { Summary } from "./Summary";
import { STAFF_VIEWS, type StaffFilters } from "./filters";

// College Office's monthly attendance and leave, in one flow: the group, then the grid (or the Excel sheet, or the
// totals). Every part below takes the group, so nothing is written twice.

export default function FacultyMonthlyAttendancePage() {
  const [viewKey, setViewKey] = useState<string>(STAFF_VIEWS[0].key);
  const view = STAFF_VIEWS.find((v) => v.key === viewKey) ?? STAFF_VIEWS[0];
  const [tab, setTab] = useState("mark");
  const [filters, setFilters] = useState<StaffFilters>({});
  const [uploads, setUploads] = useState(0);
  // Changing the group rebuilds the grid, so unsaved changes are confirmed first.
  const [dirty, setDirty] = useState(false);
  const [pendingView, setPendingView] = useState<string | null>(null);
  const openView = (key: string) => { setViewKey(key); setFilters({}); setDirty(false); setPendingView(null); };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Monthly Attendance"
        description="Attendance and leave the office records for each staff group."
        actions={<Button variant="outline" asChild><Link href="/college-office/faculty"><ArrowLeft className="mr-2 h-4 w-4" />Back to Faculty</Link></Button>}
      />

      <div className="flex flex-wrap items-center gap-3">
        <SegmentedTabs options={STAFF_VIEWS.map((v) => ({ key: v.key, label: v.title }))} value={viewKey} onChange={(k) => { if (k === viewKey) return; if (dirty) setPendingView(k); else openView(k); }} />
        <SegmentedTabs options={[{ key: "mark", label: "Mark Attendance" }, { key: "upload", label: "Upload Excel" }, { key: "summary", label: "Summary" }]} value={tab} onChange={setTab} />
      </div>

      {/* The grid stays mounted, so changes not saved yet survive a look at the other tabs. */}
      <div key={viewKey}>
        <div hidden={tab !== "mark"}><MonthGrid view={view} filters={filters} onFilters={setFilters} uploads={uploads} onDirty={setDirty} /></div>
        {tab === "upload" && <div className="space-y-6"><MonthImport view={view} filters={filters} onFilters={setFilters} onSaved={() => setUploads((n) => n + 1)} /></div>}
        {tab === "summary" && <Summary view={view} filters={filters} onFilters={setFilters} />}
      </div>

      <ConfirmDialog
        open={!!pendingView}
        onOpenChange={(o) => { if (!o) setPendingView(null); }}
        title="Discard unsaved changes?"
        description={`The changes not saved for ${view.title} will be lost.`}
        confirmLabel="Discard Changes"
        variant="destructive"
        onConfirm={() => { if (pendingView) openView(pendingView); }}
      />
    </div>
  );
}
