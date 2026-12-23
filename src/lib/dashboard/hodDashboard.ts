import { isOnDutyMark } from "@/lib/studentAttendance/counting";

// Pure figures for the HOD dashboard (components/hod/HodDashboardHome.tsx, GET /api/college/hod/dashboard). The
// server loads; everything that turns records into numbers lives here so it can be tested.

/** One class (section + period) today. */
export type ClassStatus = "POSTED" | "NOW" | "OVERDUE" | "UPCOMING";

export interface ClassCell {
  status: ClassStatus;
  /** Taught by a substitute or through a class adjustment. */
  covered: boolean;
  subject: string;
  faculty: string;
  facultyId?: string;
  facultyDepartment?: string;
  /** The other faculty timetabled in the same section + period (a lab several teach together). */
  sharedWith?: string[];
  start: string;
  end: string;
  /** A posted period: students present / marked (on duty counts as present; the "/" number is everyone marked). */
  present?: number;
  total?: number;
  /** Those marked absent in it (for the cell's detail). */
  absent?: { name: string; rollNumber: string }[];
  /**
   * Two or more lists marked for the same section + period (split lab batches, each with its own subject / teacher):
   * one entry each, so a cell never pairs one lab's subject with another lab's teacher. Absent for a single list.
   */
  parts?: CellPart[];
  /** A posted period (Day Report): students on duty, the class work recorded, and how it was posted. */
  onDuty?: number;
  classWork?: string;
  flags?: CellFlags;
}

/** One marked list in a period several marked (split lab batches). */
export interface CellPart {
  subject: string;
  faculty: string;
  batch?: string;
  present: number;
  total: number;
  absent: { name: string; rollNumber: string }[];
}

/** How a posted period came to be (Day Report badges): late, offline, edited, adjusted, substitute, attendance only. */
export interface CellFlags {
  late?: { reason: string; notCheckedIn?: boolean; submittedAt?: string };
  offline?: { markedAt: string };
  edited?: { byName: string; reason?: string };
  adjustedFrom?: string;
  substituteFor?: string;
  attendanceOnly?: boolean;
}

const RANK: Record<ClassStatus, number> = { POSTED: 3, NOW: 2, OVERDUE: 1, UPCOMING: 0 };

/** A period's state at `nowHHMM` ("HH:MM", India time): posted wins; otherwise running, ended (overdue) or later. */
export function classStatus(posted: boolean, start: string, end: string, nowHHMM: string): ClassStatus {
  if (posted) return "POSTED";
  if (end && nowHHMM >= end) return "OVERDUE";
  if (start && nowHHMM >= start) return "NOW";
  return "UPCOMING";
}

/** Two faculty can hold the same section + period (a split lab, a substitute): the one further along stands for it. */
export function mergeCell(a: ClassCell | undefined, b: ClassCell): ClassCell {
  if (!a) return b;
  const pick = RANK[b.status] > RANK[a.status] ? b : a;
  // Every teacher of the period is kept: the one standing for it + the others (never the same name twice).
  const names = [...new Set([a.faculty, ...(a.sharedWith ?? []), b.faculty, ...(b.sharedWith ?? [])].filter(Boolean))];
  const sharedWith = names.filter((n) => n !== pick.faculty);
  return { ...pick, covered: a.covered || b.covered, ...(sharedWith.length ? { sharedWith } : {}) };
}

/** "Physics Lab (Batch 1) · A - 31/33" - one line per marked list of a split period. */
export const cellPartLabel = (x: CellPart) => `${x.subject}${x.batch ? ` (${x.batch})` : ""} · ${x.faculty} - ${x.present}/${x.total}`;

/** Who marked a posted period: each marker of a split period, else the one who marked it. */
export const cellPosters = (cell: Pick<ClassCell, "faculty" | "parts">): string[] =>
  cell.parts?.length ? [...new Set(cell.parts.map((x) => x.faculty).filter(Boolean))] : cell.faculty ? [cell.faculty] : [];

/**
 * The name a class cell shows: a posted period = who marked it (the server puts them in `faculty`; with a lab
 * several teach, not whichever was timetabled first); otherwise every teacher timetabled in it ("A, B, C").
 */
export function cellFacultyLabel(cell: Pick<ClassCell, "faculty" | "sharedWith" | "status" | "parts">): string {
  if (cell.status === "POSTED") return cell.parts?.length ? [...new Set(cell.parts.map((x) => x.faculty).filter(Boolean))].join(", ") : cell.faculty;
  return [cell.faculty, ...(cell.sharedWith ?? [])].filter(Boolean).join(", ");
}

export interface TodaySession {
  sectionId: string;
  date: string;
  periodNumber?: number;
  entries: { studentId: string; status: string | null }[];
}

export interface SectionToday {
  sectionId: string;
  /** Marks counted (on duty left out) and of those present - over every posted period today. */
  counted: number;
  present: number;
  pct: number | null;
  /** Students marked in at least one period today and present in none. */
  absentAllDay: number;
  students: number;
}

