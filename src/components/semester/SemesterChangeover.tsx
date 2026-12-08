"use client";

import { useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { useAuthStore } from "@/store/authStore";
import { cn } from "@/lib/utils";
import { canSetSemesterDates } from "@/lib/college/semesterDates";
import { SemesterConfiguration } from "./SemesterConfiguration";
import { AcademicCalendarTab } from "./AcademicCalendarTab";
import { PastSemesters } from "./PastSemesters";

// Academics > Semester Changeover (Principal / VP, College Office): each semester's dates. Semester Configuration sets one
// department's calendar + the four semester dates taken from it; Academic Calendar enters a year's calendar once and
// ticks the departments that follow it (the older whole-year form without a calendar sits under Semester Configuration);
// Past Semesters shows what has finished. Plan: ~/.claude/plans/delightful-plotting-volcano.md (Semester Changeover).

const TABS = [{ key: "config", label: "Semester Configuration" }, { key: "calendar", label: "Academic Calendar" }, { key: "past", label: "Past Semesters" }] as const;
type Tab = (typeof TABS)[number]["key"];

export function SemesterChangeover() {
  const user = useAuthStore((s) => s.user);
  const [tab, setTab] = useState<Tab>("config");
  // Principal / College Admin (normalized to PRINCIPAL) set semester dates; the College Office views them.
  const canEdit = canSetSemesterDates(user);
  return (
    <div className="space-y-6">
      <PageHeader title="Semester Changeover" description="Each semester's dates for a department or a whole year: when attendance posting opens and closes, and when class work starts and ends." />
      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)}
            className={cn("-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors", tab === t.key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>{t.label}</button>
        ))}
      </div>
      {tab === "config" && <SemesterConfiguration canEdit={canEdit} />}
      {tab === "calendar" && <AcademicCalendarTab canEdit={canEdit} />}
      {tab === "past" && <PastSemesters />}
    </div>
  );
}
