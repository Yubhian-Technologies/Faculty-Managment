"use client";

import { NotCheckedInClassesCard } from "@/components/attendance/NotCheckedInClassesCard";
import { AlertsAdoptionCard } from "@/components/notifications/AlertsAdoptionCard";
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle, ArrowRight, CalendarCheck2, CalendarDays, ClipboardCheck, FileCheck, GraduationCap, Inbox,
  ShieldCheck, UserCheck, UsersRound, BookOpenCheck, Repeat2,
} from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { useDashboardDate } from "@/hooks/useDashboardDate";
import { BannerDatePicker, PastDayNote } from "@/components/dashboard/DashboardDateBar";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { useMidPapers } from "@/hooks/useMidPapers";
import { isPathHidden } from "@/components/layout/navConfig";
import { istDateKey } from "@/lib/attendance/istTime";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { summarizeFacultyToday, type RosterRow } from "@/lib/dashboard/principalSummary";
import { summarize, totalFor } from "@/lib/students/strength/query";
import { deadlineProgress, type DeadlineProgress, type ProgressGroup } from "@/lib/midBank/progress";
import { LEAVE_TYPE_LABELS } from "@/types/leave";
import { ActiveLeaveCard } from "@/components/leave/ActiveLeaveCard";
import { PermissionStatusCard } from "@/components/leave/MyPermissionRequests";
import type { StrengthPayload } from "@/lib/students/strength/types";
import { semesterLabel, type ClassCell } from "@/lib/dashboard/hodDashboard";
import type { MidTimetable } from "@/types/midTimetable";
import { cn } from "@/lib/utils";
import {
  acronym, Bar, Card, CRIT, fmtPct, getJson, GOOD, hhmm12, initials, Kpi, Legend, Panel, SectionTitle, SHORT, shortDay, Tag, TrendChart, WARN,
} from "@/components/dashboard/DashboardParts";
import { ClassGrid } from "@/components/dashboard/ClassGrid";
import { NeedsAttentionCard, type AttentionItem } from "@/components/dashboard/NeedsAttentionCard";
import {
  ClassesTodayDetail, FacultyTodayDetail, KpiDetailDialog, ShortageDetail, StudentsTodayDetail,
  type AbsenteeRow, type BelowRow, type KpiDetailKey,
} from "@/components/dashboard/KpiDetails";

// HOD home: key numbers -> what is waiting for the HOD -> today (classes, students, faculty, leave) -> this semester
// (trend, shortage, Mid papers, exams, results) -> the HOD's own day. Everything is the HOD's own department tree.
// Each card loads on its own and fails on its own (Retry); a card whose page the HOD can't open is left out.
// Numbers come from GET /api/college/hod/dashboard (today / semester) and the same APIs the linked pages use.

// ── Types of what the server sends ──────────────────────────────────────────

interface TodayData {
  date: string;
  now: string;
  /** Why no classes are held today (holiday, Sunday, break ...), or null on a class day. */
  noClassReason?: string | null;
  /** Today's faculty holiday name ("Sunday" on a Sunday off), or null when faculty work today. */
  facultyHoliday?: string | null;
  current:{ start: string; end: string; next?: boolean } | null;
  classes: {
    periods: number[];
    sections: { id: string; label: string; department: string }[];
    cells: Record<string, ClassCell>;
    due: number; posted: number; running: number; total: number;
    overdue: { section: string; period: number; subject: string; faculty: string; end: string }[];
  };
  students: {
    pct: number | null;
    absentAllDay: number;
    sections: { sectionId: string; label: string; department: string; pct: number | null; absentAllDay: number; students: number }[];
    absentees?: AbsenteeRow[];
  };
  onLeave: { name: string; leaveType: string; halfDay: string | null; covers: { period: number; section: string; substitute: string }[]; uncovered: number;
    uncoveredPeriods?: { period: number; section: string; subject: string; start: string; end: string }[] }[];
  departments: string[];
}
interface SemesterData {
  since: string | null;
  semester?: { number: number; from: string; to: string } | null;
  trend: { date: string; pct: number }[];
  shortage: {
    students: number; below: number; critical: number;
    criticalList: { name: string; rollNumber: string; section: string; pct: number }[];
    belowList?: BelowRow[];
    bySubject: { label: string; name: string; below: number }[];
  };
  results: { year: number; label: string; semester: number; examHeld: string; students: number; passed: number; pct: number | null }[];
  computedAt: string;
}
type Roster = (RosterRow & { uid?: string; name?: string; designation?: string })[];
/** India time now as "HH:MM" (every college is IST). */
const istHHMM = () => new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hour12: false });

interface MyPeriod { periodNumber: number; startTime: string; endTime: string; sectionName: string; subjectName: string; phase: string; sessionStatus: string | null }

// ── Page ────────────────────────────────────────────────────────────────────

// The date box at the top reads the URL (`?date=`), so the page renders under a Suspense boundary.
export function HodDashboardHome() {
  return <Suspense fallback={null}><HodDashboardBody /></Suspense>;
}

