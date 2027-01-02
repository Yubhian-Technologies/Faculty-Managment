import type { ReactNode } from "react";
import { formatDate } from "@/lib/utils";

export interface PeriodCoverageEntry {
  /** A Honors / Minor class: no section of its own. */
  programme?: "HONORS" | "MINOR";
  date: string;
  day: string;
  periodNumber: number;
  timetableSlotId: string;
  sectionName?: string;
  subjectName: string;
  // Course short code, semester and subject short code - all optional, since
  // each has a source that may be unset (a deleted course doc, a slot
  // published before TimetableSlot.semester existed, a subject with no
  // shortCode). Only LeaveApplyForm's card renders them today; the other
  // callers of this grid keep their existing layout.
  courseCode?: string;
  year?: number;
  semester?: number | null;
  subjectCode?: string;
  // "HH:MM" clock time, when this period's course-year has a CourseYearTiming
  // configured - see lib/leave/periodCoverage.ts's RequiredPeriod.
  startTime?: string;
  endTime?: string;
  /** Handed to the applicant through Work Adjustments (lib/leave/periodCoverage.ts RequiredPeriod.takenFrom). */
  takenFrom?: { facultyName: string; subjectName: string };
  /** A lab period: the substitute takes this lab and its batch, attendance only. */
  isLab?: boolean;
  /** A counselling period: the substitute takes the applicant's counselling students, attendance only. */
  isCounselling?: boolean;
  candidates: { facultyId: string; facultyName: string; facultyDepartment?: string; ownSubject?: string; coTeaching?: boolean; crtInClass?: boolean; tier?: 1 | 2 | 3; sameDepartment?: boolean }[];
  /** Set when this leave has no substitute (named or waiting) for this class yet: Adjust Coverage shows "Needs Cover". */
  needsCover?: boolean;
  /** The substitute already named for this class (Adjust Coverage pre-selects it). */
  currentSubstituteId?: string;
  /** A second faculty of this class (same students): filled in as the cover without being asked. */
  coFaculty?: { facultyId: string; facultyName: string };
}

interface PeriodCoverageGridProps {
  periods: PeriodCoverageEntry[];
  // Callers keep their own picker/state (a plain Select in LeaveApplyForm and
  // AdjustCoverageDialog, an Adjustment/Replacement toggle in
  // LeaveApprovalQueue) - this component only owns the grouping/layout, not
  // what's picked for each period.
  renderPeriod: (period: PeriodCoverageEntry, key: string) => ReactNode;
  /** "list": one period per row (Apply Leave); default "grid": up to 3 a row. */
  layout?: "grid" | "list";
}

// Every period-substitute picker in the leave module (LeaveApplyForm,
// AdjustCoverageDialog, LeaveApprovalQueue's coverage adjustment) used to list
// periods as one flat row per period, dates interleaved with no grouping. This
// groups them by date instead - each date's own periods sit together, laid
// out up to 3 to a row (Period 1, 2, 3, then wrapping to a new row for a 4th+)
// rather than one per line, since a teaching day rarely has more than a
// handful of periods and reads far more compactly as a small grid than a long
// vertical scroll. Sorted by date, then by period number within a date,
// regardless of the order the API returned them in.
export function PeriodCoverageGrid({ periods, renderPeriod, layout = "grid" }: PeriodCoverageGridProps) {
  const byDate = new Map<string, PeriodCoverageEntry[]>();
  for (const p of periods) {
    if (!byDate.has(p.date)) byDate.set(p.date, []);
    byDate.get(p.date)!.push(p);
  }
  const dates = [...byDate.keys()].sort();

  return (
    <div className="space-y-3">
      {dates.map((date) => {
        const dayPeriods = [...byDate.get(date)!].sort((a, b) => a.periodNumber - b.periodNumber);
        return (
          <div key={date} className="space-y-1.5">
            <p className="text-xs font-semibold text-foreground">
              {formatDate(new Date(date))}
              {dayPeriods[0]?.day ? <span className="font-normal text-muted-foreground"> · {dayPeriods[0].day}</span> : null}
            </p>
            <div className={layout === "list" ? "divide-y rounded-lg border bg-background" : "grid grid-cols-1 sm:grid-cols-3 gap-2"}>
              {dayPeriods.map((p) => renderPeriod(p, `${p.date}|${p.timetableSlotId}`))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
