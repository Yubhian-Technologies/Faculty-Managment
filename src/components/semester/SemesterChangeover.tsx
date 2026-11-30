"use client";

import { useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { useAuthStore } from "@/store/authStore";
import { cn } from "@/lib/utils";
import { ChangeoverDates } from "./ChangeoverDates";
import { canSetSemesterDates } from "@/lib/college/semesterDates";
import { PastSemesters } from "./PastSemesters";

// Academics > Semester Changeover (Principal / VP, College Office): the end of a semester in one place - set the
// class-work end date for a whole year, review who is detained (Student Review: HODs prepare, Principal / Office
// confirm), and see whether the next semester is ready while the finished one's marks are closed (Readiness).
// Plan: ~/.claude/plans/delightful-plotting-volcano.md (Semester Changeover).

const TABS = [{ key: "dates", label: "Semester Dates" }, { key: "past", label: "Past Semesters" }] as const;
type Tab = (typeof TABS)[number]["key"];

export function SemesterChangeover() {
  const user = useAuthStore((s) => s.user);
  const [tab, setTab] = useState<Tab>("dates");
  // Principal / College Admin (normalized to PRINCIPAL) set semester dates; the College Office views them.
  const canEdit = canSetSemesterDates(user);
  return (
    <div className="space-y-6">
      <PageHeader title="Semester Changeover" description="Each semester's dates for a whole year: when attendance posting opens and closes, and when class work starts and ends." />
      <div className="flex flex-wrap gap-1 border-b">
        {TABS.map((t) => (
          <button key={t.key} type="button" onClick={() => setTab(t.key)}
            className={cn("-mb-px border-b-2 px-4 py-2 text-sm font-medium transition-colors", tab === t.key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground")}>{t.label}</button>
        ))}
      </div>
      {tab === "dates" && <ChangeoverDates canEdit={canEdit} />}
      {tab === "past" && <PastSemesters />}
    </div>
  );
}
