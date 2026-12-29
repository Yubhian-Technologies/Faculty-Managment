"use client";

import { useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { useAuthStore } from "@/store/authStore";
import { cn } from "@/lib/utils";
import { canSetSemesterDates } from "@/lib/college/semesterDates";
import { AcademicCalendarTab } from "./AcademicCalendarTab";
import { AcademicCalendarView } from "./AcademicCalendarView";
import { SemesterReadiness } from "./SemesterReadiness";
import { PastSemesters } from "./PastSemesters";

// Academics > Semester Changeover (Principal / VP, College Office). ONE tab holds the academic calendar and every
// semester date (they are taken from the calendar's mapped rows); readiness and past semesters are tabs of their own.
// The printed calendar (AcademicCalendarView) is a tab here too; Academics, HOD, faculty and students read it elsewhere.
// Plan: ~/.claude/plans/delightful-plotting-volcano.md (Semester Changeover).

const TABS = [{ key: "calendar", label: "Calendar & Semester Dates" }, { key: "view", label: "Academic Calendar" }, { key: "readiness", label: "Readiness" }, { key: "past", label: "Past Semesters" }] as const;
type Tab = (typeof TABS)[number]["key"];

export function SemesterChangeover() {
  const user = useAuthStore((s) => s.user);
  const [tab, setTab] = useState<Tab>("calendar");
  // Principal / College Admin (normalized to PRINCIPAL) set semester dates; the College Office views them.
  const canEdit = canSetSemesterDates(user);
  return (
    <div className="space-y-6">
      <PageHeader title="Academic Calendar" description="The academic calendar and each semester's dates: when attendance posting opens and closes, and when class work starts and ends." />
      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)}
            className={cn("-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors", tab === t.key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>{t.label}</button>
        ))}
      </div>
      {tab === "calendar" && <AcademicCalendarTab canEdit={canEdit} />}
      {tab === "view" && <AcademicCalendarView />}
      {tab === "readiness" && <SemesterReadiness />}
      {tab === "past" && <PastSemesters />}
    </div>
  );
}
