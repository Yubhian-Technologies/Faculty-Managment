"use client";

import { useCollegeViewOnly } from "@/hooks/useCollegeViewOnly";
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle, ArrowRight, Briefcase, CalendarCheck2, CalendarDays, ClipboardCheck, FileCheck, GraduationCap, Inbox,
  PiggyBank, ShieldAlert, ShieldCheck, UserCheck, UsersRound,
} from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { useMidPapers } from "@/hooks/useMidPapers";
import { useIncidentUnread } from "@/hooks/useIncidentUnread";
import { usePrincipalPendingHiring } from "@/hooks/usePrincipalPendingHiring";
import { isPathHidden } from "@/components/layout/navConfig";
import { istDateKey } from "@/lib/attendance/istTime";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { summarizeFacultyToday, type RosterRow } from "@/lib/dashboard/principalSummary";
import { summarize, totalFor } from "@/lib/students/strength/query";
import { deadlineProgress, type DeadlineProgress, type ProgressGroup } from "@/lib/midBank/progress";
import { LEAVE_TYPE_LABELS } from "@/types/leave";
import type { StrengthPayload } from "@/lib/students/strength/types";
import type { MidTimetable } from "@/types/midTimetable";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import {
  acronym, Bar, CRIT, fmtPct, getJson, GOOD, hhmm12, initials, Kpi, Legend, Panel, SectionTitle, SHORT, shortDay, Tag, WARN,
} from "@/components/dashboard/DashboardParts";
import { ClassGrid } from "@/components/dashboard/ClassGrid";
import { NeedsAttentionCard, type AttentionItem } from "@/components/dashboard/NeedsAttentionCard";
import { AlertsAdoptionCard } from "@/components/notifications/AlertsAdoptionCard";
import {
  ClassesTodayDetail, FacultyTodayDetail, KpiDetailDialog, ShortageDetail, StudentsTodayDetail,
  type AbsenteeRow, type BelowRow, type KpiDetailKey, type SectionTodayRow,
} from "@/components/dashboard/KpiDetails";
import { useWorkContext } from "@/hooks/useWorkContext";
import { useDashboardDate } from "@/hooks/useDashboardDate";
import { BannerDatePicker, PastDayNote } from "@/components/dashboard/DashboardDateBar";
import type { ClassCell } from "@/lib/dashboard/hodDashboard";

// Shared home dashboard for /principal and /vice-principal (and the College Admin, who signs in as Principal):
// the same content as the HOD dashboard, for the whole college. Key numbers -> what is waiting for you -> today
// (departments board - core branches, i.e. departments with sections of their own, plus one line for the rest such as
// Basic Science; the class grid with department chips; section-wise attendance; faculty attendance status; not posted
// yet; on leave) -> this semester (trend, subject-wise shortage + below 65%, shortage by department, Mid papers, exams,
// results, strength, faculty attendance this month) -> the viewer's own day when they teach. Each card loads and fails
// on its own (Retry); cards
// whose page is hidden by Nav Visibility are left out (student strength stays - its API allows the VP - just without the
// link to Students). Figures: GET /api/college/principal/dashboard (same counting
// as the HOD dashboard and the reports) and the same APIs the linked pages use.

interface TodayData {
  now: string;
  noClassReason?: string | null;
  facultyHoliday?: string | null;
  current: { start: string; end: string; next?: boolean } | null;
  classes: {
    due: number; posted: number; running: number; total: number;
    periods: number[];
    sections: { id: string; label: string; department: string }[];
    cells: Record<string, ClassCell>;
    overdue: { section: string; sectionDepartment: string; period: number; subject: string; faculty: string; teachers?: string[]; facultyId: string; facultyDepartment: string; end: string }[];
  };
  students: { pct: number | null; absentAllDay: number; sections?: SectionTodayRow[]; absentees?: AbsenteeRow[] };
  onLeave: { name: string; department: string; isHod: boolean; handoverTo: string | null; leaveType: string; halfDay: string | null; covers: { period: number; section: string; substitute: string }[]; uncovered: number;
    uncoveredPeriods?: { period: number; section: string; subject: string; start: string; end: string }[] }[];
  departments: string[];
  departmentCodes: Record<string, string>;
  byDepartment: { department: string; total: number; due: number; posted: number; overdue: number; counted: number; present: number; absentAllDay: number; pct: number | null }[];
}
interface SemesterData {
  since: string | null;
  trend: { date: string; pct: number }[];
  shortage: {
    students: number; below: number; critical: number; belowList?: BelowRow[];
    byDepartment: { department: string; students: number; below: number; pct: number | null }[];
    bySubject: { label: string; name: string; below: number }[];
    criticalList: { name: string; rollNumber: string; section: string; pct: number }[];
  };
  results: { year: number; label: string; students: number; passed: number; pct: number | null }[];
}
interface Insights {
  midMarks: { mid: number; total: number; frozen: number; submitted: number; inProgress: number; byBranch: { branch: string; total: number; frozen: number; pct: number }[] } | null;
  syllabus: { total: number; frozen: number; submitted: number; returned: number; draft: number };
  posting: { from: string; to: string; total: number; late: number; offline: number; byBranch: { branch: string; total: number; late: number; offline: number; onTime: number }[] };
  leave: { month: string; days: number; people: number; byType: { type: string; days: number }[]; top: { name: string; department: string; days: number }[] };
}
interface FilterChoices { combos: { course: string; year: number; branch: string }[]; codes: Record<string, string> }
interface Filter { course: string; year: string; branch: string }
const NO_FILTER: Filter = { course: "", year: "", branch: "" };
const FILTER_KEY = "pdash-filter";
interface FacultyMonth { month: string; departments: { department: string; present: number; marked: number; pct: number | null }[] }
type Roster = (RosterRow & { uid?: string; name?: string; designation?: string })[];
interface MyPeriod { periodNumber: number; startTime: string; endTime: string; sectionName: string; subjectName: string; sessionStatus: string | null }
/** India time now as "HH:MM" (every college is IST). */
const istHHMM = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });
type Group = ProgressGroup & { branch?: string };

// The date box at the top reads the URL (`?date=`), so the page renders under a Suspense boundary.
export function PrincipalDashboardHome({ fallbackName }: { fallbackName: string }) {
  return <Suspense fallback={null}><PrincipalDashboardBody fallbackName={fallbackName} /></Suspense>;
}

/** One day's faculty figures from the attendance roster (the day shown, or today for Needs Your Attention). */
function summarizeRoster(rosterData: Roster | undefined, myUid: string | undefined, branch: string) {
  if (!rosterData) return null;
  const rows = rosterData.filter((r) => r.role !== "COLLEGE_STAFF" && (!branch || r.department === branch));
  const sum = summarizeFacultyToday(rows);
  const lateRows = rows.filter((r) => r.status === "PRESENT" && isLateCheckIn(r.checkIn, r.permittedCheckInTime, r.lateAfter));
  const notInRows = rows.filter((r) => !["PRESENT", "HALF_DAY", "ON_DUTY", "ON_LEAVE", "ABSENT", "HOLIDAY", "WEEKEND"].includes(r.status));
  const onLeaveBy = new Map<string, number>();
  for (const r of rows) if (r.status === "ON_LEAVE") onLeaveBy.set(r.department || "", (onLeaveBy.get(r.department || "") ?? 0) + 1);
  const me = myUid ? rosterData.find((r) => r.uid === myUid) : undefined;
  return { ...sum, late: lateRows.length, lateRows, notInRows, onLeaveBy, me };
}

/** Periods not posted, per faculty member. */
function notPostedOf(data: TodayData | undefined) {
  const by = new Map<string, { name: string; department: string; items: string[] }>();
  for (const o of data?.classes.overdue ?? []) {
    // A lab several teach: listed under each of them (the first by id, the others by name).
    const teachers = o.teachers?.length ? o.teachers : [o.faculty];
    teachers.forEach((name, i) => {
      const k = (i === 0 && o.facultyId) || name;
      const cur = by.get(k) ?? { name, department: i === 0 ? o.facultyDepartment : "", items: [] };
      cur.items.push(`P${o.period} · ${o.section} ${o.subject}`);
      by.set(k, cur);
    });
  }
  return [...by.values()].sort((a, b) => b.items.length - a.items.length || a.name.localeCompare(b.name));
}

