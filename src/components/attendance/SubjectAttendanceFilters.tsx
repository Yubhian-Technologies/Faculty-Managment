"use client";

import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { hasSubjectFilters, NO_SUBJECT_FILTERS, type SubjectFilters } from "@/lib/studentAttendance/subjectFilters";
import { SUBJECT_ATTENDANCE_CATEGORIES, type SubjectAttendanceCategory } from "@/lib/studentAttendance/subjectCategory";

// Narrows an already-loaded per-subject attendance table (one student) - by
// subject, shortage, or a percentage band. Purely client-side: nothing refetches.
// HOD/Panel staff views of a student's attendance (StudentAttendanceHistoryReport.tsx)
// are the only caller - the student's own self-service report
// (StudentAttendanceReport.tsx) shows its subject table unfiltered.
export function SubjectAttendanceFilters({
  value,
  onChange,
  threshold,
  subjectType,
  onSubjectType,
  onClear,
}: {
  value: SubjectFilters;
  onChange: (f: SubjectFilters) => void;
  threshold: number;
  /** The chosen group (Theory / Labs / Non Teaching); "ALL" = nothing chosen, every subject. */
  subjectType: SubjectAttendanceCategory | "ALL";
  onSubjectType: (t: SubjectAttendanceCategory | "ALL") => void;
  /** Clears the percentage filters and the chosen group. */
  onClear: () => void;
}) {
  const num = (v: string) => (v.trim() === "" || Number.isNaN(Number(v)) ? null : Math.min(100, Math.max(0, Number(v))));

  return (
    <div className="space-y-3 rounded-2xl border border-border/60 bg-muted/20 p-3 sm:p-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={value.shortageOnly}
            onChange={(e) => onChange({ ...value, shortageOnly: e.target.checked })}
          />
          Below {threshold}% only
        </label>
        <div className="w-24 space-y-1">
          <label className="text-xs font-medium text-muted-foreground">Min %</label>
          <Input type="number" min={0} max={100} value={value.minPercent ?? ""} onChange={(e) => onChange({ ...value, minPercent: num(e.target.value) })} />
        </div>
        <div className="w-24 space-y-1">
          <label className="text-xs font-medium text-muted-foreground">Max %</label>
          <Input type="number" min={0} max={100} value={value.maxPercent ?? ""} onChange={(e) => onChange({ ...value, maxPercent: num(e.target.value) })} />
        </div>
        {/* Nothing chosen = every subject; clicking the chosen circle again clears it. */}
        <div className="flex flex-wrap items-center gap-4" role="radiogroup" aria-label="Subject Type">
          {SUBJECT_ATTENDANCE_CATEGORIES.map((c) => (
            <label key={c.key} className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="subject-type"
                checked={subjectType === c.key}
                onChange={() => undefined}
                onClick={() => onSubjectType(subjectType === c.key ? "ALL" : c.key)}
              />
              {c.label}
            </label>
          ))}
        </div>
        {(hasSubjectFilters(value) || subjectType !== "ALL") && (
          <Button variant="ghost" size="sm" onClick={() => { onChange(NO_SUBJECT_FILTERS); onClear(); }}>Clear filters</Button>
        )}
      </div>
    </div>
  );
}
