import { bfTotal, loadSectionBroughtForward } from "@/lib/studentAttendance/broughtForward";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { istDateKey } from "@/lib/attendance/istTime";
import { toDate } from "@/lib/utils";
import { loadEffectiveTiming, matchesCurrentSemester, resolveCurrentSemester, writableSemester, SEMESTERS_ENDED } from "@/lib/college/semester";
import { loadAcademicYearConfig, sessionInAcademicYear, windowForAcademicYear } from "@/lib/studentAttendance/academicYearWindow";
import { indexSessions, isOnDutyMark, tallyStudent } from "@/lib/studentAttendance/counting";
import { sharedCached } from "@/lib/cache/sharedCache";
import { attendanceHistoryTag, combineTally, historyCacheKey, historyTallies, OVERVIEW_HISTORY_TTL_MS } from "@/lib/studentAttendance/overviewHistory";
import { effectiveJoiningDate } from "@/lib/studentAttendance/joiningDate";
import { calcPercent } from "@/lib/studentAttendance/percentage";
import type { StudentAttendanceSession } from "@/types";

// Attendance figures for the HOD Students page overview - only the sections the page shows: each student's semester
// % (the current semester of their section's course-year, from its start to today, counted the same way as every
// report: own roster entries, Date of Joining, on duty left out) and today's mark. One query per section for the
// semester and one per 30 sections for today - no timetable reads, so it stays quick.

type Db = FirebaseFirestore.Firestore;
export interface OverviewSectionRef { id: string; courseId: string; year: number }
export interface OverviewStudentRef { id: string; sectionId: string | null; dateOfJoining?: string | null }

export interface OverviewAttendance {
  pct: Record<string, number>;
  today: Record<string, "P" | "A" | "OD">;
  section: Record<string, { pct: number | null; below: number; below65: number; todayPct: number | null; semester: number | null }>;
}

export async function overviewAttendance(db: Db, collegeId: string, sections: OverviewSectionRef[], students: OverviewStudentRef[], short = 75): Promise<OverviewAttendance> {
  const college = db.collection("colleges").doc(collegeId);
  const today = nowInIndia().dateISO;
  const cfg = await loadAcademicYearConfig(db, collegeId);
  const window = windowForAcademicYear(cfg.currentLabel, cfg);
  const timing = new Map<string, ReturnType<typeof loadEffectiveTiming>>();
  const timingOf = (courseId: string, year: number) => {
    const k = `${courseId}_${year}`;
    if (!timing.has(k)) timing.set(k, loadEffectiveTiming(db, collegeId, courseId, year).catch(() => null));
    return timing.get(k)!;
  };
  const bySection = new Map<string, OverviewStudentRef[]>();
  for (const s of students) if (s.sectionId) bySection.set(s.sectionId, [...(bySection.get(s.sectionId) ?? []), s]);

  const out: OverviewAttendance = { pct: {}, today: {}, section: {} };
  const todaySessions: StudentAttendanceSession[] = [];
  await Promise.all(sections.filter((s) => bySection.has(s.id)).map(async (sec) => {
    const t = await timingOf(sec.courseId, sec.year);
    const current = resolveCurrentSemester(t, new Date());
    const startRaw = t?.semesters?.find((x) => x.semester === current)?.startDate;
    const start = startRaw ? toDate(startRaw) : null;
    const from = start ? istDateKey(start) : window?.from;
    const studentsHere = bySection.get(sec.id) ?? [];
    const refs = studentsHere.map((stu) => ({ id: stu.id, joinedOn: effectiveJoiningDate(stu) }));
    const counts = (r: StudentAttendanceSession) => matchesCurrentSemester(r.semester, current) && sessionInAcademicYear(r, window ?? null);
    const base = () => college.collection("studentAttendance").where("sectionId", "==", sec.id).where("status", "==", "SUBMITTED");
    // Every semester ended, no next one set: nothing is counted (the reset state), not the whole academic year.
    let history: Record<string, [number, number]> = {};
    let todayList: StudentAttendanceSession[] = [];
    if (current !== SEMESTERS_ENDED) {
      // The days before today are kept (shared by every server instance, expired by any change to a past day - see
      // overviewHistory.ts); today's sessions are read fresh. History + today is the old single pass, session by session.
      history = await sharedCached(
        historyCacheKey({ collegeId, sectionId: sec.id, from: from ?? null, today, semester: current, academicYear: window ? `${window.label}|${window.from}|${window.to}` : "", students: refs }),
        OVERVIEW_HISTORY_TTL_MS,
        async () => {
          let q: FirebaseFirestore.Query = base();
          if (from) q = q.where("date", ">=", from);
          q = q.where("date", "<", today);
          return historyTallies((await q.get()).docs.map((d) => d.data() as StudentAttendanceSession).filter(counts), refs);
        },
        [attendanceHistoryTag(collegeId)],
        { localMs: 0 },
      );
      todayList = (await base().where("date", "==", today).get()).docs.map((d) => d.data() as StudentAttendanceSession)
        .filter((r) => (!from || r.date >= from) && counts(r));
    }
    todaySessions.push(...todayList);
    const todayIndexed = indexSessions(todayList);
    let held = 0, attended = 0, below = 0, below65 = 0;
    // Brought-forward totals (broughtForward.ts) when this semester's window covers their whole period.
    const bf = await loadSectionBroughtForward(college.firestore, college.id, sec.id);
    for (const stu of studentsHere) {
      const own = combineTally(history, tallyStudent(todayIndexed, stu.id, effectiveJoiningDate(stu)), stu.id);
      const b = bfTotal(bf.get(stu.id) ?? [], { from: from ?? null, to: today });
      const tally = { held: own.held + b.held, attended: own.attended + b.attended };
      const p = calcPercent(tally.attended, tally.held);
      if (p == null) continue;
      out.pct[stu.id] = p;
      held += tally.held; attended += tally.attended;
      if (p < short) below += 1;
      if (p < 65) below65 += 1;
    }
    out.section[sec.id] = { pct: calcPercent(attended, held), below, below65, todayPct: null, semester: writableSemester(current) };
  }));

  // Today: P if present in any period, OD if only on duty, A if absent in every period marked so far.
  const todayCounts = new Map<string, { marked: number; present: number }>();
  for (const s of todaySessions) {
    const c = todayCounts.get(s.sectionId ?? "") ?? { marked: 0, present: 0 };
    for (const e of s.entries ?? []) {
      const cur = out.today[e.studentId];
      if (e.status === "PRESENT") out.today[e.studentId] = "P";
      else if (isOnDutyMark(e.status)) { if (cur !== "P") out.today[e.studentId] = "OD"; }
      else if (!cur) out.today[e.studentId] = "A";
      if (isOnDutyMark(e.status)) continue;
      c.marked += 1;
      if (e.status === "PRESENT") c.present += 1;
    }
    todayCounts.set(s.sectionId ?? "", c);
  }
  for (const [id, c] of todayCounts) if (out.section[id]) out.section[id].todayPct = calcPercent(c.present, c.marked);
  return out;
}