function PrincipalDashboardBody({ fallbackName }: { fallbackName: string }) {
  const midPapers = useMidPapers();
  const midWord = midPapers ? "Question Papers" : "Question Banks";
  const user = useAuthStore((s) => s.user);
  const { nameFor } = useFacultyDisplayNames();
  const { collegeInfo } = useCollegeInfo();
  const { hiddenModules, hiddenItems } = useNavVisibility();
  const shown = (href: string) => !user?.role || !isPathHidden(href, user.role, hiddenModules, hiddenItems);
  const today = istDateKey();
  // The day shown (the date box): day figures follow it; approvals, Needs Your Attention and actions stay on today.
  const dd = useDashboardDate();
  const todayLabel = dd.longLabel;
  const hour = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  // Same label as the sidebar's "Working As" (a Principal login working as Vice Principal shows Vice Principal).
  const { active: activeContext, contexts } = useWorkContext();
  // The College Office reads this page view only: nothing waits for its approval here and it has no classes.
  const viewOnly = useCollegeViewOnly();
  const roleLabel = viewOnly ? "College Office" : contexts.find((c) => c.key === activeContext && c.key !== "ME")?.label
    ?? (user?.realRole === "COLLEGE_ADMIN" ? "College Admin" : user?.role === "VICE_PRINCIPAL" ? "Vice Principal" : "Principal");

  // Course / Year / Branch filter: the whole college by default; kept on this device between visits.
  const [filter, setFilterState] = useState<Filter>(() => {
    try { const v = JSON.parse(localStorage.getItem(FILTER_KEY) ?? "null") as Filter | null; return v && typeof v === "object" ? { ...NO_FILTER, ...v } : NO_FILTER; } catch { return NO_FILTER; }
  });
  const setFilter = (next: Filter) => {
    setFilterState(next);
    try { localStorage.setItem(FILTER_KEY, JSON.stringify(next)); } catch { /* private window - not kept */ }
  };
  const qs = [filter.course && `course=${encodeURIComponent(filter.course)}`, filter.year && `year=${filter.year}`, filter.branch && `branch=${encodeURIComponent(filter.branch)}`].filter(Boolean).join("&");
  const fq = qs ? `&${qs}` : "";
  const filtered = !!qs;
  const choices = useQuery({ queryKey: ["pdash2", "filters"], queryFn: () => getJson<FilterChoices>("/api/college/principal/dashboard?part=filters"), staleTime: 10 * 60_000 });
  const liveDay = useQuery({ queryKey: ["pdash2", "today", today, qs], queryFn: () => getJson<TodayData>(`/api/college/principal/dashboard?part=today${fq}`), staleTime: 3 * 60_000, refetchInterval: 10 * 60_000 });
  const pastDay = useQuery({ queryKey: ["pdash2", "day", dd.date, qs], enabled: !dd.isToday, staleTime: 10 * 60_000, queryFn: () => getJson<TodayData>(`/api/college/principal/dashboard?part=today&date=${dd.date}${fq}`) });
  const day = dd.isToday ? liveDay : pastDay;
  const sem = useQuery({ queryKey: ["pdash2", "semester", qs], queryFn: () => getJson<SemesterData>(`/api/college/principal/dashboard?part=semester${fq}`), staleTime: 10 * 60_000 });
  const insights = useQuery({ queryKey: ["pdash2", "insights", qs], queryFn: () => getJson<Insights>(`/api/college/principal/dashboard?part=insights${fq}`), staleTime: 10 * 60_000 });
  const register = useQuery({
    queryKey: ["pdash2", "register"], staleTime: 10 * 60_000, enabled: shown("/principal/detained-students"),
    queryFn: () => getJson<{ rows?: { tab: string; department: string; course: string; year: number }[] }>("/api/college/students/lifecycle/register").then((d) => d.rows ?? []),
  });
  const month = useQuery({ queryKey: ["pdash2", "month"], queryFn: () => getJson<FacultyMonth>("/api/college/principal/dashboard?part=facultyMonth"), staleTime: 10 * 60_000, enabled: shown("/principal/attendance-report") });
  const strength = useQuery({ queryKey: ["pdash2", "strength"], queryFn: () => getJson<StrengthPayload>("/api/college/student-strength"), staleTime: 10 * 60_000 });
  const liveRoster = useQuery({ queryKey: ["pdash2", "roster", today], queryFn: () => getJson<{ roster: Roster }>(`/api/college/attendance/report?date=${today}&scope=college`).then((d) => d.roster ?? []), staleTime: 2 * 60_000 });
  const pastRoster = useQuery({ queryKey: ["pdash2", "roster", dd.date], enabled: !dd.isToday, staleTime: 10 * 60_000, queryFn: () => getJson<{ roster: Roster }>(`/api/college/attendance/report?date=${dd.date}&scope=college`).then((d) => d.roster ?? []) });
  const roster = dd.isToday ? liveRoster : pastRoster;

  // Waiting for you - each count from the list its own page shows.
  const regularize = useQuery({ queryKey: ["pdash2", "regularize"], queryFn: () => getJson<{ rows?: unknown[] }>("/api/college/attendance/regularizations?view=inbox").then((d) => d.rows?.length ?? 0), staleTime: 60_000, enabled: !viewOnly && shown("/principal/attendance-report") });
  const leave = useQuery({ queryKey: ["pdash2", "leave"], queryFn: () => getJson<{ requests?: unknown[] }>("/api/leave/applications?scope=approvals").then((d) => d.requests?.length ?? 0), staleTime: 60_000, enabled: !viewOnly && shown("/principal/leave-approvals") });
  const meetings = useQuery({ queryKey: ["pdash2", "meetings"], queryFn: () => getJson<{ requests: number; proposals: number; toReview: number; minutesDue: number; myActions: number; myActionsLate: number }>("/api/college/meetings?scope=attention"), staleTime: 5 * 60_000, enabled: !viewOnly && shown("/principal/meetings") });
  const certs = useQuery({ queryKey: ["pdash2", "certs"], queryFn: () => getJson<{ requests?: unknown[] }>("/api/college/certificate-requests?view=inbox").then((d) => d.requests?.length ?? 0), staleTime: 60_000, enabled: !viewOnly && shown("/certificates") });
  const budget = useQuery({
    queryKey: ["pdash2", "budget"], staleTime: 60_000, enabled: !viewOnly && shown("/principal/budget"),
    queryFn: () => getJson<{ requests?: { status?: string; totalAmount?: number; amount?: number }[] }>("/api/college/budget-requests").then((d) => {
      const list = (d.requests ?? []).filter((r) => r.status === "PENDING_PRINCIPAL_VERIFICATION" || r.status === "PRINCIPAL_ACCEPTED");
      return { count: list.length, amount: list.reduce((n, r) => n + (Number(r.totalAmount ?? r.amount) || 0), 0) };
    }),
  });
  // Short permission requests sit on the same Leave Approvals page, so they are counted with the leave requests.
  const shortPerms = useQuery({ queryKey: ["pdash2", "short-perms"], queryFn: () => getJson<{ permissions?: unknown[] }>("/api/leave/permissions?scope=approvals").then((d) => d.permissions?.length ?? 0), staleTime: 60_000, enabled: !viewOnly && shown("/principal/leave-approvals") });
  const perms = useQuery({ queryKey: ["pdash2", "perms"], queryFn: () => getJson<{ requests?: unknown[] }>("/api/college/student-permissions?view=inbox&limit=100").then((d) => d.requests?.length ?? 0), staleTime: 60_000, enabled: !viewOnly && shown("/principal/student-permissions") });
  const hiring = usePrincipalPendingHiring();
  const incidents = useIncidentUnread();

  const banks = useQuery({
    queryKey: ["pdash2", "banks"], staleTime: 5 * 60_000,
    queryFn: async () => {
      const d = await getJson<{ deadlines?: { id: string; locked: boolean; deadline: string; midNumber?: number }[] }>("/api/college/mid-bank-deadlines");
      const open = (d.deadlines ?? []).filter((x) => !x.locked);
      const all = await Promise.all(open.map(async (x) => {
        try { return { deadline: x, groups: (await getJson<{ groups: Group[] }>(`/api/college/mid-bank-deadlines/${encodeURIComponent(x.id)}/progress`)).groups }; }
        catch { return null; }
      }));
      const ok = all.filter((x): x is { deadline: (typeof open)[number]; groups: Group[] } => !!x);
      if (!ok.length) return null;
      const groups = ok.flatMap((x) => x.groups);
      const byBranch = new Map<string, Group[]>();
      for (const g of groups) if (g.branch) byBranch.set(g.branch, [...(byBranch.get(g.branch) ?? []), g]);
      return {
        deadline: ok.map((x) => x.deadline).sort((a, b) => a.deadline.localeCompare(b.deadline))[0],
        progress: deadlineProgress(groups),
        branches: [...byBranch.entries()].map(([branch, gs]) => {
          const p: DeadlineProgress = deadlineProgress(gs);
          return { branch, pct: p.subjects ? Math.round((p.subjectsApproved / p.subjects) * 100) : 0 };
        }).sort((a, b) => b.pct - a.pct),
      };
    },
  });
  const exams = useQuery({
    queryKey: ["pdash2", "exams", today], staleTime: 10 * 60_000,
    queryFn: () => getJson<{ timetables?: MidTimetable[] }>("/api/college/mid-timetables/published").then((d) => {
      const byDate = new Map<string, { count: number; years: Set<number>; mid: number; subjects: Set<string> }>();
      for (const t of d.timetables ?? []) for (const s of t.slots) {
        if (s.date < today) continue;
        const cur = byDate.get(s.date) ?? { count: 0, years: new Set<number>(), mid: t.midNumber, subjects: new Set<string>() };
        if (!cur.subjects.has(s.subjectId)) { cur.subjects.add(s.subjectId); cur.count += 1; }
        cur.years.add(t.year);
        byDate.set(s.date, cur);
      }
      return [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0])).slice(0, 4)
        .map(([date, v]) => ({ date, count: v.count, mid: v.mid, years: [...v.years].sort() }));
    }),
  });

  // The viewer's own classes today (a Principal / VP who teaches); the College Admin has no personal day here.
  const personal = user?.realRole !== "COLLEGE_ADMIN" && !viewOnly;
  const myDay = useQuery({
    queryKey: ["pdash2", "mine", today], enabled: personal, staleTime: 2 * 60_000, retry: false,
    queryFn: () => getJson<{ periods?: MyPeriod[] }>("/api/college/student-attendance/today-periods").then((d) => d.periods ?? []),
  });
  const [nowHM, setNowHM] = useState(istHHMM);
  useEffect(() => { const t = setInterval(() => setNowHM(istHHMM()), 30_000); return () => clearInterval(t); }, []);

  // ── Derived ──
  // Which number card's full list is open.
  const [detail, setDetail] = useState<KpiDetailKey | null>(null);
  const closeDetail = () => setDetail(null);

  const myUid = user?.uid;
  const branch = filter.branch;
  const rosterData = roster.data;
  const faculty = useMemo(() => summarizeRoster(rosterData, myUid, branch), [rosterData, myUid, branch]);
  // Today's, whatever day is shown: Needs Your Attention and the viewer's own attendance.
  const liveRosterData = liveRoster.data;
  const facultyLive = useMemo(() => summarizeRoster(liveRosterData, myUid, branch), [liveRosterData, myUid, branch]);

  const students = useMemo(() => {
    const p = strength.data;
    if (!p?.cells) return null;
    // The dashboard filter, matched by the programme's and branch's names.
    const up = (x: string) => x.trim().toUpperCase().replace(/\s+/g, " ");
    const program = filter.course ? p.meta.programs.find((x) => up(x.label) === up(filter.course))?.key ?? "\u0000" : undefined;
    const branchKey = filter.branch ? p.meta.branches.find((x) => up(x.label) === up(filter.branch))?.key ?? "\u0000" : undefined;
    const cells = p.cells.filter((c) => (!program || c.program === program) && (!branchKey || c.branch === branchKey) && (!filter.year || c.year === Number(filter.year)));
    const sum = summarize(cells, p.meta, "ENROLLED");
    const years = Array.from({ length: p.meta.maxYear || 0 }, (_, i) => i + 1)
      .map((y) => ({ year: y, count: totalFor(cells, { status: "ENROLLED", year: y }) }))
      .filter((y) => y.count > 0);
    // One year of study (a 1st-year HOD): its sections instead of a one-item year list.
    const sections = new Set(cells.filter((c) => c.count > 0 && c.section && totalFor([c], { status: "ENROLLED" }) > 0).map((c) => `${c.branch}|${c.year}|${c.section}`)).size;
    return { total: sum.total, years, sections };
  }, [strength.data, filter]);

  const codeOf = (dept: string) => day.data?.departmentCodes?.[dept] || dept.split(/[\s-]+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(and|of|&)$/i.test(w)).map((w) => w[0]).join("").toUpperCase().slice(0, 5);

  // Departments board: today's classes and students (server), faculty present / on leave (roster), shortage (semester).
  const board = useMemo(() => {
    if (!day.data) return [];
    const fac = new Map((faculty?.departments ?? []).map((d) => [d.department, d]));
    const short = new Map((sem.data?.shortage.byDepartment ?? []).map((d) => [d.department, d]));
    // Core branches only: departments with sections of their own (day.data.departments). A department without any
    // (Basic Science, whose 1st-year classes are filed under the branches) is summed into one line under the board.
    const withSections = new Set(day.data.departments);
    const names = new Set([...day.data.byDepartment.map((d) => d.department), ...day.data.departments].filter((n) => n && n !== "Not set"));
    return [...names].filter((n) => withSections.has(n)).map((department) => {
      const t = day.data!.byDepartment.find((d) => d.department === department);
      const f = fac.get(department);
      return {
        department, code: codeOf(department),
        due: t?.due ?? 0, posted: t?.posted ?? 0, overdue: t?.overdue ?? 0, pct: t?.pct ?? null, absentAllDay: t?.absentAllDay ?? 0,
        facultyPresent: f ? `${f.present}/${f.total}` : "-", onLeave: faculty?.onLeaveBy.get(department) ?? 0,
        below: short.get(department)?.pct ?? null,
      };
    }).sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101) || b.overdue - a.overdue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day.data, faculty, sem.data]);

  // Faculty of departments with no sections of their own (Basic Science ...): present / on leave, summed.
  const otherFaculty = useMemo(() => {
    if (!day.data || !faculty) return null;
    const withSections = new Set(day.data.departments);
    const list = faculty.departments.filter((d) => d.department && d.department !== "Not set" && !withSections.has(d.department));
    if (list.length === 0) return null;
    const allBs = list.every((d) => /^basic science/i.test(d.department));
    return {
      label: allBs ? "Basic Science" : "Departments without sections",
      present: list.reduce((n, d) => n + d.present, 0), total: list.reduce((n, d) => n + d.total, 0),
      onLeave: list.reduce((n, d) => n + (faculty.onLeaveBy.get(d.department) ?? 0), 0),
      parts: list.sort((a, b) => a.department.localeCompare(b.department)),
    };
  }, [day.data, faculty]);
  const departmentChips = useMemo(() => (day.data?.departments ?? []).map((name) => ({ name, code: codeOf(name) })).sort((a, b) => a.code.localeCompare(b.code)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [day.data]);

  // Not posted yet, per faculty member.
  const notPosted = useMemo(() => notPostedOf(day.data), [day.data]);

  // Faculty with a period not posted today (Needs Your Attention, always today).
  const notPostedLive = useMemo(() => notPostedOf(liveDay.data).length, [liveDay.data]);

  const waiting = [
    { key: "leave", show: shown("/principal/leave-approvals"), label: "Leave Approvals", sub: "Leave and permissions", href: "/principal/leave-approvals", count: leave.data === undefined && shortPerms.data === undefined ? undefined : (leave.data ?? 0) + (shortPerms.data ?? 0), hot: true, icon: CalendarCheck2 },
    { key: "regularize", show: !viewOnly && shown("/principal/attendance-report"), label: "Missed Check-In / Check-Out", sub: "HOD and staff reasons to decide", href: "/principal/attendance-report?tab=regularize", count: regularize.data, hot: true, icon: UserCheck },
    { key: "budget", show: shown("/principal/budget"), label: "Budget Verification", sub: budget.data?.amount ? `₹${budget.data.amount.toLocaleString("en-IN")} across ${budget.data.count} request${budget.data.count === 1 ? "" : "s"}` : "Waiting for your verification", href: "/principal/budget", count: budget.data?.count, hot: true, icon: PiggyBank },
    { key: "certs", show: shown("/certificates"), label: "Certificates", sub: "Waiting for your approval", href: "/certificates", count: certs.data, hot: false, icon: FileCheck },
    { key: "perms", show: shown("/principal/student-permissions"), label: "Student Permissions", sub: "On duty requests", href: "/principal/student-permissions", count: perms.data, hot: false, icon: ShieldCheck },
    { key: "hiring", show: shown("/principal/vacancies"), label: "Hiring", sub: "Vacancy requests to review", href: "/principal/vacancies", count: hiring.loading ? undefined : hiring.pendingCount, hot: false, icon: Briefcase },
    { key: "incidents", show: shown("/principal/incident-record"), label: "Incident Reports", sub: "Unread", href: "/principal/incident-record", count: incidents, hot: true, icon: ShieldAlert },
  ].filter((w) => w.show && !viewOnly);
  const scopeLabelShort = filter.branch ? filter.branch : filter.year || filter.course ? "this selection" : "whole college";
  // Today's problems, always listed (0 = fine), then the approvals that have something waiting.
  const attention = [
    // Always today's (a past day on the page): the links then open the pages, not that day's cards.
    { key: "notposted", label: "Periods Not Posted", sub: liveDay.data ? `${notPostedLive} faculty · ${scopeLabelShort}` : "Ended without attendance", href: dd.isToday ? "#not-posted" : "/principal/faculty-not-posted", count: liveDay.data ? liveDay.data.classes.overdue.length : undefined, hot: true },
    { key: "notin", label: "Faculty Not Checked In", sub: facultyLive ? `of ${facultyLive.total}${branch ? "" : " in the college"}` : "Today", href: dd.isToday ? "#faculty" : "/principal/attendance-report", count: facultyLive ? facultyLive.notIn + facultyLive.absent : undefined, hot: true },
    // Student Permissions is in the "Needs Your Attention" card under the key numbers, so it is not repeated here.
    ...waiting.filter((w) => w.key !== "perms" && w.key !== "certs" && (w.count === undefined || (w.count ?? 0) > 0)),
  ];
  // The full-width "Needs Your Attention" card: leave requests and student permissions waiting on the Principal.
  const leaveWaiting = (leave.data ?? 0) + (shortPerms.data ?? 0);
  const permsWaiting = perms.data ?? 0;
  const attentionItems: AttentionItem[] = [];
  if (shown("/principal/leave-approvals") && leaveWaiting > 0) attentionItems.push({ key: "leave", tone: "red", href: "/principal/leave-approvals", action: "Review",
    title: "Leave Approvals", count: leaveWaiting, sub: `Leave or permission request${leaveWaiting === 1 ? "" : "s"} waiting for your approval` });
  if (shown("/principal/student-permissions") && permsWaiting > 0) attentionItems.push({ key: "perms", tone: "amber", href: "/principal/student-permissions", action: "Review",
    title: "Student Permissions", count: permsWaiting, sub: `On-duty request${permsWaiting === 1 ? "" : "s"} waiting for your approval` });
  const certsWaiting = certs.data ?? 0;
  if (shown("/certificates") && certsWaiting > 0) attentionItems.push({ key: "certs", tone: "blue", href: "/certificates", action: "Review",
    title: "Certificate Approvals", count: certsWaiting, sub: `Request${certsWaiting === 1 ? "" : "s"} waiting for your approval` });
  const meetingRequests = meetings.data?.requests ?? 0;
  if (shown("/principal/meetings") && meetingRequests > 0) attentionItems.push({ key: "meetings", tone: "blue", href: "/principal/meetings", action: "Review",
    title: "Meeting Requests", count: meetingRequests, sub: `HOD meeting request${meetingRequests === 1 ? "" : "s"} waiting for your decision` });
  const waitingTotal = waiting.reduce((n, w) => n + (w.count ?? 0), 0);
  const waitingHot = waiting.filter((w) => w.hot).reduce((n, w) => n + (w.count ?? 0), 0);
  const waitingLoading = waiting.some((w) => w.count === undefined);

  const cls = day.data?.classes;
  const overdueFaculty = notPosted.length;
  const facultyHoliday = day.data?.facultyHoliday ?? null;
  const classHoliday = day.data?.noClassReason ?? facultyHoliday ?? null;
  const facultyOff = !!facultyHoliday || (!!faculty && faculty.total > 0 && faculty.off === faculty.total);
  const facultyPresentCount = faculty ? faculty.present + faculty.halfDay + faculty.onDuty : 0;
  const facultyHolidayText = facultyHoliday || (facultyOff ? (roster.data?.find((r) => r.remarks)?.remarks ?? "Holiday") : null);
  const myName = user ? nameFor("dashboardName", { uid: user.uid }, user.name) : fallbackName;
  const roman = (y: number) => ["I", "II", "III", "IV", "V", "VI"][y - 1] ?? String(y);

  // The filter's choices: only combinations that have sections (a year once the course is picked, a branch once both).
  const combos = choices.data?.combos ?? [];
  const upName = (x: string) => x.trim().toUpperCase().replace(/\s+/g, " ");
  const courseOptions = [...new Map(combos.map((c) => [upName(c.course), c.course])).values()].sort();
  const yearOptions = [...new Set(combos.filter((c) => !filter.course || upName(c.course) === upName(filter.course)).map((c) => c.year))].sort((a, b) => a - b);
  const branchOptions = [...new Set(combos.filter((c) => (!filter.course || upName(c.course) === upName(filter.course)) && (!filter.year || c.year === Number(filter.year))).map((c) => c.branch))]
    .sort((a, b) => (choices.data?.codes[a] ?? a).localeCompare(choices.data?.codes[b] ?? b));
  const scopeLabel = filtered
    ? [filter.course, filter.year && `${roman(Number(filter.year))} Year`, filter.branch && (choices.data?.codes[filter.branch] ?? filter.branch)].filter(Boolean).join(" · ")
    : "Whole college";
  const selectCls = "h-10 w-full rounded-lg border bg-background px-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 sm:w-auto sm:min-w-[170px]";

  return (
    <div className="mx-auto max-w-[1320px] space-y-5 pb-10">
      {/* Banner */}
      <section className="relative overflow-hidden rounded-[20px] bg-gradient-to-r from-[#1c5cab] to-[#2a78d6] px-5 pb-6 pt-6 text-white sm:px-7">
        <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/[0.07]" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold tracking-tight">{greeting}, {myName}</h1>
            <p className="mt-1 text-sm text-white/85">{todayLabel}{collegeInfo?.name ? ` · ${collegeInfo.name}` : ""}</p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs font-medium">
              <span className="rounded-full border border-white/25 bg-white/15 px-2.5 py-1">{roleLabel}</span>
              {day.data && <span className="rounded-full border border-white/25 bg-white/15 px-2.5 py-1">{day.data.departments.length} departments</span>}
              {exams.data?.[0] && <span className="rounded-full border border-white/25 bg-white/15 px-2.5 py-1">Mid-{exams.data[0].mid} from {shortDay(exams.data[0].date)}</span>}
              {sem.data?.since && <span className="rounded-full border border-white/25 bg-white/15 px-2.5 py-1">Semester Commenced: {new Date(`${sem.data.since}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "long" })}</span>}
            </div>
          </div>
          <div className="w-full rounded-xl border border-white/20 bg-white/10 px-4 py-3 sm:w-auto sm:min-w-[320px]">
            {/* The day shown: today by default; a past day's figures (approvals and actions stay on today). */}
            <BannerDatePicker day={dd} />
            <div className="mt-3 border-t border-white/15 pt-3">
            <p className="text-xs font-medium uppercase tracking-wider text-white/75">{!dd.isToday ? "Classes That Day" : day.data?.current?.next ? "Next class" : "Current Academic Status"}</p>
            {!dd.isToday ? (
              day.isLoading ? <div className="mt-1 h-5 w-32 animate-pulse rounded bg-white/20" /> : (
                <>
                  <p className="mt-1 text-sm font-semibold">{classHoliday ? `Holiday – ${classHoliday}` : cls ? `${cls.posted} of ${cls.due} periods posted · ${cls.overdue.length} not posted` : "Not available"}</p>
                  <PastDayNote day={dd} />
                </>
              )
            ) : day.isLoading ? <div className="mt-1 h-5 w-32 animate-pulse rounded bg-white/20" /> : day.data?.current ? (
              <>
                <p className="mt-0.5 text-[15px] font-semibold">{hhmm12(day.data.current.start)} – {hhmm12(day.data.current.end)}</p>
                <p className="text-xs text-white/85">{cls?.running ?? 0} classes running · {cls?.overdue.length ?? 0} not posted yet</p>
              </>
            ) : classHoliday ? (
              <>
                <p className="mt-0.5 text-[15px] font-semibold">Holiday</p>
                <p className="text-xs text-white/85">{classHoliday}</p>
              </>
            ) : <p className="mt-0.5 text-sm font-medium">No Classes Scheduled for Today</p>}
            </div>
          </div>
        </div>
      </section>

      {/* Course / Year / Branch: a bar that stays under the top bar while scrolling; every figure follows it
          (faculty and leave by branch). */}
      <section aria-label="Filter" className="z-10 rounded-2xl sm:sticky sm:top-16 sm:-mx-1 border bg-card/95 px-4 py-3 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-card/85">
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-auto">Course
            <select className={selectCls} value={filter.course} onChange={(e) => setFilter({ course: e.target.value, year: "", branch: "" })}>
              <option value="">All Courses</option>
              {courseOptions.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-auto">Year
            <select className={selectCls} value={filter.year} onChange={(e) => setFilter({ ...filter, year: e.target.value, branch: "" })}>
              <option value="">All Years</option>
              {yearOptions.map((y) => <option key={y} value={String(y)}>{roman(y)} Year</option>)}
            </select>
          </label>
          <label className="flex w-full flex-col gap-1 text-xs font-medium text-muted-foreground sm:w-auto">Branch
            <select className={selectCls} value={filter.branch} onChange={(e) => setFilter({ ...filter, branch: e.target.value })}>
              <option value="">All Branches</option>
              {branchOptions.map((b) => <option key={b} value={b}>{choices.data?.codes[b] ? `${choices.data.codes[b]} - ${b}` : b}</option>)}
            </select>
          </label>
          <div className="flex min-h-10 flex-1 flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">Showing: <b className="font-semibold text-foreground">{scopeLabel}</b></span>
            {filtered && <Button variant="outline" size="sm" onClick={() => setFilter(NO_FILTER)}>Clear</Button>}
          </div>
        </div>
      </section>

      {/* Key numbers */}
      <section aria-label="Key numbers" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Kpi icon={GraduationCap} label="Total Student Strength" href={shown("/principal/students") ? "/principal/students?tab=strength" : undefined} loading={strength.isLoading} error={strength.isError}
          value={students ? students.total.toLocaleString("en-IN") : "-"}
          sub={students ? (students.years.length > 1 ? students.years.map((y) => `${roman(y.year)} ${y.count.toLocaleString("en-IN")}`).join(" · ") : `${students.sections} section${students.sections === 1 ? "" : "s"}`) : undefined} />
        <Kpi icon={ClipboardCheck} label={dd.pick("Today's Student Attendance", "Student Attendance")} onOpen={() => setDetail("students")} loading={day.isLoading} error={day.isError}
          value={day.data?.students.pct == null ? <span className="text-base font-semibold text-muted-foreground">{classHoliday ? "Holiday" : "Not yet recorded"}</span> : day.data.students.pct.toFixed(1)} unit={day.data?.students.pct == null ? undefined : "%"}
          meter={day.data?.students.pct != null ? [{ value: day.data.students.pct, color: day.data.students.pct < SHORT ? CRIT : "var(--primary)" }] : undefined}
          sub={day.data?.students.pct != null ? `${day.data.students.absentAllDay} absent all day` : classHoliday ? classHoliday : undefined} />
        <Kpi icon={CalendarDays} label={dd.pick("Today's Class Status", "Class Status")} onOpen={() => setDetail("classes")} loading={day.isLoading} error={day.isError}
          value={classHoliday && (cls?.total ?? 0) === 0 ? <span className="text-base font-semibold text-muted-foreground">Holiday</span> : cls ? cls.posted : "-"} unit={cls && !(classHoliday && (cls?.total ?? 0) === 0) ? ` / ${cls.due} posted` : undefined}
          meter={cls && cls.due ? [{ value: (cls.posted / cls.due) * 100, color: GOOD }, { value: (cls.overdue.length / cls.due) * 100, color: CRIT }] : undefined}
          sub={classHoliday && (cls?.total ?? 0) === 0 ? classHoliday : cls ? (cls.overdue.length ? <Tag tone="crit">{cls.overdue.length} overdue · {overdueFaculty} faculty</Tag>
            // "Fully recorded" only once every period that has started is posted; before any is due, say so.
            : cls.due > 0 && cls.posted >= cls.due ? <Tag tone="good">Attendance Fully Recorded</Tag>
            : cls.due === 0 ? <Tag tone="info">None due yet</Tag>
            : <Tag tone="info">{cls.due - cls.posted} in progress</Tag>) : undefined} />
        <Kpi icon={UserCheck} label="Faculty Attendance Status" onOpen={() => setDetail("faculty")} loading={roster.isLoading} error={roster.isError}
          value={facultyOff && facultyPresentCount === 0 ? <span className="text-base font-semibold text-muted-foreground">Holiday</span> : faculty ? facultyPresentCount : "-"}
          unit={faculty && !(facultyOff && facultyPresentCount === 0) ? ` / ${faculty.total}` : undefined}
          meter={faculty && faculty.total && !facultyOff ? [
            { value: ((faculty.present - faculty.late + faculty.halfDay + faculty.onDuty) / faculty.total) * 100, color: GOOD },
            { value: (faculty.late / faculty.total) * 100, color: WARN },
            { value: (faculty.onLeave / faculty.total) * 100, color: "var(--primary)" },
            { value: ((faculty.notIn + faculty.absent) / faculty.total) * 100, color: CRIT },
          ] : undefined}
          sub={facultyOff && facultyPresentCount === 0 ? `${dd.pick("Today is", "It was a")} Holiday – ${facultyHolidayText}` : faculty ? `${faculty.late} late · ${faculty.onLeave} on leave · ${faculty.notIn + faculty.absent} ${dd.pick("Not Yet Marked Present", "Not Checked In")}` : undefined} />
        <Kpi icon={AlertTriangle} tone="crit" label={`Students Below ${SHORT}% Attendance`} onOpen={() => setDetail("shortage")} loading={sem.isLoading} error={sem.isError}
          value={sem.data ? sem.data.shortage.below.toLocaleString("en-IN") : "-"}
          sub={sem.data && sem.data.shortage.students ? <>{((sem.data.shortage.below / sem.data.shortage.students) * 100).toFixed(1)}% of students{sem.data.shortage.critical > 0 && <> · <Tag tone="crit">{sem.data.shortage.critical} below 65%</Tag></>}</> : undefined} />
        {!viewOnly && <Kpi icon={Inbox} label="Pending Actions" href="#waiting" loading={waitingLoading && waitingTotal === 0} error={false}
          value={waitingTotal} sub={waitingHot ? `${waitingHot} need you today` : "Nothing urgent"} />}
      </section>

      {/* Needs your attention: full width; only what is waiting (Work Adjustments is on the "My Work" dashboard) */}
      {!viewOnly && !leave.isLoading && !perms.isLoading && !certs.isLoading && !meetings.isLoading && <NeedsAttentionCard items={attentionItems} />}
      {/* How many of the college's faculty get alerts on a device (components/notifications/AlertsAdoptionCard.tsx). */}
      {!viewOnly && dd.isToday && <AlertsAdoptionCard />}

      {/* Waiting */}
      {/* The number cards' full lists (whole college, with the department) */}
      <KpiDetailDialog open={detail === "students"} onClose={closeDetail} title={dd.pick("Today's Student Attendance", `Student Attendance – ${dd.label}`)}
        sub={day.data ? `${fmtPct(day.data.students.pct)}${dd.pick(" so far", "")} · ${day.data.students.absentAllDay} absent all day` : undefined}
        pageHref="/principal/attendance-reports" pageLabel="Attendance Reports">
        {day.data && <StudentsTodayDetail showDepartment sections={day.data.students.sections ?? []} absentees={day.data.students.absentees ?? []} />}
      </KpiDetailDialog>
      <KpiDetailDialog open={detail === "classes"} onClose={closeDetail} title={dd.pick("Today's Class Status", `Class Status – ${dd.label}`)}
        sub={day.data ? `${day.data.classes.posted} of ${day.data.classes.due} posted · ${day.data.classes.overdue.length} not posted${dd.isToday ? ` · ${day.data.classes.running} running now` : ""}` : undefined}
        pageHref="/principal/faculty-not-posted" pageLabel="Faculty Not Posted">
        {day.data && <ClassesTodayDetail showDepartment sections={day.data.classes.sections ?? []} cells={day.data.classes.cells ?? {}} />}
      </KpiDetailDialog>
      <KpiDetailDialog open={detail === "faculty"} onClose={closeDetail} title={dd.pick("Faculty Attendance Today", `Faculty Attendance – ${dd.label}`)}
        sub={facultyOff && facultyPresentCount === 0 ? `${dd.pick("Today is", "It was a")} Holiday – ${facultyHolidayText}` : faculty ? `${faculty.present + faculty.halfDay + faculty.onDuty} of ${faculty.total} in · ${faculty.late} late · ${faculty.onLeave} on leave` : undefined}
        pageHref="/principal/attendance-report" pageLabel="Faculty Attendance">
        {roster.data && <FacultyTodayDetail showDepartment roster={roster.data} />}
      </KpiDetailDialog>
      <KpiDetailDialog open={detail === "shortage"} onClose={closeDetail} title={`Students Below ${SHORT}%`}
        sub={sem.data ? `This semester so far · ${sem.data.shortage.below} of ${sem.data.shortage.students} students` : undefined}
        pageHref="/principal/attendance-reports" pageLabel="Attendance Reports">
        {sem.data && <ShortageDetail showDepartment list={sem.data.shortage.belowList ?? []} critical={sem.data.shortage.critical} />}
      </KpiDetailDialog>

      {/* Today */}
      <section className="space-y-3">
        <SectionTitle title={dd.pick("Today's Academic Overview", "Academic Overview")} sub={!dd.isToday ? dd.longLabel : day.data ? `Updated: ${hhmm12(day.data.now)}` : undefined} />
        <Panel id="departments" title={dd.pick("Departments Today", "Departments")} sub="Lowest student attendance first" href="/principal/attendance-reports" linkLabel="Attendance Reports"
          loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
          {classHoliday && (cls?.total ?? 0) === 0 && facultyPresentCount === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{dd.pick("Today is", `${dd.label} was`)} a holiday — {classHoliday}. No classes or faculty attendance scheduled.</p>
          ) : board.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No classes or attendance {dd.onDay}.</p> : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[760px] text-sm">
                  <thead>
                    <tr className="border-b text-left text-[11px] font-medium text-muted-foreground">
                      <th className="px-2.5 py-2 font-medium">Department</th>
                      <th className="px-2.5 py-2 font-medium">Classes Posted</th>
                      <th className="px-2.5 py-2 font-medium">Not Posted</th>
                      <th className="px-2.5 py-2 font-medium">Student Attendance</th>
                      <th className="px-2.5 py-2 font-medium">Faculty Present</th>
                      <th className="px-2.5 py-2 font-medium">On Leave</th>
                      <th className="px-2.5 py-2 font-medium">Below {SHORT}%</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {board.map((d) => (
                      <tr key={d.department} className="hover:bg-muted/40">
                        <td className="px-2.5 py-2">
                          <span className="block font-semibold leading-tight">{d.code}</span>
                          <span className="block max-w-[220px] truncate text-[11px] text-muted-foreground" title={d.department}>{d.department}</span>
                        </td>
                        <td className="px-2.5 py-2">
                          <div className="flex items-center gap-2">
                            <div className="flex h-1.5 min-w-[70px] flex-1 gap-0.5 overflow-hidden rounded-full bg-muted">
                              {d.due > 0 && <i className="block h-full rounded-full" style={{ width: `${(d.posted / d.due) * 100}%`, background: GOOD }} />}
                              {d.due > 0 && d.overdue > 0 && <i className="block h-full rounded-full" style={{ width: `${(d.overdue / d.due) * 100}%`, background: CRIT }} />}
                            </div>
                            <span className="w-14 text-right font-semibold tabular-nums">{d.posted}/{d.due}</span>
                          </div>
                        </td>
                        <td className="px-2.5 py-2">{d.overdue ? <Tag tone="crit">{d.overdue}</Tag> : <Tag tone="good">0</Tag>}</td>
                        <td className="px-2.5 py-2">
                          {d.pct == null ? <span className="text-muted-foreground">Not posted yet</span> : (
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 min-w-[70px] flex-1 overflow-hidden rounded-full bg-muted">
                                <i className="block h-full rounded-full" style={{ width: `${d.pct}%`, background: d.pct < SHORT ? CRIT : "var(--primary)" }} />
                              </div>
                              <span className="w-14 text-right font-semibold tabular-nums">{fmtPct(d.pct)}</span>
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-2 font-semibold tabular-nums">{d.facultyPresent}</td>
                        <td className="px-2.5 py-2 font-semibold tabular-nums">{d.onLeave}</td>
                        <td className={cn("px-2.5 py-2 font-semibold tabular-nums", d.below != null && d.below >= 25 ? "text-red-600" : "")}>{d.below == null ? "-" : `${d.below.toFixed(1)}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Legend items={[{ color: GOOD, label: "Posted" }, { color: CRIT, label: `Not posted / below ${SHORT}%` }, { color: "var(--primary)", label: "Attendance %" }]} />
              {otherFaculty && (
                <p className="mt-3 rounded-lg border border-dashed bg-muted/30 px-3 py-2 text-xs">
                  <b className="font-semibold">{otherFaculty.label}</b>
                  <span className="text-muted-foreground"> (teaches 1st-year sections of the branches above - no sections of its own)</span>
                  {" · "}Faculty present <b className="tabular-nums">{otherFaculty.present}/{otherFaculty.total}</b>
                  {" · "}On leave <b className="tabular-nums">{otherFaculty.onLeave}</b>
                  <span className="text-muted-foreground"> · {otherFaculty.parts.map((d) => `${codeOf(d.department)} ${d.present}/${d.total}`).join(" · ")}</span>
                </p>
              )}
            </>
          )}
        </Panel>

        <SectionTitle title={dd.pick("Classes Today", "Classes")} sub={`${scopeLabel} · section-wise and period-wise`} />
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[2fr_1fr]">
          <Panel id="classes" title={dd.pick("Today's Class Schedule", "Class Schedule")} sub="Section-wise and period-wise, whole college · pick a department to narrow it"
            href="/principal/attendance-reports" linkLabel="View Attendance Reports" loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
            {cls && <ClassGrid data={cls} departments={departmentChips} roomy holidayReason={classHoliday} onMore={() => setDetail("classes")} />}
          </Panel>
          <Panel id="by-section" title="Section-wise Student Attendance" sub={`${dd.pick("Today's attendance", "Attendance")} – lowest first, all departments`} loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
            {day.data && (day.data.noClassReason && (day.data.students.sections ?? []).length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{dd.pick("Today is", `${dd.label} was`)} a holiday — {day.data.noClassReason}</p>
            ) : (day.data.students.sections ?? []).length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Attendance Not Yet Recorded</p>
            ) : (
              <>
                <div className="space-y-2">
                  {[...(day.data.students.sections ?? [])].sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101)).slice(0, 10).map((s) => (
                    <Bar key={s.sectionId} label={`${s.label} · ${codeOf(s.department)}`} title={`${s.label} (${s.department})`} value={s.pct ?? 0} text={fmtPct(s.pct)}
                      sub={s.absentAllDay ? `${s.absentAllDay} absent` : undefined} low={s.pct != null && s.pct < SHORT} refLine={SHORT} />
                  ))}
                </div>
                {(day.data.students.sections ?? []).length > 10 && <p className="mt-2 text-xs text-muted-foreground">Lowest 10 of {(day.data.students.sections ?? []).length} sections.</p>}
                <Legend items={[{ color: "var(--muted-foreground)", label: "- - 75% line" }, { color: CRIT, label: "Below 75%" }]} />
              </>
            ))}
          </Panel>
        </div>

        <SectionTitle title={dd.pick("Faculty Today", "Faculty")} sub={branch ? `${choices.data?.codes[branch] ?? branch} faculty` : "Every department's faculty"} />
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          <Panel id="faculty" title="Faculty Attendance Status" sub={faculty ? `Total Faculty: ${faculty.total}` : undefined}
            href="/principal/attendance-report" linkLabel="View Faculty Attendance" loading={roster.isLoading} error={roster.isError} onRetry={() => void roster.refetch()}>
            {faculty && (facultyOff && facultyPresentCount === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{dd.pick("Today is", "It was a")} Holiday – {facultyHolidayText}</p>
            ) : (
              <>
                <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-muted">
                  {[
                    { n: faculty.present - faculty.late + faculty.halfDay + faculty.onDuty, c: GOOD },
                    { n: faculty.late, c: WARN }, { n: faculty.onLeave, c: "var(--primary)" }, { n: faculty.notIn + faculty.absent, c: CRIT },
                  ].filter((x) => x.n > 0).map((x, i) => <i key={i} className="block h-full" style={{ flex: x.n, background: x.c }} />)}
                </div>
                <Legend items={[
                  { color: GOOD, label: `Present: ${faculty.present - faculty.late + faculty.halfDay + faculty.onDuty}` },
                  { color: WARN, label: `Late Arrivals: ${faculty.late}` },
                  { color: "var(--primary)", label: `On Approved Leave: ${faculty.onLeave}` },
                  { color: CRIT, label: `Attendance Not Marked: ${faculty.notIn + faculty.absent}` },
                ]} />
                {faculty.departments.length > 1 && (
                  <div className="mt-3 space-y-2">
                    <p className="text-xs font-semibold">Lowest check-in by department</p>
                    {faculty.departments.filter((d) => d.department !== "Not set").slice(0, 6).map((d) => (
                      <Bar key={d.department} label={codeOf(d.department)} title={d.department} value={d.present} max={Math.max(d.total, 1)} text={`${d.present}/${d.total}`} />
                    ))}
                  </div>
                )}
                <ul className="mt-3 space-y-2">
                  {[...faculty.notInRows.map((r) => ({ r, tag: <Tag tone="crit">{dd.pick("Not Yet Checked In", "Not Checked In")}</Tag>, note: [codeOf(r.department || ""), r.designation].filter(Boolean).join(" · ") })),
                    ...faculty.lateRows.map((r) => ({ r, tag: <Tag tone="warn">Late</Tag>, note: [codeOf(r.department || ""), r.checkIn ? `In at ${hhmm12(r.checkIn)}` : ""].filter(Boolean).join(" · ") }))]
                    .slice(0, 5).map(({ r, tag, note }, i) => (
                      <li key={i} className="flex items-center gap-2.5 text-sm">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">{initials(r.name ?? "")}</span>
                        <span className="min-w-0 flex-1 truncate">{r.name}{note && <span className="block text-[11px] text-muted-foreground">{note}</span>}</span>
                        {tag}
                      </li>
                    ))}
                  {faculty.notInRows.length + faculty.lateRows.length === 0 && <li className="text-sm text-muted-foreground">Everyone expected {dd.onDay} checked in on time.</li>}
                </ul>
                {faculty.notInRows.length + faculty.lateRows.length > 5 && (
                  <button type="button" onClick={() => setDetail("faculty")} className="mt-2 text-xs font-medium text-primary hover:underline">
                    and {faculty.notInRows.length + faculty.lateRows.length - 5} more - see all →
                  </button>
                )}
              </>
            ))}
          </Panel>
          <Panel id="not-posted" title={dd.pick("Not Posted Yet", "Not Posted")} sub={day.data ? `Periods that have ended without attendance · ${overdueFaculty} faculty` : undefined}
            href="/principal/faculty-not-posted" linkLabel="Faculty Not Posted" loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
            {notPosted.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                {classHoliday ? `${dd.pick("Today is", `${dd.label} was`)} a holiday — ${classHoliday}.` : dd.pick("Every period that has ended is posted.", "Every period was posted.")}
              </p>
            ) : (
              <>
                <ul className="space-y-2.5">
                  {notPosted.slice(0, 6).map((n, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">{initials(n.name)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{n.name}</span>{n.department && <span className="text-muted-foreground"> · {codeOf(n.department)}</span>}
                        <span className="block truncate text-[11px] text-muted-foreground">{n.items.join(" · ")}</span>
                      </span>
                      <Tag tone="crit">{n.items.length} period{n.items.length === 1 ? "" : "s"}</Tag>
                    </li>
                  ))}
                </ul>
                {notPosted.length > 6 && (
                  <button type="button" onClick={() => setDetail("classes")} className="mt-2 text-xs font-medium text-red-700 hover:underline">
                    and {notPosted.length - 6} more faculty - see all →
                  </button>
                )}
              </>
            )}
          </Panel>
          <Panel id="on-leave" title={dd.pick("On Leave Today", "On Leave")} sub={day.data ? `${day.data.onLeave.length} faculty · HODs and uncovered classes first` : undefined}
            href="/principal/leave-approvals" linkLabel="Leave" loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
            {day.data && (day.data.onLeave.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">Nobody {dd.pick("is", "was")} on leave {dd.onDay}.</p> : (
              <>
                <ul className="space-y-2.5">
                  {day.data.onLeave.slice(0, 6).map((l, i) => (
                    <li key={i} className="flex items-start gap-2.5 text-sm">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-[11px] font-bold text-primary">{initials(l.name)}</span>
                      <span className="min-w-0 flex-1">
                        <span className="font-medium">{l.name}</span>
                        <span className="text-muted-foreground"> · {l.isHod ? "HOD, " : ""}{codeOf(l.department)} · {LEAVE_TYPE_LABELS[l.leaveType as keyof typeof LEAVE_TYPE_LABELS] ?? l.leaveType}{l.halfDay ? ` (${l.halfDay === "FN" ? "Forenoon" : "Afternoon"})` : ""}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">
                          {l.isHod && l.handoverTo ? `HOD duties with ${l.handoverTo}` : l.covers.length ? l.covers.map((c) => `P${c.period} ${c.section} → ${c.substitute}`).join(" · ") : l.uncovered ? "Classes not assigned to anyone" : `No classes ${dd.onDay}`}
                        </span>
                        {(l.uncoveredPeriods?.length ?? 0) > 0 && (
                          <span className="block text-[11px] text-red-700">
                            No substitute: {l.uncoveredPeriods!.map((u) => `P${u.period} ${u.section}${u.subject ? ` (${u.subject})` : ""}`).join(" · ")}
                          </span>
                        )}
                      </span>
                      {l.uncovered > 0 ? <Tag tone="crit">{l.uncovered} without substitute</Tag> : l.isHod ? <Tag tone="warn">HOD</Tag> : <Tag tone="good">Completed</Tag>}
                    </li>
                  ))}
                </ul>
                {day.data.onLeave.length > 6 && <p className="mt-2 text-xs text-muted-foreground">and {day.data.onLeave.length - 6} more</p>}
              </>
            ))}
          </Panel>
        </div>
      </section>

      {/* This semester - attendance */}
      <section className="space-y-3">
        <SectionTitle title="This Semester · Attendance" sub={sem.data?.since ? `Since ${new Date(`${sem.data.since}T00:00:00`).toLocaleDateString("en-IN", { day: "numeric", month: "long" })} ${sem.data.since.slice(0, 4)} · ${scopeLabel}` : scopeLabel} />
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-2">
          <Panel id="subject-shortage" title="Subject-wise Attendance Shortage" sub={`Students below ${SHORT}% in each subject · whole college`} loading={sem.isLoading} error={sem.isError} onRetry={() => void sem.refetch()}>
            {sem.data && ((sem.data.shortage.bySubject ?? []).length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No subject has students below {SHORT}%.</p>
            ) : (
              <div className="space-y-2">
                {sem.data.shortage.bySubject.map((x) => {
                  const max = Math.max(...sem.data!.shortage.bySubject.map((y) => y.below));
                  return <Bar key={x.label + x.name} wide label={x.name ? acronym(x.name) : x.label} title={`${x.name}${x.label ? ` (${x.label})` : ""}: ${x.below} students below ${SHORT}%`} value={x.below} max={max} text={`${x.below}`} sub="students" />;
                })}
              </div>
            ))}
            {sem.data && (sem.data.shortage.criticalList ?? []).length > 0 && (
              <details className="mt-3 rounded-lg border p-2.5 text-xs">
                <summary className="cursor-pointer font-semibold">Below 65% ({sem.data.shortage.critical})</summary>
                <ul className="mt-2 space-y-1">
                  {sem.data.shortage.criticalList.map((c) => (
                    <li key={c.rollNumber + c.section} className="flex justify-between gap-2"><span className="truncate">{c.name} <span className="text-muted-foreground">{c.rollNumber} · {c.section}</span></span><span className="font-semibold text-red-600 tabular-nums">{c.pct.toFixed(1)}%</span></li>
                  ))}
                </ul>
                {sem.data.shortage.critical > sem.data.shortage.criticalList.length && (
                  <button type="button" onClick={() => setDetail("shortage")} className="mt-1.5 font-medium text-primary hover:underline">See every student below {SHORT}% →</button>
                )}
              </details>
            )}
          </Panel>
          <Panel id="shortage" title="Shortage by Department" sub={`Share of students below ${SHORT}%`} loading={sem.isLoading} error={sem.isError} onRetry={() => void sem.refetch()}>
            {sem.data && (sem.data.shortage.byDepartment.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No attendance this semester yet.</p> : (
              <div className="space-y-2">
                {[...sem.data.shortage.byDepartment].sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0)).slice(0, 10).map((d) => (
                  <Bar key={d.department} label={codeOf(d.department)} title={`${d.department}: ${d.below} of ${d.students} students below ${SHORT}%`}
                    value={d.pct ?? 0} max={Math.max(...sem.data!.shortage.byDepartment.map((x) => x.pct ?? 0), 1)} text={fmtPct(d.pct)} sub={`${d.below} students`} />
                ))}
              </div>
            ))}
          </Panel>
        </div>
      </section>

      {/* This semester - exams and academics */}
      <section className="space-y-3">
        <SectionTitle title="This Semester · Exams and Academics" />
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-4">
          <Panel title={insights.data?.midMarks ? `Mid-${insights.data.midMarks.mid} Marks Entry` : "Mid Marks Entry"} sub={insights.data?.midMarks ? `${insights.data.midMarks.total} section sheets · ${scopeLabel}` : scopeLabel}
            href={shown("/principal/internal-marks") ? "/principal/internal-marks" : undefined} linkLabel="Internal Marks" loading={insights.isLoading} error={insights.isError} onRetry={() => void insights.refetch()}>
            {insights.data && (!insights.data.midMarks ? <p className="py-1 text-sm text-muted-foreground">No Mid marks sheets yet.</p> : (() => {
              const m = insights.data.midMarks;
              const segs = [{ n: m.frozen, c: GOOD, l: "Frozen" }, { n: m.submitted, c: "#86b6ef", l: "Submitted" }, { n: m.inProgress, c: WARN, l: "In progress" }];
              return (
                <>
                  <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full bg-muted">
                    {segs.filter((x) => x.n > 0).map((x) => <i key={x.l} className="block h-full" style={{ flex: x.n, background: x.c }} />)}
                  </div>
                  <Legend items={segs.map((x) => ({ color: x.c, label: `${x.l} ${x.n}` }))} />
                  {m.byBranch.length > 1 && (
                    <div className="mt-3 space-y-2">
                      <p className="text-xs font-semibold">Frozen, lowest branch first</p>
                      {m.byBranch.slice(0, 5).map((b) => <Bar key={b.branch} label={codeOf(b.branch)} title={`${b.branch}: ${b.frozen} of ${b.total} frozen`} value={b.pct} text={`${b.frozen}/${b.total}`} />)}
                    </div>
                  )}
                </>
              );
            })())}
          </Panel>
          <Panel title="Syllabus Status" sub={filter.course ? `${filter.course} subjects` : "Subjects with a syllabus started"} loading={insights.isLoading} error={insights.isError} onRetry={() => void insights.refetch()}>
            {insights.data && (insights.data.syllabus.total === 0 ? <p className="py-1 text-sm text-muted-foreground">No syllabus has been started yet.</p> : (() => {
              const y = insights.data.syllabus;
              const segs = [{ n: y.frozen, c: GOOD, l: "Frozen" }, { n: y.submitted, c: "#86b6ef", l: "Waiting to freeze" }, { n: y.draft, c: WARN, l: "Draft" }, { n: y.returned, c: CRIT, l: "Returned" }];
              return (
                <>
                  <p className="text-2xl font-bold tabular-nums">{y.frozen}<span className="text-sm font-medium text-muted-foreground"> / {y.total} frozen</span></p>
                  <div className="mt-2 flex h-3.5 gap-0.5 overflow-hidden rounded-full bg-muted">
                    {segs.filter((x) => x.n > 0).map((x) => <i key={x.l} className="block h-full" style={{ flex: x.n, background: x.c }} />)}
                  </div>
                  <Legend items={segs.map((x) => ({ color: x.c, label: `${x.l} ${x.n}` }))} />
                  {(filter.year || filter.branch) && <p className="mt-2 text-[11px] text-muted-foreground">A subject&apos;s syllabus serves every year and branch, so only the course narrows this.</p>}
                </>
              );
            })())}
          </Panel>
          <Panel title={banks.data ? `Mid-${banks.data.deadline.midNumber ?? ""} ${midWord}` : `Mid ${midWord}`}
            sub={banks.data ? `Deadline ${shortDay(banks.data.deadline.deadline)} · ${banks.data.progress.subjects} subjects` : undefined}
            loading={banks.isLoading} error={banks.isError} onRetry={() => void banks.refetch()}>
            {!banks.data ? <p className="py-1 text-sm text-muted-foreground">No Pending {midPapers ? "Question Paper" : "Question Bank"} Submissions</p> : (() => {
              const p = banks.data.progress;
              const approved = p.subjectsApproved;
              const submitted = Math.max(0, p.banksSubmitted);
              const started = Math.max(0, p.subjectsStarted - approved - submitted);
              const notStarted = Math.max(0, p.subjects - p.subjectsStarted);
              const segs = [
                { n: approved, c: GOOD, l: "Approved" }, { n: submitted, c: "#86b6ef", l: "Submitted" },
                { n: started, c: "#cde2fb", l: "In progress" }, { n: notStarted, c: "var(--muted)", l: "Not started" },
              ];
              return (
                <>
                  <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full bg-muted">
                    {segs.filter((s) => s.n > 0).map((s) => <i key={s.l} className="block h-full" style={{ flex: s.n, background: s.c }} />)}
                  </div>
                  <Legend items={segs.map((s) => ({ color: s.c, label: `${s.l} ${s.n}` }))} />
                  {banks.data.branches.length > 0 && (
                    <div className="mt-4 space-y-2">
                      <p className="text-xs font-semibold">Approved, by department</p>
                      {banks.data.branches.slice(0, 6).map((b) => <Bar key={b.branch} label={codeOf(b.branch)} title={b.branch} value={b.pct} text={`${b.pct}%`} />)}
                    </div>
                  )}
                </>
              );
            })()}
          </Panel>
          <Panel title="Upcoming Examinations" sub="Published Mid-Semester Examination Schedule" href="/principal/mid-timetable" linkLabel="Mid Timetable" loading={exams.isLoading} error={exams.isError} onRetry={() => void exams.refetch()}>
            {exams.data && (exams.data.length === 0 ? <p className="py-1 text-sm text-muted-foreground">No Mid-Semester Examinations Scheduled</p> : (
              <ul className="divide-y">
                {exams.data.map((e) => (
                  <li key={e.date} className="flex items-center gap-3 py-2 text-sm">
                    <span className="w-12 shrink-0 rounded-lg bg-primary/10 py-1 text-center text-primary">
                      <b className="block text-base leading-tight">{e.date.slice(8, 10)}</b>
                      <span className="text-[10px] font-semibold uppercase">{new Date(`${e.date}T00:00:00`).toLocaleDateString("en-IN", { month: "short" })}</span>
                    </span>
                    <span className="min-w-0"><span className="block font-medium">Mid-{e.mid} · {e.count} exam{e.count === 1 ? "" : "s"}</span><span className="block text-xs text-muted-foreground">{e.years.map(roman).join(", ")} Year</span></span>
                  </li>
                ))}
              </ul>
            ))}
          </Panel>
        </div>
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          {shown("/principal/results-analysis") && (
            <Panel title="Recent Examination Results" sub="Regular Examinations · Published Results · Overall Pass Status" href="/principal/results-analysis" linkLabel="View Result Analysis"
              loading={sem.isLoading} error={sem.isError} onRetry={() => void sem.refetch()}>
              {sem.data && (sem.data.results.length === 0 ? <p className="py-1 text-sm text-muted-foreground">No Examination Results Published Yet</p> : (
                <div className="space-y-2">
                  {sem.data.results.map((r) => <Bar key={r.year} label={r.label} value={r.pct ?? 0} text={fmtPct(r.pct)} sub={`${r.passed}/${r.students}`} />)}
                </div>
              ))}
            </Panel>
          )}
        </div>
      </section>

      {/* Institution */}
      <section className="space-y-3">
        <SectionTitle title="Institution" sub={scopeLabel} />
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
          <Panel title="Attendance Posting This Week" sub={insights.data ? `${insights.data.posting.total.toLocaleString("en-IN")} periods posted since ${shortDay(insights.data.posting.from)}` : "Last 7 days"}
            href="/principal/day-report?tab=history" linkLabel="Day Report" loading={insights.isLoading} error={insights.isError} onRetry={() => void insights.refetch()}>
            {insights.data && (insights.data.posting.total === 0 ? <p className="py-1 text-sm text-muted-foreground">No attendance posted in the last 7 days.</p> : (
              <>
                <Legend items={[
                  { color: GOOD, label: `On time ${insights.data.posting.total - insights.data.posting.late - insights.data.posting.offline}` },
                  { color: WARN, label: `Marked late ${insights.data.posting.late}` },
                  { color: "#6366f1", label: `Marked offline ${insights.data.posting.offline}` },
                ]} />
                <div className="mt-3 space-y-2">
                  {insights.data.posting.byBranch.slice(0, 6).map((b) => (
                    <div key={b.branch} className="grid grid-cols-[64px_1fr_48px] items-center gap-2 text-xs" title={`${b.branch}: ${b.onTime} on time, ${b.late} late, ${b.offline} offline`}>
                      <span className="truncate">{codeOf(b.branch)}</span>
                      <div className="flex h-2 gap-0.5 overflow-hidden rounded-full bg-muted">
                        {[{ n: b.onTime, c: GOOD }, { n: b.late, c: WARN }, { n: b.offline, c: "#6366f1" }].filter((x) => x.n > 0).map((x, i) => <i key={i} className="block h-full" style={{ flex: x.n, background: x.c }} />)}
                      </div>
                      <span className="text-right font-semibold tabular-nums">{b.total}</span>
                    </div>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-muted-foreground">Periods never posted are on the Day Report.</p>
              </>
            ))}
          </Panel>
          <Panel title="Leave This Month" sub={insights.data ? `${insights.data.leave.days} days · ${insights.data.leave.people} faculty / staff · approved` : "Approved leave"}
            href="/principal/leave-history" linkLabel="Leave Register" loading={insights.isLoading} error={insights.isError} onRetry={() => void insights.refetch()}>
            {insights.data && (insights.data.leave.days === 0 ? <p className="py-1 text-sm text-muted-foreground">No approved leave this month yet.</p> : (
              <>
                <div className="flex flex-wrap gap-2">
                  {insights.data.leave.byType.map((t) => <span key={t.type} className="rounded-lg border px-2.5 py-1.5 text-xs">{t.type} <b className="tabular-nums">{t.days}</b></span>)}
                </div>
                <p className="mt-3 text-xs font-semibold">Most days</p>
                <ul className="mt-1 space-y-1 text-xs">
                  {insights.data.leave.top.map((p) => <li key={p.name} className="flex justify-between gap-2"><span className="truncate">{p.name} <span className="text-muted-foreground">{codeOf(p.department)}</span></span><b className="tabular-nums">{p.days}</b></li>)}
                </ul>
              </>
            ))}
          </Panel>
          {shown("/principal/detained-students") && (
            <Panel title="Detained & Discontinued" sub={scopeLabel} href="/principal/detained-students" linkLabel="Register"
              loading={register.isLoading} error={register.isError} onRetry={() => void register.refetch()}>
              {register.data && (() => {
                const rows = register.data.filter((r) => (!filter.branch || r.department === filter.branch) && (!filter.year || r.year === Number(filter.year))
                  && (!filter.course || upName(r.course) === upName(filter.course)));
                const n = (tab: string) => rows.filter((r) => r.tab === tab).length;
                return (
                  <div className="grid grid-cols-2 gap-2.5">
                    {[{ l: "Detained, to be placed", v: n("TO_PLACE"), warn: true }, { l: "Repeating", v: n("REPEATING") }, { l: "Discontinued", v: n("DISCONTINUED") }, { l: "Reinstated", v: n("REINSTATED") }].map((x) => (
                      <div key={x.l} className={cn("rounded-xl border px-3 py-2.5", x.warn && x.v > 0 ? "border-amber-300 bg-amber-50" : "bg-muted/30")}>
                        <p className="text-xl font-bold tabular-nums">{x.v}</p>
                        <p className="text-xs text-muted-foreground">{x.l}</p>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </Panel>
          )}
          {(
            <Panel title="Student Strength" sub="Enrolled, by year of study" href={shown("/principal/students") ? "/principal/students?tab=strength" : undefined} linkLabel="Students"
              loading={strength.isLoading} error={strength.isError} onRetry={() => void strength.refetch()}>
              {students && (
                <div className="space-y-2">
                  {students.years.map((y) => (
                    <Bar key={y.year} label={`${roman(y.year)} Year`} value={y.count} max={Math.max(...students.years.map((x) => x.count), 1)} text={y.count.toLocaleString("en-IN")} />
                  ))}
                </div>
              )}
            </Panel>
          )}
          {shown("/principal/attendance-report") && (
            <Panel title="Faculty Attendance This Month" sub="Present share of the days marked · lowest first" href="/principal/attendance-report" linkLabel="Attendance"
              loading={month.isLoading} error={month.isError} onRetry={() => void month.refetch()}>
              {month.data && (month.data.departments.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No attendance marked this month yet.</p> : (
                <div className="space-y-2">
                  {month.data.departments.slice(0, 10).map((d) => (
                    <Bar key={d.department} label={codeOf(d.department)} title={`${d.department}: ${d.present} of ${d.marked} days present`} value={d.pct ?? 0} text={fmtPct(d.pct)} />
                  ))}
                </div>
              ))}
            </Panel>
          )}
        </div>
      </section>

      {/* Needs your attention (at the end of the page): periods not posted, faculty not checked in, then what is
          waiting for your approval. The Pending Actions number card jumps here. */}
      <section id="waiting" className="scroll-mt-20 space-y-2.5 rounded-2xl">
        <SectionTitle title="Needs Your Attention" sub={viewOnly ? "Today's problems" : "Today's problems and what is waiting for your approval"} />
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
          {attention.map((w) => (
            <Link key={w.key} href={w.href} className="flex items-center gap-3 rounded-2xl border bg-card p-3.5 shadow-sm transition hover:border-primary">
              <span className={cn("grid h-10 min-w-10 place-items-center rounded-xl px-2 text-base font-bold tabular-nums",
                w.hot && (w.count ?? 0) > 0 ? "bg-red-50 text-red-600" : "bg-primary/10 text-primary")}>
                {w.count === undefined ? <span className="h-4 w-4 animate-pulse rounded bg-current/20" /> : w.count}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{w.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{w.sub}</span>
              </span>
              <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
            </Link>
          ))}
        </div>
      </section>

      {/* My day - only for a Principal / VP who teaches today (the HOD dashboard's last row). */}
      {personal && dd.isToday && (myDay.data ?? []).length > 0 && (
        <section className="space-y-3">
          <SectionTitle title="My Academic Overview" sub="Personal Class Schedule, Attendance and Leave Details" />
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-[1.3fr_1fr_1fr]">
            <Panel title="My Teaching Schedule" sub="Today's classes" href="/panel/mark-attendance" linkLabel="Mark Attendance">
              <div className="space-y-1.5">
                {(() => {
                  const list = myDay.data!;
                  const posted = (p: MyPeriod) => p.sessionStatus === "SUBMITTED";
                  const running = (p: MyPeriod) => p.startTime <= nowHM && nowHM < p.endTime;
                  const ended = (p: MyPeriod) => p.endTime <= nowHM;
                  const now = list.find((p) => running(p));
                  const next = now ? undefined : list.find((p) => p.startTime > nowHM);
                  return list.map((p) => (
                    <Link key={`${p.periodNumber}-${p.sectionName}`} href="/panel/mark-attendance"
                      className={cn("flex items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs", p === now || p === next ? "bg-primary/10 font-semibold text-primary" : "bg-muted/50")}>
                      <span className="truncate">P{p.periodNumber} · {p.sectionName} · {p.subjectName}</span>
                      <span className={cn("shrink-0", !posted(p) && ended(p) && "font-medium text-red-600")}>
                        {posted(p) ? "✓ Posted" : p === now ? `Now · till ${hhmm12(p.endTime)}` : p === next ? `Next · ${hhmm12(p.startTime)}` : ended(p) ? "Not posted" : hhmm12(p.startTime)}
                      </span>
                    </Link>
                  ));
                })()}
              </div>
            </Panel>
            <Panel title="My Attendance Status" sub="Today and history" href="/principal/attendance" linkLabel="My Attendance">
              <div className="space-y-1.5">
                <Link href="/principal/attendance" className="flex justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs">
                  <span>Today&apos;s Attendance</span>
                  <span className="font-medium">
                {faculty?.me?.checkIn
                  ? `Checked in ${hhmm12(faculty.me.checkIn)}`
                  : faculty?.me?.status === "ON_LEAVE"
                    ? `On leave${faculty.me.leaveTypeLabel ? ` (${faculty.me.leaveTypeLabel})` : ""}`
                    : faculty?.me?.status === "HOLIDAY" || faculty?.me?.status === "WEEKEND" || facultyOff
                      ? `Holiday${facultyHolidayText ? ` (${facultyHolidayText})` : ""}`
                      : "Attendance Not Yet Marked"}
              </span>
                </Link>
                <Link href="/principal/attendance" className="flex justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs"><span>My Attendance History</span><span>View Details →</span></Link>
              </div>
            </Panel>
            <Panel title="Quick Access" sub="Leave and faculty">
              <div className="space-y-1.5">
                <Link href="/principal/leave" className="flex justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs"><span>Leave Management</span><span>Apply for Leave / View Balance →</span></Link>
                <Link href="/principal/faculty" className="flex justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs"><span><UsersRound className="mr-1 inline h-3.5 w-3.5" />Faculty Directory</span><span>View Faculty Directory →</span></Link>
              </div>
            </Panel>
          </div>
        </section>
      )}
    </div>
  );
}



