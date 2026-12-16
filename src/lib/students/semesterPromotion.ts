import { semesterState } from "@/lib/college/semesterPhase";
import { dmy } from "@/lib/utils";
import type { StoredSemester } from "@/lib/college/semesterDates";
import { semLabel } from "@/lib/academic/format";

// Semester promotion: when a semester has ended, the students who are still on the rolls move to the next one.
// Detained and discontinued students are never promoted (a detained student repeats the semester they missed with
// the junior batch; a discontinued one has left). A student's `currentSemester` is set only by this step, by the
// year promotion (first semester of the new year) and by placing a detained student (the semester they missed).
// The timetable, subjects and teaching assignments are NOT moved: they belong to the semester and apply by its dates.
// Pure - the routes load and write.

type TimingLike = { semesters?: StoredSemester[] | null; pastSemesters?: StoredSemester[] | null } | null | undefined;

export type PromotionWindow = { ok: true; from: number; to: number; endedOn: string } | { ok: false; reason: string };

/** Which semester just ended and which one is next, for a section's course-year, today. */
export function promotionWindow(timing: TimingLike, now: Date = new Date(), year?: number | null): PromotionWindow {
  const sl = (n: number) => (year ? semLabel(n, year) : String(n));
  const state = semesterState(timing, now);
  if (state.phase === "NONE") return { ok: false, reason: "No semester dates are set for this class, so there is nothing to promote to. Ask the Principal to set them." };
  if (state.current) {
    return { ok: false, reason: `Semester ${sl(state.current.semester)} is still running (it ends on ${dmy(state.current.end)}). Promote the students after its Semester End.` };
  }
  const prev = state.previous;
  const next = state.upcoming;
  if (!prev) return { ok: false, reason: "No semester has ended yet for this class." };
  if (!next) return { ok: false, reason: `Semester ${sl(prev.semester)} has ended and no next semester is set. If it was the last semester of the year, use Year Promotion.` };
  if (next.semester !== prev.semester + 1) {
    return { ok: false, reason: `The next semester set for this class is Semester ${sl(next.semester)}, not ${sl(prev.semester + 1)}. Use Year Promotion to move the cohort to the next year.` };
  }
  return { ok: true, from: prev.semester, to: next.semester, endedOn: prev.end };
}

export interface PromotionStudent {
  status?: string;
  currentSemester?: number | null;
}

export interface PromotionVerdict { eligible: boolean; reason?: string; alreadyPromoted?: boolean }

/** Who may be promoted from `from` to `to`: Regular students not already there. A backlog never holds anyone back. */
export function promotionVerdict(s: PromotionStudent, from: number, to: number, year?: number | null): PromotionVerdict {
  const sl = (n: number) => (year ? semLabel(n, year) : String(n));
  if (s.status === "DETAINED") return { eligible: false, reason: "Detained - repeats this semester with a junior batch" };
  if (s.status === "DISCONTINUED") return { eligible: false, reason: "Discontinued" };
  if (s.status === "GRADUATED") return { eligible: false, reason: "Graduated" };
  if (typeof s.currentSemester === "number" && s.currentSemester >= to) return { eligible: false, reason: `Already in Semester ${sl(s.currentSemester)}`, alreadyPromoted: true };
  if (typeof s.currentSemester === "number" && s.currentSemester < from) return { eligible: false, reason: `Still in Semester ${sl(s.currentSemester)}, not ${sl(from)}` };
  return { eligible: true };
}

/** The first semester of a course-year timing (what a student promoted into that year starts in), or null. */
export function firstSemesterOf(timing: TimingLike): number | null {
  const nums = (timing?.semesters ?? []).map((s) => Number((s as { semester?: unknown }).semester)).filter((n) => Number.isFinite(n) && n > 0);
  return nums.length ? Math.min(...nums) : null;
}
