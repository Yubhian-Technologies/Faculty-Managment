import type { Firestore } from "firebase-admin/firestore";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { REQUESTS_COL } from "@/lib/leave/balanceEngine";
import { syllabusCol } from "@/lib/subjects/syllabusServer";
import { LEAVE_TYPE_LABELS, type LeaveTypeCode } from "@/types/leave";
import { unavailableFacultyUidsOrNone } from "@/lib/auth/readOnlyFacultyLookup";
import type { DashFilter } from "./hodDashboardServer";

// Principal dashboard extras (the shared today / semester figures come from hodDashboardServer.ts with the whole
// college as scope). Faculty attendance this month by department: of the days with an attendance record, the share
// present (present, half day or on duty) - read from the same attendanceRecords the attendance report shows.

const cache = new Map<string, { at: number; value: Awaited<ReturnType<typeof compute>> }>();

export async function loadFacultyMonth(db: Firestore, collegeId: string) {
  const hit = cache.get(collegeId);
  if (hit && Date.now() - hit.at < 10 * 60_000 && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value = await compute(db, collegeId);
  cache.set(collegeId, { at: Date.now(), value });
  return value;
}

const IN = new Set(["PRESENT", "HALF_DAY", "ON_DUTY"]);

async function compute(db: Firestore, collegeId: string) {
  const today = nowInIndia().dateISO;
  const from = `${today.slice(0, 8)}01`;
  const snap = await db.collection("colleges").doc(collegeId).collection("attendanceRecords")
    .where("dateKey", ">=", from).where("dateKey", "<=", today).select("department", "status", "facultyId").get();
  const unavailable = await unavailableFacultyUidsOrNone(db, collegeId);
  const by = new Map<string, { present: number; marked: number }>();
  for (const d of snap.docs) {
    if (unavailable.has(String(d.get("facultyId") ?? ""))) continue;
    const department = String(d.get("department") ?? "").trim();
    const status = String(d.get("status") ?? "");
    // A stored Not Checked Out day (lib/attendance/pendingDay.ts) is a marked day, not a present one.
    if (!department || !(IN.has(status) || status === "ABSENT" || status === "NOT_CHECKED_OUT")) continue;
    const cur = by.get(department) ?? { present: 0, marked: 0 };
    cur.marked += 1;
    if (IN.has(status)) cur.present += 1;
    by.set(department, cur);
  }
  return {
    month: today.slice(0, 7),
    departments: [...by.entries()]
      .map(([department, v]) => ({ department, ...v, pct: v.marked ? Math.round((v.present / v.marked) * 1000) / 10 : null }))
      .sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101)),
  };
}

// ── Course / Year / Branch filter choices ─────────────────────────────────────

export interface DashFilterChoices {
  /** Every (course, year, branch) that has at least one section - the page offers only combinations that exist. */
  combos: { course: string; year: number; branch: string }[];
  /** Branch (department) name -> short code. */
  codes: Record<string, string>;
}

const filterCache = new Map<string, { at: number; value: DashFilterChoices }>();