export interface PermissionDaySession {
  sectionId?: string;
  periodNumber?: number;
  entries?: { studentId: string; name: string; rollNumber: string; status?: string | null }[];
}

/**
 * Students on approved permission ALL DAY (Day Report): every class they were marked in that day is On Duty, so there
 * is nothing left to judge and they are never in "absent all day". A student on permission for only some classes is
 * judged on the rest (not listed here). `periods` = the periods they were on duty, ascending.
 */
export function studentsOnPermissionAllDay(
  sessions: PermissionDaySession[],
  sectionLabel: (sectionId: string) => string,
): { name: string; rollNumber: string; section: string; periods: number[] }[] {
  const by = new Map<string, { name: string; rollNumber: string; section: string; periods: number[]; judged: number }>();
  for (const s of sessions) for (const e of s.entries ?? []) {
    const k = `${s.sectionId ?? ""}|${e.studentId}`;
    const cur = by.get(k) ?? { name: e.name, rollNumber: e.rollNumber, section: sectionLabel(s.sectionId ?? ""), periods: [], judged: 0 };
    if (isOnDutyMark(e.status)) {
      if (s.periodNumber != null && !cur.periods.includes(s.periodNumber)) cur.periods.push(s.periodNumber);
    } else cur.judged += 1;
    by.set(k, cur);
  }
  const out: { name: string; rollNumber: string; section: string; periods: number[] }[] = [];
  for (const { judged, ...v } of by.values()) {
    if (judged > 0 || v.periods.length === 0) continue;
    out.push({ ...v, periods: [...v.periods].sort((a, b) => a - b) });
  }
  return out;
}

/** Each section's student attendance so far today, from its posted periods (the same marks every report counts). */
export function sectionAttendanceToday(sessions: TodaySession[]): SectionToday[] {
  const by = new Map<string, { counted: number; present: number; perStudent: Map<string, { held: number; present: number }> }>();
  for (const s of sessions) {
    const cur = by.get(s.sectionId) ?? { counted: 0, present: 0, perStudent: new Map() };
    for (const e of s.entries) {
      if (isOnDutyMark(e.status)) continue;
      cur.counted += 1;
      const st = cur.perStudent.get(e.studentId) ?? { held: 0, present: 0 };
      st.held += 1;
      if (e.status === "PRESENT") { cur.present += 1; st.present += 1; }
      cur.perStudent.set(e.studentId, st);
    }
    by.set(s.sectionId, cur);
  }
  return [...by.entries()].map(([sectionId, v]) => ({
    sectionId,
    counted: v.counted,
    present: v.present,
    pct: v.counted ? Math.round((v.present / v.counted) * 1000) / 10 : null,
    absentAllDay: [...v.perStudent.values()].filter((x) => x.held > 0 && x.present === 0).length,
    students: v.perStudent.size,
  }));
}

/** Department average per day (present / counted marks) for the last `days` dates that had classes, oldest first. */
export function dailyTrend(sessions: TodaySession[], days: number, upTo: string): { date: string; pct: number }[] {
  const by = new Map<string, { counted: number; present: number }>();
  for (const s of sessions) {
    if (s.date > upTo) continue;
    const d = by.get(s.date) ?? { counted: 0, present: 0 };
    for (const e of s.entries) {
      if (isOnDutyMark(e.status)) continue;
      d.counted += 1;
      if (e.status === "PRESENT") d.present += 1;
    }
    by.set(s.date, d);
  }
  return [...by.entries()]
    .filter(([, v]) => v.counted > 0)
    .sort((a, b) => a[0].localeCompare(b[0]))
    .slice(-days)
    .map(([date, v]) => ({ date, pct: Math.round((v.present / v.counted) * 1000) / 10 }));
}

/** Share of students who passed every subject of a sheet (a student with no subjects is left out). */
export function passRate(records: { subjects?: { isPass: boolean }[] }[]): { students: number; passed: number; pct: number | null } {
  const withSubjects = records.filter((r) => (r.subjects?.length ?? 0) > 0);
  const passed = withSubjects.filter((r) => r.subjects!.every((s) => s.isPass)).length;
  return { students: withSubjects.length, passed, pct: withSubjects.length ? Math.round((passed / withSubjects.length) * 1000) / 10 : null };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const dayMonth = (iso: string) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1] ?? ""}`;

/** The running semester as "Odd Sem 16 Jun to 30 Oct" (parity from its number, dates without the year). */
export function semesterLabel(s: { number: number; from: string; to: string } | null | undefined): string | null {
  if (!s) return null;
  return `${s.number % 2 === 1 ? "Odd" : "Even"} Sem ${dayMonth(s.from)} to ${dayMonth(s.to)}`;
}

/** Roman year label for a section heading ("III-A"). */
export function yearRoman(year: number): string {
  return ["", "I", "II", "III", "IV", "V", "VI"][year] ?? String(year);
}
