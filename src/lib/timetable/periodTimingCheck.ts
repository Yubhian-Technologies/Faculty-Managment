import type { CourseYearTiming } from "@/types";
import { formatTime12h } from "@/lib/utils";

// What the period timings editor shows while typing. PATCH /api/college/course-year-timings
// applies the same rules on save and stays the enforcement.

export interface PeriodDraft {
  startTime: string;
  endTime: string;
}

export interface BreakGap {
  label: "Lunch Break" | "Short Break";
  /** 0-based index of the period the break follows. */
  afterIndex: number;
  requiredMinutes: number;
  /** null while a time on either side is blank. */
  gapMinutes: number | null;
}

export function minutesBetween(from: string, to: string): number | null {
  if (!from || !to) return null;
  const toMinutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  return toMinutes(to) - toMinutes(from);
}

export function checkPeriodTimings(
  periods: PeriodDraft[],
  timing: Pick<CourseYearTiming, "collegeStartTime" | "collegeEndTime" | "lunchBreak" | "shortBreaks">,
): { errors: (string | null)[]; breaks: BreakGap[] } {
  const errors = periods.map((p, i) => {
    if (!p.startTime || !p.endTime) return "Enter the start and end time.";
    if (p.endTime <= p.startTime) return "End time must be after start time.";
    if (p.startTime < timing.collegeStartTime) return `College day starts at ${formatTime12h(timing.collegeStartTime)}.`;
    if (p.endTime > timing.collegeEndTime) return `College day ends at ${formatTime12h(timing.collegeEndTime)}.`;
    const previous = periods[i - 1];
    if (previous?.endTime && p.startTime < previous.endTime) return `Overlaps Period ${i}.`;
    return null;
  });

  const configured = [
    ...(timing.lunchBreak ? [{ label: "Lunch Break" as const, ...timing.lunchBreak }] : []),
    ...(timing.shortBreaks ?? []).map((b) => ({ label: "Short Break" as const, ...b })),
  ];
  const breaks = configured
    // A break after the last period has no following period to check against.
    .filter((b) => b.afterPeriod >= 1 && b.afterPeriod < periods.length && b.durationMinutes > 0)
    .map((b) => ({
      label: b.label,
      afterIndex: b.afterPeriod - 1,
      requiredMinutes: b.durationMinutes,
      gapMinutes: minutesBetween(periods[b.afterPeriod - 1].endTime, periods[b.afterPeriod].startTime),
    }));

  return { errors, breaks };
}
