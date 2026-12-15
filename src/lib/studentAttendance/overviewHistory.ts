import { createHash } from "node:crypto";
import { expireSharedTags } from "@/lib/cache/sharedCache";
import { istDateKey } from "@/lib/attendance/istTime";
import { indexSessions, tallyStudent, type CountableSession } from "./counting";

// The HOD / Principal Students overview (lib/students/hodStudentsOverviewServer.ts) shows each student's semester %,
// which needs every SUBMITTED session of the semester so far. Days before today almost never change, so that part is
// kept (per section, shared by every server instance) for OVERVIEW_HISTORY_TTL_MS; today's sessions are read fresh on
// every outer-cache miss. Counting is the SAME rule as before (counting.ts `tallyStudent`: the student's own roster
// entry, joining date, on duty left out) and is additive over sessions, so history + today = the old single pass.
//
// Freshness: a counted change to a session dated BEFORE today (late marking, office correction, past import / rollback,
// on duty applied to a past session, open-elective attendance) expires the college's history through
// `expireAttendanceHistory`, called by each of those writers after its commit (they are exactly the callers of
// `applyTallyDeltaInTx`, which the tally module documents as "every counted change"). Writes dated today never touch it
// (today is not part of the cached history). Scripts that rewrite sessions outside the app are covered only by the TTL.

export const OVERVIEW_HISTORY_TTL_MS = 10 * 60_000;

export const attendanceHistoryTag = (collegeId: string): string => `attHist:${collegeId}`;

/**
 * Expires the cached history of a college when a counted change touched a session dated before today (IST). Safe to call
 * without awaiting; a change dated today (or no date) does nothing, so ordinary live marking never empties the cache.
 */
export function expireAttendanceHistory(collegeId: string, dates: Iterable<string | null | undefined>, now: Date = new Date()): void {
  if (!collegeId) return;
  const today = istDateKey(now);
  for (const d of dates) {
    if (typeof d === "string" && d && d < today) {
      expireSharedTags([attendanceHistoryTag(collegeId)]);
      return;
    }
  }
}

export interface HistoryStudent { id: string; joinedOn?: string }
/** studentId -> [held, attended]; students with nothing counted are left out (read back as [0, 0]). */
export type HistoryTallies = Record<string, [number, number]>;

/** The per-student tally of these sessions, with the same counting rule as every report. */
export function historyTallies(sessions: CountableSession[], students: HistoryStudent[]): HistoryTallies {
  const indexed = indexSessions(sessions);
  const out: HistoryTallies = {};
  for (const s of students) {
    const t = tallyStudent(indexed, s.id, s.joinedOn);
    if (t.held > 0 || t.attended > 0) out[s.id] = [t.held, t.attended];
  }
  return out;
}

/** History + today's own tally for one student. */
export function combineTally(history: HistoryTallies, today: { held: number; attended: number }, studentId: string): { held: number; attended: number } {
  const h = history[studentId];
  return { held: (h?.[0] ?? 0) + today.held, attended: (h?.[1] ?? 0) + today.attended };
}

export interface HistoryKeyParts {
  collegeId: string;
  sectionId: string;
  /** First date counted (semester start), or null when the query has no lower bound. */
  from: string | null;
  today: string;
  /** The semester and academic-year window decide which sessions count, so they are part of the key. */
  semester: number | null;
  academicYear: string;
  students: HistoryStudent[];
}

/**
 * college | section | from | today | semester | academic year | hash of (student id, joining date). The student list and
 * the joining dates change what is tallied, so a different roster or a corrected joining date is a different entry;
 * `today` rolls the history over at midnight (yesterday becomes history).
 */
export function historyCacheKey(p: HistoryKeyParts): string {
  const hash = createHash("sha1").update(p.students.map((s) => `${s.id}:${s.joinedOn ?? ""}`).sort().join("|")).digest("hex");
  return `ovHist|${p.collegeId}|${p.sectionId}|${p.from ?? ""}|${p.today}|s${p.semester ?? ""}|${p.academicYear}|${hash}`;
}