/** The dashboard filter's choices, from the college's sections, their Course docs and the departments (10 minutes). */
export async function loadDashFilters(db: Firestore, collegeId: string): Promise<DashFilterChoices> {
  const hit = filterCache.get(collegeId);
  if (hit && Date.now() - hit.at < 10 * 60_000 && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const college = db.collection("colleges").doc(collegeId);
  const [sections, courses, departments] = await Promise.all([
    college.collection("sections").select("department", "year", "courseId").get(),
    college.collection("courses").select("name").get(),
    college.collection("departments").select("name", "code").get(),
  ]);
  const courseName = new Map(courses.docs.map((d) => [d.id, String(d.get("name") ?? "").trim()]));
  const seen = new Set<string>();
  const combos: DashFilterChoices["combos"] = [];
  for (const d of sections.docs) {
    const branch = String(d.get("department") ?? "").trim();
    const year = Number(d.get("year"));
    const course = courseName.get(String(d.get("courseId") ?? "")) ?? "";
    if (!branch || !course || !Number.isInteger(year) || year < 1) continue;
    const k = `${course}|${year}|${branch}`;
    if (seen.has(k)) continue;
    seen.add(k);
    combos.push({ course, year, branch });
  }
  combos.sort((a, b) => a.course.localeCompare(b.course) || a.year - b.year || a.branch.localeCompare(b.branch));
  const codes = Object.fromEntries(departments.docs.filter((d) => d.get("name") && d.get("code")).map((d) => [String(d.get("name")), String(d.get("code"))]));
  const value = { combos, codes };
  filterCache.set(collegeId, { at: Date.now(), value });
  return value;
}

// ── Insights: Mid marks entry, syllabus status, attendance posting this week, leave this month ─────────────────────

const insightsCache = new Map<string, { at: number; value: Awaited<ReturnType<typeof computeInsights>> }>();
const norm = (n: unknown) => String(n ?? "").trim().toUpperCase().replace(/\s+/g, " ");
const tsDay = (v: unknown): string => {
  const d = v && typeof (v as { toDate?: () => Date }).toDate === "function" ? (v as { toDate: () => Date }).toDate() : v instanceof Date ? v : null;
  return d ? new Date(d.getTime() + 330 * 60_000).toISOString().slice(0, 10) : "";
};
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** The Principal dashboard's extra panels, following its Course / Year / Branch filter where the data carries it
 *  (syllabus: course only - a subject's syllabus serves every year and branch; leave: branch only). 10 minutes. */
export async function loadDashInsights(db: Firestore, collegeId: string, filter: DashFilter) {
  const key = `${collegeId}|${norm(filter.course)}|${filter.year ?? ""}|${filter.department ?? ""}`;
  const hit = insightsCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60_000 && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value;
  const value = await computeInsights(db, collegeId, filter);
  insightsCache.set(key, { at: Date.now(), value });
  if (insightsCache.size > 200) insightsCache.delete(insightsCache.keys().next().value!);
  return value;
}

async function computeInsights(db: Firestore, collegeId: string, filter: DashFilter) {
  const college = db.collection("colleges").doc(collegeId);
  const today = nowInIndia().dateISO;
  const weekFrom = addDays(today, -6);
  const monthFrom = `${today.slice(0, 7)}-01`;
  const [courses, sheets, syllabi, sessions, leaves] = await Promise.all([
    college.collection("courses").select("name").get(),
    college.collection("midMarksSheets").select("department", "courseId", "year", "midNumber", "status").get(),
    syllabusCol(db, collegeId).select("courseName", "status").get(),
    college.collection("studentAttendance").where("date", ">=", weekFrom).select("date", "status", "department", "year", "courseId", "lateMark", "markedOffline").get(),
    REQUESTS_COL(collegeId, db).where("status", "==", "APPROVED").get(),
  ]);
  const courseName = new Map(courses.docs.map((d) => [d.id, norm(d.get("name"))]));
  const want = norm(filter.course);
  const matches = (department: unknown, year: unknown, courseId: unknown) =>
    (!filter.department || department === filter.department)
    && (!filter.year || Number(year) === filter.year)
    && (!want || courseName.get(String(courseId ?? "")) === want);

  // Mid marks entry - the latest Mid that has sheets, by stage and by branch.
  const sheetRows = sheets.docs.map((d) => d.data()).filter((x) => matches(x.department, x.year, x.courseId));
  const mid = sheetRows.reduce((m, x) => Math.max(m, Number(x.midNumber) || 0), 0);
  const ofMid = sheetRows.filter((x) => Number(x.midNumber) === mid);
  const stage = (st: string) => ofMid.filter((x) => x.status === st).length;
  const byBranch = new Map<string, { total: number; frozen: number }>();
  for (const x of ofMid) {
    const b = byBranch.get(String(x.department)) ?? { total: 0, frozen: 0 };
    b.total++; if (x.status === "FROZEN") b.frozen++;
    byBranch.set(String(x.department), b);
  }
  const midMarks = mid ? {
    mid, total: ofMid.length, frozen: stage("FROZEN"), submitted: stage("SUBMITTED"), inProgress: ofMid.length - stage("FROZEN") - stage("SUBMITTED"),
    byBranch: [...byBranch.entries()].map(([branch, v]) => ({ branch, ...v, pct: v.total ? Math.round((v.frozen / v.total) * 100) : 0 })).sort((a, b) => a.pct - b.pct),
  } : null;

  // Syllabus status (course only).
  const syl = syllabi.docs.map((d) => d.data()).filter((x) => !want || norm(x.courseName) === want);
  const sylCount = (st: string) => syl.filter((x) => x.status === st).length;
  const syllabus = { total: syl.length, frozen: sylCount("FROZEN"), submitted: sylCount("SUBMITTED"), returned: sylCount("RETURNED"), draft: sylCount("DRAFT") };

  // Attendance posted in the last 7 days - on time / marked late / marked offline, by branch.
  const posted = sessions.docs.map((d) => d.data()).filter((x) => x.status === "SUBMITTED" && matches(x.department, x.year, x.courseId));
  const postBy = new Map<string, { total: number; late: number; offline: number }>();
  for (const x of posted) {
    const b = postBy.get(String(x.department || "Not set")) ?? { total: 0, late: 0, offline: 0 };
    b.total++; if (x.lateMark) b.late++; if (x.markedOffline) b.offline++;
    postBy.set(String(x.department || "Not set"), b);
  }
  const posting = {
    from: weekFrom, to: today, total: posted.length,
    late: posted.filter((x) => x.lateMark).length, offline: posted.filter((x) => x.markedOffline).length,
    byBranch: [...postBy.entries()].map(([branch, v]) => ({ branch, ...v, onTime: v.total - v.late - v.offline })).sort((a, b) => (b.late + b.offline) / b.total - (a.late + a.offline) / a.total),
  };

  // Leave this month (approved) - days inside this month: a leave wholly in it counts its own days; one running over
  // the month's edge counts its days in the month, Sundays left out.
  const byType = new Map<string, number>();
  const byPerson = new Map<string, { name: string; department: string; days: number }>();
  let leaveDays = 0;
  for (const d of leaves.docs) {
    const r = d.data();
    if (r.isLateAttendancePenalty) continue;
    if (filter.department && r.department !== filter.department) continue;
    const from = tsDay(r.fromDate), to = tsDay(r.toDate);
    if (!from || !to || to < monthFrom || from > today) continue;
    let days: number;
    if (from >= monthFrom && to <= today) days = Number(r.totalDays) || 0;
    else { days = 0; for (let x = from < monthFrom ? monthFrom : from; x <= (to > today ? today : to); x = addDays(x, 1)) if (new Date(`${x}T00:00:00Z`).getUTCDay() !== 0) days++; }
    if (!days) continue;
    leaveDays += days;
    const type = LEAVE_TYPE_LABELS[r.leaveTypeCode as LeaveTypeCode] ?? (r.isOtherRequest ? "Other" : String(r.leaveTypeCode ?? "Other"));
    byType.set(type, (byType.get(type) ?? 0) + days);
    const p = byPerson.get(r.uid) ?? { name: String(r.employeeName ?? ""), department: String(r.department ?? ""), days: 0 };
    p.days += days; byPerson.set(r.uid, p);
  }
  const leave = {
    month: today.slice(0, 7), days: leaveDays, people: byPerson.size,
    byType: [...byType.entries()].map(([type, days]) => ({ type, days })).sort((a, b) => b.days - a.days),
    top: [...byPerson.values()].sort((a, b) => b.days - a.days).slice(0, 3),
  };
  return { midMarks, syllabus, posting, leave };
}