function HodDashboardBody() {
  const midPapers = useMidPapers();
  const midWord = midPapers ? "Question Papers" : "Question Banks";
  const user = useAuthStore((s) => s.user);
  const { nameFor } = useFacultyDisplayNames();
  const { hiddenModules, hiddenItems, loading: navLoading } = useNavVisibility();
  const shown = (href: string) => !user?.role || !isPathHidden(href, user.role, hiddenModules, hiddenItems);
  const today = istDateKey();
  // The day shown (the date box): day figures follow it; approvals, waiting items and actions stay on today.
  const dd = useDashboardDate();
  const todayLabel = dd.longLabel;
  const hour = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const liveDay = useQuery({ queryKey: ["hdash", "today", today], queryFn: () => getJson<TodayData>("/api/college/hod/dashboard?part=today"), staleTime: 3 * 60_000, refetchInterval: 10 * 60_000 });
  const pastDay = useQuery({ queryKey: ["hdash", "day", dd.date], enabled: !dd.isToday, staleTime: 10 * 60_000, queryFn: () => getJson<TodayData>(`/api/college/hod/dashboard?part=today&date=${dd.date}`) });
  const day = dd.isToday ? liveDay : pastDay;
  const sem = useQuery({ queryKey: ["hdash", "semester"], queryFn: () => getJson<SemesterData>("/api/college/hod/dashboard?part=semester"), staleTime: 10 * 60_000 });
  const strength = useQuery({ queryKey: ["hdash", "strength"], queryFn: () => getJson<StrengthPayload>("/api/college/student-strength"), staleTime: 10 * 60_000, enabled: shown("/hod/students") });
  const liveRoster = useQuery({ queryKey: ["hdash", "roster", today], queryFn: () => getJson<{ roster: Roster }>(`/api/college/attendance/report?date=${today}`).then((d) => d.roster ?? []), staleTime: 2 * 60_000 });
  const pastRoster = useQuery({ queryKey: ["hdash", "roster", dd.date], enabled: !dd.isToday, staleTime: 10 * 60_000, queryFn: () => getJson<{ roster: Roster }>(`/api/college/attendance/report?date=${dd.date}`).then((d) => d.roster ?? []) });
  const roster = dd.isToday ? liveRoster : pastRoster;
  const leaveQ = useQuery({ queryKey: ["hdash", "leave"], queryFn: () => getJson<{ requests?: unknown[] }>("/api/leave/applications?scope=approvals").then((d) => d.requests?.length ?? 0), staleTime: 60_000, enabled: !navLoading && shown("/hod/leave-approvals") });
  // Subject allocation requests addressed to this HOD's department(s) and still pending (Assignment Requests).
  const assignQ = useQuery({ queryKey: ["hdash", "assign"], queryFn: () => getJson<{ requests?: { status?: string; incomingForMe?: boolean }[] }>("/api/college/faculty-assignment-requests").then((d) => (d.requests ?? []).filter((r) => r.incomingForMe === true && r.status === "PENDING").length), staleTime: 60_000, enabled: !navLoading && shown("/hod/teaching-assignments") });
  const permQ = useQuery({ queryKey: ["hdash", "perms"], queryFn: () => getJson<{ requests?: unknown[] }>("/api/college/student-permissions?view=inbox&limit=100&workAs=HOD").then((d) => d.requests?.length ?? 0), staleTime: 60_000, enabled: !navLoading && shown("/hod/student-permissions") });
  const certQ = useQuery({ queryKey: ["hdash", "certs"], queryFn: () => getJson<{ requests?: unknown[] }>("/api/college/certificate-requests?view=inbox").then((d) => d.requests?.length ?? 0), staleTime: 60_000, enabled: shown("/hod/certificate-requests") });
  const meetQ = useQuery({ queryKey: ["hdash", "meetings"], queryFn: () => getJson<{ requests: number; proposals: number; toReview: number; minutesDue: number; myActions: number; myActionsLate: number }>("/api/college/meetings?scope=attention"), staleTime: 5 * 60_000, enabled: shown("/hod/meetings") });
  const regQ = useQuery({ queryKey: ["hdash", "regularize"], queryFn: () => getJson<{ rows?: unknown[] }>("/api/college/attendance/regularizations?view=inbox").then((d) => d.rows?.length ?? 0), staleTime: 60_000, enabled: shown("/hod/faculty-attendance") });
  const coverQ = useQuery({ queryKey: ["hdash", "cover"], queryFn: () => getJson<{ items?: unknown[] }>("/api/leave/adjustment-requests").then((d) => d.items?.length ?? 0), staleTime: 60_000 });
  const banks = useQuery({
    queryKey: ["hdash", "banks"],
    enabled: shown("/hod/question-banks"),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const d = await getJson<{ deadlines?: { id: string; locked: boolean; deadline: string; midNumber?: number; courseName?: string; year?: number }[] }>("/api/college/mid-bank-deadlines");
      const open = (d.deadlines ?? []).filter((x) => !x.locked);
      const progress = await Promise.all(open.map(async (x) => {
        try {
          const p = await getJson<{ groups: ProgressGroup[] }>(`/api/college/mid-bank-deadlines/${encodeURIComponent(x.id)}/progress`);
          return { deadline: x, progress: deadlineProgress(p.groups), groups: p.groups };
        } catch { return null; }
      }));
      return progress.filter((p): p is { deadline: (typeof open)[number]; progress: DeadlineProgress; groups: ProgressGroup[] } => !!p);
    },
  });
  const exams = useQuery({
    queryKey: ["hdash", "exams", today],
    staleTime: 10 * 60_000,
    queryFn: () => getJson<{ timetables?: MidTimetable[] }>("/api/college/mid-timetables/published").then((d) => {
      const seen = new Set<string>();
      const rows: { date: string; subject: string; code: string; year: number; branch: string; time: string; mid: number }[] = [];
      for (const t of d.timetables ?? []) for (const s of t.slots) {
        if (s.date < today) continue;
        const k = `${s.date}|${s.subjectId}`;
        if (seen.has(k)) continue;
        seen.add(k);
        const sess = t.sessions.find((x) => x.id === s.sessionId);
        rows.push({ date: s.date, subject: s.subjectName, code: s.subjectCode, year: t.year, branch: t.branch, time: sess ? `${hhmm12(sess.from)} – ${hhmm12(sess.to)}` : "", mid: t.midNumber });
      }
      return rows.sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time)).slice(0, 4);
    }),
  });
  const myDay = useQuery({ queryKey: ["hdash", "mine", today], queryFn: () => getJson<{ periods?: MyPeriod[] }>("/api/college/student-attendance/today-periods").then((d) => d.periods ?? []), staleTime: 2 * 60_000 });
  // India time now ("HH:MM"), ticking every minute - My Teaching Schedule's Now / Next follows the clock, not the load.
  const [nowHM, setNowHM] = useState(istHHMM);
  useEffect(() => { const t = setInterval(() => setNowHM(istHHMM()), 30_000); return () => clearInterval(t); }, []);

  // Which number card's full list is open.
  const [detail, setDetail] = useState<KpiDetailKey | null>(null);
  const closeDetail = () => setDetail(null);

  // ── Derived ──
  const faculty = useMemo(() => {
    if (!roster.data) return null;
    const rows = roster.data.filter((r) => r.role !== "COLLEGE_STAFF");
    const sum = summarizeFacultyToday(rows);
    const staff = roster.data.length - rows.length;
    const notIn = rows.filter((r) => !["PRESENT", "HALF_DAY", "ON_DUTY", "ON_LEAVE", "ABSENT", "HOLIDAY", "WEEKEND"].includes(r.status));
    const late = rows.filter((r) => r.status === "PRESENT" && isLateCheckIn(r.checkIn, r.permittedCheckInTime, r.lateAfter));
    const me = user ? roster.data.find((r) => r.uid === user.uid) : undefined;
    return { ...sum, staff, notIn, late, me };
  }, [roster.data, user]);

  const students = useMemo(() => {
    const p = strength.data;
    if (!p?.cells) return null;
    const sum = summarize(p.cells, p.meta, "ENROLLED");
    const years = Array.from({ length: p.meta.maxYear || 0 }, (_, i) => i + 1)
      .map((y) => ({ year: y, count: totalFor(p.cells, { status: "ENROLLED", year: y }) }))
      .filter((y) => y.count > 0);
    // One year of study (a 1st-year HOD): its sections instead of a one-item year list.
    const sections = new Set(p.cells.filter((c) => c.count > 0 && c.section && totalFor([c], { status: "ENROLLED" }) > 0).map((c) => `${c.branch}|${c.year}|${c.section}`)).size;
    return { total: sum.total, years, sections };
  }, [strength.data]);

  const banksWaiting = (banks.data ?? []).reduce((n, b) => n + b.progress.banksSubmitted, 0);
  // Waiting for You is always today's, whatever day is shown.
  const uncovered = (liveDay.data?.onLeave ?? []).reduce((n, l) => n + l.uncovered, 0);
  const waiting = [
    { key: "leave", show: shown("/hod/leave-approvals"), label: "Pending Leave Approvals", sub: "Awaiting Your Approval", href: "/hod/leave-approvals", count: leaveQ.data, hot: true, icon: CalendarCheck2 },
    { key: "banks", show: shown("/hod/question-banks"), label: `${midWord} to Approve`, sub: banks.data?.[0] ? `Mid-${banks.data[0].deadline.midNumber ?? ""} · deadline ${shortDay(banks.data[0].deadline.deadline)}` : "Submitted by your faculty", href: "/hod/question-banks", count: banks.data ? banksWaiting : undefined, hot: true, icon: BookOpenCheck },
    { key: "uncovered", show: shown("/hod/leave-approvals"), label: "Periods Without Cover", sub: "Faculty on leave today", href: "/hod/leave-approvals", count: liveDay.data ? uncovered : undefined, hot: true, icon: AlertTriangle },
    { key: "perms", show: shown("/hod/student-permissions"), label: "Student Permissions", sub: "Waiting for your approval", href: "/hod/student-permissions", count: permQ.data, hot: false, icon: ShieldCheck },
    { key: "regularize", show: shown("/hod/faculty-attendance"), label: "Missed Check-In / Check-Out", sub: "Faculty reasons and leaves to decide", href: "/hod/faculty-attendance?tab=regularize", count: regQ.data, hot: true, icon: UserCheck },
    { key: "cover", show: true, label: "Class Substitution Requests", sub: "Requiring Your Action", href: "/leave/adjustments", count: coverQ.data, hot: false, icon: Repeat2 },
    { key: "certs", show: shown("/hod/certificate-requests"), label: "Certificates", sub: "Waiting for your approval", href: "/hod/certificate-requests", count: certQ.data, hot: false, icon: FileCheck },
  ].filter((w) => w.show);
  // The full-width "Needs Your Attention" card: leave requests and subject allocation requests waiting on this HOD.
  const leaveWaiting = leaveQ.data ?? 0;
  const allocWaiting = assignQ.data ?? 0;
  const attentionItems: AttentionItem[] = [];
  if (shown("/hod/leave-approvals") && leaveWaiting > 0) attentionItems.push({ key: "leave", tone: "red", href: "/hod/leave-approvals", action: "Review",
    title: "Leave Approvals", count: leaveWaiting, sub: `Request${leaveWaiting === 1 ? "" : "s"} waiting for your approval` });
  if (shown("/hod/teaching-assignments") && allocWaiting > 0) attentionItems.push({ key: "alloc", tone: "blue", href: "/hod/assignment-requests", action: "Review",
    title: "Faculty Allocation Requests", count: allocWaiting, sub: "Requests waiting on you" });
  const permsWaiting = permQ.data ?? 0;
  if (shown("/hod/student-permissions") && permsWaiting > 0) attentionItems.push({ key: "perms", tone: "amber", href: "/hod/student-permissions", action: "Review",
    title: "Student Permissions", count: permsWaiting, sub: `Request${permsWaiting === 1 ? "" : "s"} waiting for your approval` });
  const certsWaiting = certQ.data ?? 0;
  if (shown("/hod/certificate-requests") && certsWaiting > 0) attentionItems.push({ key: "certs", tone: "blue", href: "/hod/certificate-requests", action: "Review",
    title: "Certificate Approvals", count: certsWaiting, sub: `Request${certsWaiting === 1 ? "" : "s"} waiting for your approval` });
  const proposals = meetQ.data?.proposals ?? 0;
  if (shown("/hod/meetings") && proposals > 0) attentionItems.push({ key: "meeting-times", tone: "amber", href: "/hod/meetings", action: "Answer",
    title: "Meeting Times to Answer", count: proposals, sub: `The Principal / Vice Principal proposed another time` });
  const meetingReview = meetQ.data?.toReview ?? 0;
  if (shown("/hod/meetings") && meetingReview > 0) attentionItems.push({ key: "meeting-actions", tone: "blue", href: "/hod/meetings", action: "Review",
    title: "Meeting Action Items", count: meetingReview, sub: `Submitted, waiting for your review` });
  const attentionLoading = navLoading || (shown("/hod/meetings") && meetQ.isLoading) || (shown("/hod/certificate-requests") && certQ.isLoading) ||(shown("/hod/leave-approvals") && leaveQ.isLoading) || (shown("/hod/teaching-assignments") && assignQ.isLoading) || (shown("/hod/student-permissions") && permQ.isLoading);
  const waitingTotal = waiting.reduce((n, w) => n + (w.count ?? 0), 0);
  const waitingLoading = waiting.some((w) => w.count === undefined);
  // Leave Approvals has its own card under the key numbers, so it is not repeated as a small tile in Pending Actions
  // (its count still adds to the Pending Actions total above).
  // Student Permissions is in that card too, so it is not a tile here either (both still add to the total).
  const waitingTiles = waiting.filter((w) => w.key !== "leave" && w.key !== "perms" && w.key !== "certs");
  const activeWaiting = waitingTiles.filter((w) => (w.count ?? 0) > 0);

  const cls = day.data?.classes;
  const dueOverdue = cls ? cls.overdue.length : 0;
  const firstBank = banks.data?.[0];
  const myName = user ? nameFor("dashboardName", { uid: user.uid }, user.name) : "HOD";
  const semLine = semesterLabel(sem.data?.semester);
  const facultyHoliday = day.data?.facultyHoliday ?? null;
  const classHoliday = day.data?.noClassReason ?? facultyHoliday ?? null;
  const facultyOff = !!facultyHoliday || (!!faculty && faculty.total > 0 && faculty.off === faculty.total);
  const facultyPresentCount = faculty ? faculty.present + faculty.halfDay + faculty.onDuty : 0;
  const facultyHolidayText = facultyHoliday || (facultyOff ? (roster.data?.find((r) => r.remarks)?.remarks ?? "Holiday") : null);

  // The HOD's own attendance (My Academic Overview) is always today's.
  const meToday = user ? liveRoster.data?.find((r) => r.uid === user.uid) : undefined;
  const offToday = liveDay.data?.facultyHoliday ?? null;

  return (
    <div className="mx-auto max-w-[1320px] space-y-5 pb-10">
      {/* Banner */}
      <section className="relative overflow-hidden rounded-[20px] bg-gradient-to-r from-[#1c5cab] to-[#2a78d6] px-5 pb-10 pt-6 text-white sm:px-7">
        <div className="pointer-events-none absolute -right-16 -top-16 h-64 w-64 rounded-full bg-white/[0.07]" />
        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center rounded-full border border-white/25 bg-white/15 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-widest text-white/90">HOD</span>
            <h1 className="mt-2.5 text-[26px] font-semibold leading-tight tracking-tight">{greeting}, {myName}</h1>
            <p className="mt-1.5 text-sm text-white/85">{todayLabel}</p>
          </div>
          <div className="w-full rounded-xl border border-white/20 bg-white/10 px-4 py-3.5 shadow-sm backdrop-blur-sm sm:w-auto sm:min-w-[320px]">
            {/* The day shown: today by default; a past day's figures (approvals and actions stay on today). */}
            <BannerDatePicker day={dd} />
            <div className="mt-3 border-t border-white/15 pt-3">
            <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/75">
              {dd.isToday && day.data?.current && !day.data.current.next && <span className="relative flex h-2 w-2"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-300 opacity-75" /><span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-300" /></span>}
              {!dd.isToday ? "Classes That Day" : day.data?.current?.next ? "Next class" : "Current Status"}
            </p>
            {!dd.isToday ? (
              day.isLoading ? <div className="mt-1 h-5 w-32 animate-pulse rounded bg-white/20" /> : (
                <>
                  <p className="mt-1 text-sm font-semibold">{classHoliday ? `Holiday – ${classHoliday}` : cls ? `${cls.posted} of ${cls.due} periods posted · ${dueOverdue} not posted` : "Not available"}</p>
                  <PastDayNote day={dd} />
                </>
              )
            ) : day.isLoading ? <div className="mt-1 h-5 w-32 animate-pulse rounded bg-white/20" /> : day.data?.current ? (
              <>
                <p className="mt-1 text-lg font-semibold tabular-nums">{hhmm12(day.data.current.start)} – {hhmm12(day.data.current.end)}</p>
                <p className="text-xs text-white/85">{cls?.running ?? 0} classes running · {dueOverdue} not posted yet</p>
              </>
            ) : classHoliday ? (
              <>
                <p className="mt-0.5 text-lg font-semibold">Holiday</p>
                <p className="text-xs text-white/85">{classHoliday}</p>
              </>
            ) : <p className="mt-0.5 text-sm font-medium">No Classes Scheduled for Today</p>}
            </div>
          </div>
        </div>
      </section>

      {/* Key numbers */}
      <section aria-label="Key numbers" className="relative z-10 -mt-12 grid grid-cols-2 gap-3 px-0 sm:px-2 md:grid-cols-3 xl:grid-cols-6">
        <Kpi icon={GraduationCap} label="Total Enrolled Students" href="/hod/students" loading={strength.isLoading} error={strength.isError || !shown("/hod/students")}
          value={students ? students.total.toLocaleString("en-IN") : "-"}
          sub={students ? (students.years.length > 1 ? students.years.map((y) => `${["I", "II", "III", "IV", "V"][y.year - 1] ?? y.year} ${y.count}`).join(" · ") : `${students.sections} section${students.sections === 1 ? "" : "s"}`) : undefined} />
        <Kpi icon={ClipboardCheck} label={dd.pick("Today's Student Attendance", "Student Attendance")} onOpen={() => setDetail("students")} loading={day.isLoading} error={day.isError}
          value={day.data?.students.pct == null ? <span className="text-base font-semibold text-muted-foreground">{classHoliday ? "Holiday" : "Not yet recorded"}</span> : day.data.students.pct.toFixed(1)} unit={day.data?.students.pct == null ? undefined : "%"}
          meter={day.data?.students.pct != null ? [{ value: day.data.students.pct, color: day.data.students.pct < SHORT ? CRIT : "var(--primary)" }] : undefined}
          sub={day.data?.students.pct != null ? `${day.data.students.absentAllDay} absent all day` : classHoliday ? classHoliday : undefined} />
        <Kpi icon={CalendarDays} label={dd.pick("Today's Class Status", "Class Status")} onOpen={() => setDetail("classes")} loading={day.isLoading} error={day.isError}
          value={classHoliday && (cls?.total ?? 0) === 0 ? <span className="text-base font-semibold text-muted-foreground">Holiday</span> : cls ? cls.posted : "-"} unit={cls && !(classHoliday && (cls?.total ?? 0) === 0) ? ` / ${cls.due} posted` : undefined}
          meter={cls && cls.due ? [{ value: (cls.posted / cls.due) * 100, color: GOOD }, { value: (dueOverdue / cls.due) * 100, color: CRIT }] : undefined}
          // No overdue count here (the red part of the bar and the "Not posted yet" list below show it).
          // "Fully recorded" only once every period that has started is posted; before any is due, say so.
          sub={classHoliday && (cls?.total ?? 0) === 0 ? classHoliday : cls ? (cls.due > 0 && cls.posted >= cls.due ? <Tag tone="good">Attendance Fully Recorded</Tag>
            : cls.due === 0 ? <Tag tone="info">None due yet</Tag>
            : dueOverdue ? undefined
            : <Tag tone="info">{cls.due - cls.posted} in progress</Tag>) : undefined} />
        <Kpi icon={UserCheck} label="Faculty Attendance Status" onOpen={() => setDetail("faculty")} loading={roster.isLoading} error={roster.isError}
          value={facultyOff && facultyPresentCount === 0 ? <span className="text-base font-semibold text-muted-foreground">Holiday</span> : faculty ? facultyPresentCount : "-"}
          unit={faculty && !(facultyOff && facultyPresentCount === 0) ? ` / ${faculty.total}` : undefined}
          meter={faculty && faculty.total && !facultyOff ? [
            { value: ((faculty.present - faculty.late.length + faculty.halfDay + faculty.onDuty) / faculty.total) * 100, color: GOOD },
            { value: (faculty.late.length / faculty.total) * 100, color: WARN },
            { value: (faculty.onLeave / faculty.total) * 100, color: "var(--primary)" },
            { value: ((faculty.notIn.length + faculty.absent) / faculty.total) * 100, color: CRIT },
          ] : undefined}
          sub={facultyOff && facultyPresentCount === 0 ? `${dd.pick("Today is", "It was a")} Holiday – ${facultyHolidayText}` : faculty ? (
            <ul className="space-y-1">
              {[
                { label: "On-time Reporting", n: faculty.present - faculty.late.length + faculty.halfDay + faculty.onDuty, c: GOOD },
                { label: "Delayed Reporting", n: faculty.late.length, c: WARN },
                { label: "Leave", n: faculty.onLeave, c: "var(--primary)" },
                { label: "Not Marked", n: faculty.notIn.length + faculty.absent, c: CRIT },
              ].map((r) => (
                <li key={r.label} className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5"><i className="inline-block h-2 w-2 rounded-full" style={{ background: r.c }} />{r.label}</span>
                  <b className="font-semibold tabular-nums text-foreground">{r.n}</b>
                </li>
              ))}
            </ul>
          ) : undefined} />
        <Kpi icon={AlertTriangle} tone="crit" label="Student Attendance" onOpen={() => setDetail("shortage")} loading={sem.isLoading} error={sem.isError}
          value={sem.data ? (
            <span className="mt-1 block space-y-1">
              {[{ label: `Below ${SHORT}%`, n: sem.data.shortage.below }, { label: "Below 65%", n: sem.data.shortage.critical }].map((r) => (
                <span key={r.label} className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-muted-foreground">{r.label}</span>
                  <span className="text-lg font-semibold">
                    {r.n}
                    {sem.data!.shortage.students > 0 && <span className="ml-1 text-xs font-medium text-muted-foreground">({((r.n / sem.data!.shortage.students) * 100).toFixed(1)}%)</span>}
                  </span>
                </span>
              ))}
            </span>
          ) : "-"} />
        <Kpi icon={Inbox} label="Pending Actions" href="#waiting" loading={waitingLoading && waitingTotal === 0} error={false}
          value={waitingTotal} sub={waitingTotal > 0 ? undefined : "All caught up"} />
      </section>

      {/* Needs your attention: full width; only what is waiting (Work Adjustments is on the "My Work" dashboard) */}
      {!attentionLoading && <NeedsAttentionCard items={attentionItems} />}
      {/* A past day shown: today's teachers not checked in stay up here, with the other actions. */}
      {!dd.isToday && shown("/hod/faculty-attendance") && <NotCheckedInClassesCard />}

      {/* The number cards' full lists */}
      <KpiDetailDialog open={detail === "students"} onClose={closeDetail} title={dd.pick("Today's Student Attendance", `Student Attendance – ${dd.label}`)}
        sub={day.data ? `${fmtPct(day.data.students.pct)}${dd.pick(" so far", "")} · ${day.data.students.absentAllDay} absent all day` : undefined}
        pageHref="/hod/attendance-reports" pageLabel="Attendance Reports">
        {day.data && <StudentsTodayDetail sections={day.data.students.sections} absentees={day.data.students.absentees ?? []} />}
      </KpiDetailDialog>
      <KpiDetailDialog open={detail === "classes"} onClose={closeDetail} title={dd.pick("Today's Class Status", `Class Status – ${dd.label}`)}
        sub={cls ? `${cls.posted} of ${cls.due} posted · ${dueOverdue} not posted${dd.isToday ? ` · ${cls.running} running now` : ""}` : undefined}
        pageHref="/hod/attendance-reports" pageLabel="Attendance Reports">
        {cls && <ClassesTodayDetail sections={cls.sections} cells={cls.cells} />}
      </KpiDetailDialog>
      <KpiDetailDialog open={detail === "faculty"} onClose={closeDetail} title={dd.pick("Faculty Attendance Today", `Faculty Attendance – ${dd.label}`)}
        sub={facultyOff && facultyPresentCount === 0 ? `${dd.pick("Today is", "It was a")} Holiday – ${facultyHolidayText}` : faculty ? `${faculty.present + faculty.halfDay + faculty.onDuty} of ${faculty.total} reported · ${faculty.late.length} delayed · ${faculty.onLeave} on leave` : undefined}
        pageHref="/hod/faculty-attendance" pageLabel="Faculty Attendance">
        {roster.data && <FacultyTodayDetail roster={roster.data} reportingLabels />}
      </KpiDetailDialog>
      <KpiDetailDialog open={detail === "shortage"} onClose={closeDetail} title={`Students Below ${SHORT}%`}
        sub={sem.data ? `This semester so far · ${sem.data.shortage.below} of ${sem.data.shortage.students} students` : undefined}
        pageHref="/hod/attendance-reports" pageLabel="Attendance Reports">
        {sem.data && <ShortageDetail list={sem.data.shortage.belowList ?? []} critical={sem.data.shortage.critical} />}
      </KpiDetailDialog>

      {/* Waiting */}
      {/* Nothing waiting: the Pending Actions card already says "0 · Nothing urgent" - no second, empty section. */}
      {!(activeWaiting.length === 0 && !waitingLoading) && (
      <section id="waiting" className="scroll-mt-20 space-y-2.5 rounded-xl">
        <SectionTitle title="Pending Actions" />
        {activeWaiting.length === 0 && !waitingLoading ? (
          <Card className="flex items-center gap-3 p-4 text-sm text-muted-foreground"><ShieldCheck className="h-5 w-5 text-emerald-600" />Nothing is waiting for you right now.</Card>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {(activeWaiting.length ? activeWaiting : waitingTiles).map((w) => (
              <Link key={w.key} href={w.href} className="flex items-center gap-3 rounded-xl border bg-card p-3.5 shadow-sm transition hover:border-primary">
                <span className={cn("grid h-10 min-w-10 place-items-center rounded-xl px-2 text-base font-semibold tabular-nums",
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
        )}
      </section>
      )}

      {/* The HOD's own requests still waiting or coming up. */}
      {shown("/hod/leave") && <ActiveLeaveCard href="/hod/leave" />}
      <PermissionStatusCard href="/hod/attendance" />
      {/* How many of the department's faculty get alerts on a device (components/notifications/AlertsAdoptionCard.tsx). */}
      {dd.isToday && <AlertsAdoptionCard />}

      {/* Today */}
      <section className="space-y-3">
        <SectionTitle title={dd.pick("Today's Academic Overview", "Academic Overview")} sub={!dd.isToday ? dd.longLabel : day.data ? `Updated: ${hhmm12(day.data.now)}` : undefined} />
        {dd.isToday && shown("/hod/faculty-attendance") && <NotCheckedInClassesCard />}
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[2fr_1fr]">
          <Panel id="classes" title={dd.pick("Today's Class Schedule", "Class Schedule")} sub="Section-wise and Period-wise Schedule" href="/hod/attendance-reports" linkLabel="View Attendance Reports"
            loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
            {cls && <ClassGrid data={cls} hodDetail holidayReason={classHoliday} onMore={() => setDetail("classes")} />}
          </Panel>
          <Panel id="by-section" title="Section-wise Student Attendance" sub={`${dd.pick("Today's Attendance", "Attendance")} – Ascending Order`} loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
            {day.data && (day.data.noClassReason ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{dd.pick("Today is", `${dd.label} was`)} a holiday — {day.data.noClassReason}</p>
            ) : day.data.students.sections.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{dd.pick("Attendance Not Yet Recorded", "No Attendance Recorded")}</p>
            ) : (
              <>
                <div className="space-y-2">
                  {day.data.students.sections.slice(0, 10).map((s) => (
                    <Bar key={s.sectionId} label={s.label} value={s.pct ?? 0} text={fmtPct(s.pct)} sub={s.absentAllDay ? `${s.absentAllDay} absent` : undefined} low={s.pct != null && s.pct < SHORT} refLine={SHORT} />
                  ))}
                </div>
                {day.data.students.sections.length > 10 && <p className="mt-2 text-xs text-muted-foreground">Lowest 10 of {day.data.students.sections.length} sections.</p>}
                <Legend items={[{ color: "var(--muted-foreground)", label: "- - 75% line" }, { color: CRIT, label: "Below 75%" }]} />
              </>
            ))}
          </Panel>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {/* Who has / has not checked in is the Faculty Attendance module's data: a Department Office delegate sees it only with that module. */}
          {shown("/hod/faculty-attendance") && (
          <Panel id="faculty" title="Faculty Attendance Status" sub={faculty ? `Total Faculty: ${faculty.total}${faculty.staff ? ` · ${faculty.staff} supporting staff` : ""}` : undefined}
            href="/hod/faculty-attendance" linkLabel="View Faculty Attendance" loading={roster.isLoading} error={roster.isError} onRetry={() => void roster.refetch()}>
            {faculty && (facultyOff && facultyPresentCount === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{dd.pick("Today is", "It was a")} Holiday – {facultyHolidayText}</p>
            ) : (
              <>
                <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-muted">
                  {[
                    { n: faculty.present - faculty.late.length + faculty.halfDay + faculty.onDuty, c: GOOD },
                    { n: faculty.late.length, c: WARN }, { n: faculty.onLeave, c: "var(--primary)" }, { n: faculty.notIn.length + faculty.absent, c: CRIT },
                  ].filter((s) => s.n > 0).map((s, i) => <i key={i} className="block h-full" style={{ flex: s.n, background: s.c }} />)}
                </div>
                <Legend items={[
                  { color: GOOD, label: `On-time Reporting: ${faculty.present - faculty.late.length + faculty.halfDay + faculty.onDuty}` },
                  { color: WARN, label: `Delayed Reporting: ${faculty.late.length}` },
                  { color: "var(--primary)", label: `Leave: ${faculty.onLeave}` },
                  { color: CRIT, label: `Attendance Not Marked: ${faculty.notIn.length + faculty.absent}` },
                ]} />
                <ul className="mt-3 space-y-2">
                  {[...faculty.notIn.map((r) => ({ r, tag: <Tag tone="crit">{dd.pick("Not Yet Checked In", "Not Checked In")}</Tag>, note: r.designation ?? "" })),
                    ...faculty.late.map((r) => ({ r, tag: <Tag tone="warn">Delayed</Tag>, note: r.checkIn ? `In at ${hhmm12(r.checkIn)}` : "" }))]
                    .slice(0, 6).map(({ r, tag, note }, i) => (
                      <li key={i} className="flex items-center gap-2.5 text-sm">
                        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{initials(r.name ?? "")}</span>
                        <span className="min-w-0 flex-1 truncate">{r.name}{note && <span className="block text-xs text-muted-foreground">{note}</span>}</span>
                        {tag}
                      </li>
                    ))}
                  {faculty.notIn.length + faculty.late.length === 0 && <li className="text-sm text-muted-foreground">Everyone expected today has checked in on time.</li>}
                </ul>
              </>
            ))}
          </Panel>
          )}
          <Panel title={dd.pick("Faculty on Leave Today", "Faculty on Leave")} sub="Leave Details & Class Substitution Arrangements" href="/hod/leave-history" linkLabel="View Leave Register"
            loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
            {day.data && (day.data.onLeave.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{dd.pick("No Faculty Members on Leave Today", "No Faculty Members on Leave")}</p>
            ) : (
              <ul className="space-y-2.5">
                {day.data.onLeave.map((l, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm">
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{initials(l.name)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="font-medium">{l.name}</span>
                      <span className="text-muted-foreground"> · {LEAVE_TYPE_LABELS[l.leaveType as keyof typeof LEAVE_TYPE_LABELS] ?? l.leaveType}{l.halfDay ? ` (${l.halfDay === "FN" ? "Forenoon" : "Afternoon"})` : ""}</span>
                      {l.covers.length > 0 && <span className="block truncate text-xs text-muted-foreground">{l.covers.map((c) => `P${c.period} ${c.section} → ${c.substitute}`).join(" · ")}</span>}
                      {(l.uncoveredPeriods?.length ?? 0) > 0 && (
                        <span className="block text-xs text-red-700">
                          No substitute: {l.uncoveredPeriods!.map((u) => `P${u.period} ${u.section}${u.subject ? ` (${u.subject})` : ""}`).join(" · ")}
                        </span>
                      )}
                    </span>
                    {l.uncovered > 0 ? <Tag tone="crit">{l.uncovered} without substitute</Tag> : <Tag tone="good">Completed</Tag>}
                  </li>
                ))}
              </ul>
            ))}
          </Panel>
        </div>
      </section>

      {/* This semester */}
      <section className="space-y-3">
        <SectionTitle title="Current Semester Overview" sub={semLine ?? undefined} />
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[2fr_1fr]">
          <Panel title="Semester-wise Student Attendance Trends" sub="Department-wise Average Attendance for Last 14 Working Days" href="/hod/attendance-reports" linkLabel="View Detailed Reports"
            loading={sem.isLoading} error={sem.isError} onRetry={() => void sem.refetch()}>
            {sem.data && <TrendChart points={sem.data.trend} />}
          </Panel>
          <Panel id="shortage" title="Subject-wise Attendance Shortage" sub={`Number of Students Below ${SHORT}% Attendance in Each Subject`} loading={sem.isLoading} error={sem.isError} onRetry={() => void sem.refetch()}>
            {sem.data && (sem.data.shortage.bySubject.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No subject has students below {SHORT}%.</p>
            ) : (
              <div className="space-y-2">
                {sem.data.shortage.bySubject.map((s) => {
                  const max = Math.max(...sem.data!.shortage.bySubject.map((x) => x.below));
                  return <Bar key={s.label + s.name} wide label={s.name ? acronym(s.name) : s.label} title={`${s.name}${s.label ? ` (${s.label})` : ""}: ${s.below} students below ${SHORT}%`} value={s.below} max={max} text={`${s.below}`} sub="students" />;
                })}
              </div>
            ))}
            {sem.data && sem.data.shortage.criticalList.length > 0 && (
              <details className="mt-3 rounded-lg border p-2.5 text-xs">
                <summary className="cursor-pointer font-semibold">Below 65% ({sem.data.shortage.critical})</summary>
                <ul className="mt-2 space-y-1">
                  {sem.data.shortage.criticalList.map((c) => (
                    <li key={c.rollNumber + c.section} className="flex justify-between gap-2"><span className="truncate">{c.name} <span className="text-muted-foreground">{c.rollNumber} · {c.section}</span></span><span className="font-semibold text-red-600 tabular-nums">{c.pct.toFixed(1)}%</span></li>
                  ))}
                </ul>
              </details>
            )}
          </Panel>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-[1.3fr_1fr_1fr]">
          {shown("/hod/question-banks") && (
            <Panel title={firstBank ? `Mid-${firstBank.deadline.midNumber ?? ""} ${midWord}` : `Mid ${midWord}`}
              sub={firstBank ? `Deadline ${shortDay(firstBank.deadline.deadline)} · ${firstBank.progress.subjects} ${firstBank.progress.subjects === 1 ? "Subject" : "Subjects"}` : undefined}
              href="/hod/question-banks" linkLabel={`View ${midWord}`} loading={banks.isLoading} error={banks.isError} onRetry={() => void banks.refetch()}>
              {!firstBank ? <p className="py-1 text-sm text-muted-foreground">No Pending {midPapers ? "Question Paper" : "Question Bank"} Submissions</p> : (() => {
                const p = firstBank.progress;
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
                    <div className="mt-4">
                      <div className="mb-1 flex justify-between text-xs"><b className="font-semibold">Sections Ready</b><span className="text-muted-foreground">{p.ready} / {p.sections}</span></div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-muted"><i className="block h-full rounded-full bg-primary" style={{ width: `${p.sections ? (p.ready / p.sections) * 100 : 0}%` }} /></div>
                    </div>
                  </>
                );
              })()}
            </Panel>
          )}
          <Panel title="Upcoming Examinations" sub="Published Mid-Semester Examination Schedule" href="/panel/mid-timetable" linkLabel="View Timetable" loading={exams.isLoading} error={exams.isError} onRetry={() => void exams.refetch()}>
            {exams.data && (exams.data.length === 0 ? <p className="py-1 text-sm text-muted-foreground">No Mid-Semester Examinations Scheduled</p> : (
              <ul className="divide-y">
                {exams.data.map((e, i) => (
                  <li key={i} className="flex items-center gap-3 py-2 text-sm">
                    <span className="w-12 shrink-0 rounded-lg bg-primary/10 py-1 text-center text-primary">
                      <b className="block text-base leading-tight">{e.date.slice(8, 10)}</b>
                      <span className="text-xs font-semibold uppercase">{new Date(`${e.date}T00:00:00`).toLocaleDateString("en-IN", { month: "short" })}</span>
                    </span>
                    <span className="min-w-0"><span className="block truncate font-medium">{e.subject}</span><span className="block text-xs text-muted-foreground">{["I", "II", "III", "IV", "V"][e.year - 1] ?? e.year} Year · {e.branch}{e.time ? ` · ${e.time}` : ""}</span></span>
                  </li>
                ))}
              </ul>
            ))}
          </Panel>
          {shown("/hod/results-analysis") && (
            <Panel title="Recent Examination Results" sub="Regular Examinations · Published Results · Overall Pass Status" href="/hod/results-analysis" linkLabel="View Result Analysis"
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

      {/* My day */}
      <section className="space-y-3">
        <SectionTitle title="My Academic Overview" sub="Personal Class Schedule, Attendance and Leave Details" />
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-[1.3fr_1fr_1fr]">
          <Panel title="My Teaching Schedule" sub="Today's classes" href="/panel/mark-attendance" linkLabel="Mark Attendance" loading={myDay.isLoading}>
          <div className="space-y-1.5">
            {(myDay.data ?? []).length === 0 ? (
              <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">No Classes Assigned Today</p>
            ) : (() => {
              const list = myDay.data!;
              const posted = (p: MyPeriod) => p.sessionStatus === "SUBMITTED";
              const running = (p: MyPeriod) => p.startTime <= nowHM && nowHM < p.endTime;
              const ended = (p: MyPeriod) => p.endTime <= nowHM;
              // Highlighted: the class running now, else the next one to start.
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
          <Panel title="My Attendance Status" sub="Today and history" href="/hod/attendance" linkLabel="My Attendance" loading={liveRoster.isLoading}>
          <div className="space-y-1.5">
            <Link href="/hod/attendance" className="flex justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs">
              <span>Today&apos;s Attendance</span>
              <span className="font-medium">
                {meToday?.checkIn
                  ? `Checked in ${hhmm12(meToday.checkIn)}`
                  : meToday?.status === "ON_LEAVE"
                    ? `On leave${meToday.leaveTypeLabel ? ` (${meToday.leaveTypeLabel})` : ""}`
                    : meToday?.status === "HOLIDAY" || meToday?.status === "WEEKEND" || offToday
                      ? `Holiday${offToday || meToday?.remarks ? ` (${offToday || meToday?.remarks})` : ""}`
                      : "Attendance Not Yet Marked"}
              </span>
            </Link>
            <Link href="/hod/attendance" className="flex justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs"><span>My Attendance History</span><span>View Details →</span></Link>
          </div>
          </Panel>
          <Panel title="Quick Access" sub="Leave, recruitment and faculty">
          <div className="space-y-1.5">
            <Link href="/hod/leave" className="flex justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs"><span>Leave Management</span><span>Apply for Leave / View Balance →</span></Link>
            <Link href="/hod/pipeline" className="flex justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs"><span>Faculty Recruitment</span><span>Recruitment Status →</span></Link>
            <Link href="/hod/faculty" className="flex justify-between rounded-lg bg-muted/50 px-3 py-2 text-xs"><span><UsersRound className="mr-1 inline h-3.5 w-3.5" />Faculty Directory</span><span>View Faculty Directory →</span></Link>
          </div>
          </Panel>
        </div>
      </section>
    </div>
  );
}





