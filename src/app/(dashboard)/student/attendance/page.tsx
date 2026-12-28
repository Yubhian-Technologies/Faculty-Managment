"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Button } from "@/components/ui/button";
import { StudentAttendanceReport } from "@/components/attendance/StudentAttendanceReport";
import { StudentTodayAttendance } from "@/components/attendance/StudentTodayAttendance";
import { ProgrammeAttendance } from "@/components/programmes/ProgrammeAttendance";

// "My Attendance" - two views. Today Attendance: the student's mark in each of today's periods. Attendance Report: per-subject
// Held/Attended/% for a range they choose (Month / Period / Semester / Till now), loaded on demand with Load Report.
type Tab = "today" | "report";
const TABS: { key: Tab; label: string }[] = [
  { key: "today", label: "Today Attendance" },
  { key: "report", label: "Attendance Report" },
];

export default function StudentAttendancePage() {
  const [tab, setTab] = useState<Tab>("today");
  // The report and the Honors / Minor totals ask for their data when mounted, so they mount only once their tab is opened -
  // and then stay (hidden), so going back and forth neither loses a loaded report nor reads it again.
  const [reportOpened, setReportOpened] = useState(false);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 bg-card/90 backdrop-blur-sm p-5 rounded-3xl border border-border/60 shadow-xs">
        <PageHeader title="My Attendance" description="See today's attendance by period, or load a report by subject." className="mb-0" />
        <Button asChild variant="outline" size="sm" className="rounded-full border-border/60">
          <Link href="/student">
            <ArrowLeft className="h-4 w-4 mr-1.5" /> Back to Dashboard
          </Link>
        </Button>
      </div>

      <SegmentedTabs
        options={TABS}
        value={tab}
        onChange={(k) => { setTab(k as Tab); if (k === "report") setReportOpened(true); }}
      />

      {tab === "today" && <StudentTodayAttendance />}
      {reportOpened && (
        <div className={tab === "report" ? "space-y-6" : "hidden"}>
          <StudentAttendanceReport />
          <ProgrammeAttendance view="student" />
        </div>
      )}
    </div>
  );
}
