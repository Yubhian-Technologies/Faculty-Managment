"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle, ArrowRight, Award, BookOpen, CalendarCheck,
  CheckCircle2, Clock, FileCheck, FileText, GraduationCap, Inbox,
  MapPin, ShieldCheck, UserCheck, UserCircle, Users, Wallet,
} from "lucide-react";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/authStore";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { isPathHidden } from "@/components/layout/navConfig";
import { useTodayHoliday } from "@/components/timetable/TodayHolidayBanner";
import { semesterLabel } from "@/lib/dashboard/hodDashboard";
import {
  computeStudentScheduleState,
  STUDENT_CRITICAL_THRESHOLD,
  STUDENT_SHORTAGE_THRESHOLD,
  summarizeStudentAttendance,
} from "@/lib/dashboard/studentDashboard";
import type { DashboardSkipFlag, StudentDashboardPayload } from "@/lib/dashboard/studentDashboardServer";
import { cn, dmy } from "@/lib/utils";
import {
  Bar, CRIT, fmtPct, getJson, GOOD, hhmm12, Kpi, Legend, Panel,
  SectionTitle, Tag, TrendChart,
} from "@/components/dashboard/DashboardParts";
import { StudentWeeklyGrid } from "@/components/student/StudentWeeklyGrid";

const STALE_15M = 15 * 60_000;
const GC_30M = 30 * 60_000;

function istGreetingAndTime(): { greeting: string; hhmm: string; todayIso: string } {
  const ist = new Date(Date.now() + 330 * 60_000);
  const h = ist.getUTCHours();
  const greeting = h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
  const hhmm = `${String(h).padStart(2, "0")}:${String(ist.getUTCMinutes()).padStart(2, "0")}`;
  return { greeting, hhmm, todayIso: ist.toISOString().slice(0, 10) };
}

function longDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

function formatInr(n: number): string {
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

const SKIP_CHECKS: [DashboardSkipFlag, string][] = [
  ["results", "/student/results"],
  ["fees", "/student/fees"],
  ["library", "/student/library"],
  ["permissions", "/student/permissions"],
  ["midTimetable", "/student/mid-timetable"],
];

export function StudentDashboardHome() {
  const user = useAuthStore((s) => s.user);
  const uid = user?.uid ?? "";
  const { hiddenModules, hiddenItems } = useNavVisibility();
  const isHidden = (href: string) => !!user?.role && isPathHidden(href, user.role, hiddenModules, hiddenItems);
  const shown = (href: string) => !isHidden(href);
  const holiday = useTodayHoliday()?.holiday === true;
  const [shortageOpen, setShortageOpen] = useState(false);
  const [scheduleTab, setScheduleTab] = useState<"week" | "today">("week");

  const { greeting, hhmm: clientNowHM, todayIso } = istGreetingAndTime();

  const skipParam = [
    "midMarks",
    ...SKIP_CHECKS
      .filter(([, path]) => !!user?.role && isPathHidden(path, user.role, hiddenModules, hiddenItems))
      .map(([flag]) => flag),
  ]
    .sort()
    .join(",");

  const dash = useQuery({
    queryKey: ["student-dash", uid, skipParam],
    queryFn: () =>
      getJson<StudentDashboardPayload>(
        skipParam ? `/api/college/student/me/dashboard?skip=${encodeURIComponent(skipParam)}` : "/api/college/student/me/dashboard"
      ),
    enabled: !!uid,
    staleTime: STALE_15M,
    gcTime: GC_30M,
    refetchOnWindowFocus: false,
  });

  const d = dash.data;
  const student = d?.student ?? null;
  const nowHM = d?.now ?? clientNowHM;
  const currentDate = d?.date ?? todayIso;
  const periods = useMemo(() => (holiday ? [] : d?.periods ?? []), [holiday, d?.periods]);

  const schedule = useMemo(() => computeStudentScheduleState(periods, nowHM), [periods, nowHM]);

  const attSummary = useMemo(
    () =>
      summarizeStudentAttendance(
        d?.attendance.subjects ?? [],
        d?.attendance.total ?? { held: 0, attended: 0, percent: null }
      ),
    [d?.attendance]
  );

  const resSummary = d?.results?.summary ?? null;
  const upcomingExams = d?.upcomingExams ?? [];
  const totalFeeBalance = d?.fees?.totalBalance ?? 0;
  const hasFeeAccounts = d?.fees?.hasAccounts ?? false;
  const activeLoansCount = d?.library?.activeCount ?? 0;
  const overdueLoansCount = d?.library?.overdueCount ?? 0;
  const overdueFine = d?.library?.overdueFine ?? 0;
  const pendingPerms = d?.permissions?.pendingCount ?? 0;
  const isCr = d?.isClassRepresentative === true;

  const semPill = semesterLabel(d?.attendance.currentSemester);
  const classLine = d?.className ?? "";

  // Actionable waiting items (only shown when something needs attention, mirroring HOD's Pending Actions strip).
  const attentionItems = [
    ...(overdueLoansCount > 0 && shown("/student/library")
      ? [{
          key: "library-overdue",
          count: overdueLoansCount,
          label: "Overdue Library Books",
          sub: `${overdueFine > 0 ? `Fine ₹${overdueFine} · ` : ""}Return at library counter`,
          href: "/student/library",
          hot: true,
        }]
      : []),
    ...(totalFeeBalance > 0 && shown("/student/fees")
      ? [{
          key: "fee-due",
          count: formatInr(totalFeeBalance),
          label: "Pending Fee Balance",
          sub: "View instalments or pay online",
          href: "/student/fees",
          hot: true,
        }]
      : []),
    ...(pendingPerms > 0 && shown("/student/permissions")
      ? [{
          key: "permissions",
          count: pendingPerms,
          label: "Pending Permissions",
          sub: "Awaiting faculty / HOD approval",
          href: "/student/permissions",
          hot: false,
        }]
      : []),
  ];

  const alertCount = overdueLoansCount + (totalFeeBalance > 0 ? 1 : 0) + pendingPerms;
  const fullName = student?.name ?? user?.name ?? "Student";
  const rollNumber = student?.rollNumber;

  const quickLinks = [
    { label: "Permissions", sub: "Apply or track requests", href: "/student/permissions", icon: ShieldCheck },
    { label: "Library Catalog", sub: "Books, loans & reservations", href: "/student/library", icon: BookOpen },
    { label: "Documents", sub: "Notes, syllabus & resources", href: "/student/documents", icon: FileText },
    { label: "Certificates", sub: "Bonafide & certificates", href: "/student/certificates", icon: FileCheck },
    { label: "My Profile", sub: "Personal & academic details", href: "/student/profile", icon: UserCircle },
    ...(isCr ? [{ label: "Class Representative", sub: "Class overview & permissions", href: "/student/class-representative", icon: Users }] : []),
  ].filter((m) => shown(m.href));

  if (!dash.isLoading && d && d.student === null) {
    return (
      <div className="space-y-5">
        <div className="rounded-2xl bg-gradient-to-br from-[#1c5cab] to-[#2a78d6] p-6 text-white shadow-sm">
          <h1 className="text-2xl font-bold tracking-tight">Good {greeting}, {user?.name ?? "Student"}</h1>
          <p className="mt-1 text-sm text-white/80">{longDate(currentDate)}</p>
        </div>
        <Card className="p-6">
          <div className="flex items-start gap-3">
            <GraduationCap className="mt-0.5 h-5 w-5 text-primary" />
            <div>
              <p className="font-semibold">Student Record Not Linked</p>
              <p className="mt-1 text-sm text-muted-foreground">{d.message}</p>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-7 pb-6">
      {/* Blue gradient Hero + floating -mt-12 KPI strip matching HOD Dashboard */}
      <div>
        <div className="relative overflow-hidden rounded-2xl bg-gradient-to-br from-[#1c5cab] to-[#2a78d6] px-5 pb-16 pt-5 text-white shadow-sm sm:px-7 sm:pb-16 sm:pt-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <h1 className="text-2xl font-bold tracking-tight sm:text-[26px]">
                Good {greeting}, {fullName}
              </h1>
              <p className="mt-1 text-sm text-white/85">
                {longDate(currentDate)}
                {rollNumber ? ` · ${rollNumber}` : ""}
                {classLine ? ` · ${classLine}` : ""}
              </p>
              <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
                <span className="rounded-full bg-white/15 px-3 py-1">Student</span>
                {semPill && <span className="rounded-full bg-white/15 px-3 py-1">{semPill}</span>}
                {isCr && <span className="rounded-full bg-emerald-400/20 px-3 py-1 text-emerald-100">Class Representative</span>}
              </div>
            </div>

            <div className="w-full rounded-xl bg-white/10 px-4 py-3 backdrop-blur-sm sm:w-auto sm:min-w-[235px]">
              <p className="text-[11px] font-bold uppercase tracking-wider text-white/75">Current Academic Status</p>
              {holiday ? (
                <>
                  <p className="mt-0.5 text-lg font-bold tabular-nums">Holiday Today</p>
                  <p className="mt-0.5 text-xs text-white/85">No regular classes scheduled</p>
                </>
              ) : schedule.current ? (
                <>
                  <p className="mt-0.5 text-lg font-bold tabular-nums">
                    {schedule.current.startTime && schedule.current.endTime
                      ? `${hhmm12(schedule.current.startTime)} – ${hhmm12(schedule.current.endTime)}`
                      : `Period ${schedule.current.periodNumber}`}
                  </p>
                  <p className="mt-0.5 text-xs text-white/90">
                    Now: {schedule.current.code} (P{schedule.current.periodNumber})
                    {schedule.current.room ? ` · Room ${schedule.current.room}` : ""}
                  </p>
                </>
              ) : schedule.next ? (
                <>
                  <p className="mt-0.5 text-lg font-bold tabular-nums">
                    {schedule.next.startTime ? `Next at ${hhmm12(schedule.next.startTime)}` : `Period ${schedule.next.periodNumber}`}
                  </p>
                  <p className="mt-0.5 text-xs text-white/90">
                    {schedule.next.code} (P{schedule.next.periodNumber})
                    {schedule.next.room ? ` · Room ${schedule.next.room}` : ""}
                  </p>
                </>
              ) : (
                <>
                  <p className="mt-0.5 text-lg font-bold tabular-nums">
                    {schedule.totalCount > 0 ? "Classes Completed" : "No Classes Today"}
                  </p>
                  <p className="mt-0.5 text-xs text-white/85">
                    {schedule.totalCount > 0 ? `${schedule.totalCount} periods scheduled today` : d?.day === null ? "Sunday · Weekly off" : "No periods on timetable"}
                  </p>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Floating KPI Strip (6 cards) */}
        <div className="relative z-10 -mt-12 px-2 sm:px-5">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <Kpi
              icon={UserCheck}
              label="Overall Attendance"
              href="#subjects"
              value={attSummary.overallPct !== null ? attSummary.overallPct.toFixed(1) : "—"}
              unit={attSummary.overallPct !== null ? "%" : undefined}
              meter={
                attSummary.overallPct !== null
                  ? [
                      { value: attSummary.overallPct, color: attSummary.overallPct < STUDENT_SHORTAGE_THRESHOLD ? CRIT : "var(--primary)" },
                      { value: Math.max(0, 100 - attSummary.overallPct), color: "var(--muted)" },
                    ]
                  : undefined
              }
              sub={attSummary.held > 0 ? `${attSummary.attended} / ${attSummary.held} periods` : "No sessions recorded"}
              tone={attSummary.overallPct !== null && attSummary.overallPct < STUDENT_SHORTAGE_THRESHOLD ? "crit" : undefined}
              loading={dash.isLoading}
              error={dash.isError}
            />

            <Kpi
              icon={CalendarCheck}
              label="Today's Classes"
              href="#schedule"
              value={holiday ? "Holiday" : schedule.completedCount + (schedule.current ? 1 : 0)}
              unit={!holiday ? `/ ${schedule.totalCount} done` : undefined}
              meter={
                !holiday && schedule.totalCount > 0
                  ? [
                      // The bar reads each value as a percentage of its width, so give each part's share of the day.
                      { value: (schedule.completedCount / schedule.totalCount) * 100, color: GOOD },
                      { value: ((schedule.current ? 1 : 0) / schedule.totalCount) * 100, color: "var(--primary)" },
                      { value: (schedule.upcomingCount / schedule.totalCount) * 100, color: "var(--muted)" },
                    ]
                  : undefined
              }
              sub={
                holiday
                  ? "Declared holiday"
                  : schedule.current
                    ? `Live: ${schedule.current.code}`
                    : schedule.next
                      ? `Next: ${schedule.next.code}`
                      : schedule.totalCount > 0
                        ? "All classes completed"
                        : "No classes today"
              }
              loading={dash.isLoading}
              error={dash.isError}
            />

            <Kpi
              icon={AlertTriangle}
              label="Subject Shortage"
              onOpen={() => setShortageOpen(true)}
              tone={attSummary.below75Count > 0 ? "crit" : undefined}
              loading={dash.isLoading}
              error={dash.isError}
              value={
                <span className="block space-y-1.5 pt-0.5 text-xs font-normal">
                  <span className="flex items-center justify-between">
                    <span className="text-muted-foreground">Below {STUDENT_SHORTAGE_THRESHOLD}%</span>
                    <span className={cn("text-base font-bold tabular-nums", attSummary.below75Count > 0 ? "text-red-600" : "text-emerald-600")}>
                      {attSummary.below75Count}
                    </span>
                  </span>
                  <span className="flex items-center justify-between">
                    <span className="text-muted-foreground">Below {STUDENT_CRITICAL_THRESHOLD}%</span>
                    <span className={cn("text-base font-bold tabular-nums", attSummary.below65Count > 0 ? "text-red-600" : "text-foreground")}>
                      {attSummary.below65Count}
                    </span>
                  </span>
                </span>
              }
            />

            <Kpi
              icon={Award}
              label="Academic Standing"
              href={shown("/student/results") ? "/student/results" : undefined}
              value={
                resSummary?.cgpa !== null && resSummary?.cgpa !== undefined
                  ? resSummary.cgpaWithheld
                    ? "Withheld"
                    : resSummary.cgpa.toFixed(2)
                  : "—"
              }
              unit={resSummary?.cgpa != null && !resSummary.cgpaWithheld ? "CGPA" : undefined}
              sub={resSummary ? `${resSummary.backlogCount} backlogs` : "No results yet"}
              loading={dash.isLoading}
              error={dash.isError}
            />

            <Kpi
              icon={Wallet}
              label={shown("/student/fees") ? "Fee Status" : "Library Books"}
              href={shown("/student/fees") ? "/student/fees" : "/student/library"}
              value={
                shown("/student/fees")
                  ? totalFeeBalance > 0
                    ? formatInr(totalFeeBalance)
                    : hasFeeAccounts
                      ? "Paid"
                      : "—"
                  : activeLoansCount
              }
              sub={
                shown("/student/fees")
                  ? totalFeeBalance > 0
                    ? "Total balance due"
                    : hasFeeAccounts
                      ? "No dues pending"
                      : "No fee records"
                  : `${overdueLoansCount} overdue`
              }
              loading={dash.isLoading}
              error={dash.isError}
            />

            <Kpi
              icon={Inbox}
              label="Alerts & Pending"
              href={attentionItems.length > 0 ? "#waiting" : "/student/permissions"}
              value={alertCount}
              tone={overdueLoansCount > 0 ? "crit" : undefined}
              sub={
                overdueLoansCount > 0
                  ? `${overdueLoansCount} overdue book(s)`
                  : pendingPerms > 0
                    ? `${pendingPerms} permission pending`
                    : totalFeeBalance > 0
                      ? "Fee due pending"
                      : "Nothing urgent"
              }
              loading={dash.isLoading}
              error={dash.isError}
            />
          </div>
        </div>
      </div>

      {/* Detained Banner if applicable */}
      {student?.detained && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">
            Detained{student.detained.until ? ` until ${dmy(student.detained.until)}` : ""} — Attendance is paused.
          </p>
          <p className="mt-0.5 text-xs text-amber-800">
            {student.detained.inSection
              ? "You stay in your section (timetable visible); attendance resumes on re-admission."
              : "Contact your College Office to update your section upon re-admission."}
          </p>
        </div>
      )}

      {/* Pending / Attention Strip */}
      {attentionItems.length > 0 && (
        <section id="waiting" className="scroll-mt-20 space-y-2.5">
          <SectionTitle title="Pending Actions & Alerts" />
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {attentionItems.map((item) => (
              <Link
                key={item.key}
                href={item.href}
                className="flex items-center gap-3 rounded-2xl border bg-card p-3.5 shadow-sm transition hover:border-primary"
              >
                <span
                  className={cn(
                    "grid h-10 min-w-10 place-items-center rounded-xl px-2 text-sm font-bold tabular-nums",
                    item.hot ? "bg-red-50 text-red-600" : "bg-primary/10 text-primary"
                  )}
                >
                  {item.count}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">{item.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{item.sub}</span>
                </span>
                <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Today's Academic Overview: Schedule + Subject-wise Attendance Bar Graph */}
      <section className="space-y-3">
        <SectionTitle title="Today's Academic Overview" sub={`Updated: ${hhmm12(nowHM)}`} />
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[2fr_1fr] [&>*]:min-w-0">
          <Panel
            id="schedule"
            className="min-w-0"
            title={scheduleTab === "week" ? "Weekly Attendance Report" : "Today's Class Schedule"}
            sub={
              scheduleTab === "week"
                ? d?.weeklyAttendance
                  ? `Day-wise and Period-wise Attendance · ${d.weeklyAttendance.weekLabel}`
                  : "Day-wise and Period-wise Attendance"
                : holiday
                  ? "Holiday declared today"
                  : "Period-wise Schedule & Live Status"
            }
            href={shown("/student/attendance") ? "/student/attendance" : shown("/student/timetable") ? "/student/timetable" : undefined}
            linkLabel={shown("/student/attendance") ? "View Attendance Reports" : "View Full Timetable"}
            loading={dash.isLoading}
            error={dash.isError}
            onRetry={() => void dash.refetch()}
          >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs" role="tablist" aria-label="Schedule view">
                {([
                  ["week", "Weekly Grid (Mon–Sat)"],
                  ["today", "Today's Classes"],
                ] as const).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={scheduleTab === key}
                    onClick={() => setScheduleTab(key)}
                    className={cn(
                      "rounded-md px-2.5 py-1 font-medium transition",
                      scheduleTab === key ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {shown("/student/timetable") && (
                <Link href="/student/timetable" className="text-xs font-medium text-primary hover:underline">
                  Full Timetable →
                </Link>
              )}
            </div>

            {!d?.hasSection ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No section has been assigned yet. Contact your College Office.</p>
            ) : !d?.hasTiming ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Period timings have not been configured for your course year.</p>
            ) : scheduleTab === "week" ? (
              d.weeklyAttendance ? (
                <StudentWeeklyGrid data={d.weeklyAttendance} today={currentDate} />
              ) : (
                <p className="py-6 text-center text-sm text-muted-foreground">Weekly attendance grid is unavailable.</p>
              )
            ) : holiday ? (
              <p className="py-6 text-center text-sm text-muted-foreground">Today is a holiday — no classes scheduled.</p>
            ) : periods.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No classes scheduled today.</p>
            ) : (
              <div className="space-y-2">
                {periods.map((p) => {
                  const st = schedule.stateById[p.id];
                  const isActive = st === "NOW" || st === "NEXT";
                  return (
                    <div
                      key={p.id}
                      className={cn(
                        "flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-sm transition",
                        st === "NOW"
                          ? "border-blue-300 bg-blue-50/70"
                          : st === "NEXT"
                            ? "border-amber-200 bg-amber-50/50"
                            : "bg-muted/30"
                      )}
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={cn(
                            "grid h-9 w-9 shrink-0 place-items-center rounded-lg text-xs font-bold tabular-nums",
                            isActive ? "bg-primary text-primary-foreground" : "bg-background border text-foreground"
                          )}
                        >
                          P{p.periodNumber}
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="truncate font-semibold">{p.subjectName || p.code}</span>
                            {p.code && p.code !== p.subjectName && (
                              <span className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
                                {p.code}
                              </span>
                            )}
                            {p.isSubstitute && <Tag tone="warn">Substitute</Tag>}
                            {p.labBatch && <Tag tone="info">Batch {p.labBatch}</Tag>}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                            {p.startTime && p.endTime && (
                              <span className="inline-flex items-center gap-1 tabular-nums">
                                <Clock className="h-3 w-3" />
                                {hhmm12(p.startTime)} – {hhmm12(p.endTime)}
                              </span>
                            )}
                            {p.faculty && <span className="truncate">{p.faculty}</span>}
                            {p.room && (
                              <span className="inline-flex items-center gap-1">
                                <MapPin className="h-3 w-3" />
                                {p.room}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                      <div className="shrink-0">
                        {st === "NOW" ? (
                          <Tag tone="info">Running Now</Tag>
                        ) : st === "NEXT" ? (
                          <Tag tone="warn">Up Next</Tag>
                        ) : st === "DONE" ? (
                          <Tag tone="good">Completed</Tag>
                        ) : (
                          <span className="text-xs font-medium text-muted-foreground">Scheduled</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>

          <Panel
            id="subjects"
            title="Subject-wise Attendance"
            sub="Current Semester – Ascending Order"
            href={shown("/student/attendance") ? "/student/attendance" : undefined}
            linkLabel="Detailed Report"
            loading={dash.isLoading}
            error={dash.isError}
            onRetry={() => void dash.refetch()}
          >
            {d && (attSummary.sortedAscending.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">No attendance sessions recorded yet this semester.</p>
            ) : (
              <>
                <div className="space-y-2.5">
                  {attSummary.sortedAscending.slice(0, 10).map((s) => (
                    <Bar
                      key={s.subjectId}
                      wide
                      label={s.code}
                      title={`${s.code}: ${s.attended}/${s.held} (${fmtPct(s.percent)})`}
                      value={s.percent ?? 0}
                      text={fmtPct(s.percent)}
                      sub={`${s.attended}/${s.held}`}
                      low={s.percent !== null && s.percent < STUDENT_SHORTAGE_THRESHOLD}
                      refLine={STUDENT_SHORTAGE_THRESHOLD}
                    />
                  ))}
                </div>
                {attSummary.sortedAscending.length > 10 && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Showing lowest 10 of {attSummary.sortedAscending.length} subjects.
                  </p>
                )}
                <Legend items={[{ color: "var(--muted-foreground)", label: "- - 75% line" }, { color: CRIT, label: "Below 75%" }]} />
              </>
            ))}
          </Panel>
        </div>
      </section>

      {/* Current Semester Overview: Daily Trend Graph + Shortage + Mid Marks + Exams + Results */}
      <section className="space-y-3">
        <SectionTitle title="Current Semester Overview" sub={semPill ?? d?.attendance.scopeLabel} />
        <div className="grid grid-cols-1 gap-3.5 lg:grid-cols-[2fr_1fr] [&>*]:min-w-0">
          <Panel
            className="min-w-0"
            title="My Daily Attendance Trends"
            sub="Working Day Attendance Percentage (Last 14 Active Days)"
            href={shown("/student/attendance") ? "/student/attendance" : undefined}
            linkLabel="View Attendance History"
            loading={dash.isLoading}
            error={dash.isError}
            onRetry={() => void dash.refetch()}
          >
            {d && <TrendChart points={d.attendance.trend ?? []} />}
          </Panel>

          <Panel
            id="shortage"
            title="Subjects Below 75%"
            sub={`Subjects needing attention to maintain ${STUDENT_SHORTAGE_THRESHOLD}% eligibility`}
            loading={dash.isLoading}
            error={dash.isError}
            onRetry={() => void dash.refetch()}
          >
            {d && (attSummary.shortageSubjects.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-6 text-center">
                <CheckCircle2 className="mb-2 h-8 w-8 text-emerald-600" />
                <p className="text-sm font-medium">No Attendance Shortage</p>
                <p className="mt-0.5 text-xs text-muted-foreground">All subjects are at or above {STUDENT_SHORTAGE_THRESHOLD}%.</p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {attSummary.shortageSubjects.map((s) => (
                  <Bar
                    key={s.subjectId}
                    wide
                    label={s.code}
                    value={s.percent ?? 0}
                    text={fmtPct(s.percent)}
                    sub={`${s.attended}/${s.held}`}
                    low
                    refLine={STUDENT_SHORTAGE_THRESHOLD}
                  />
                ))}
                {attSummary.below65Count > 0 && (
                  <p className="pt-1 text-xs font-medium text-red-600">
                    {attSummary.below65Count} subject(s) are below {STUDENT_CRITICAL_THRESHOLD}% (critical shortage).
                  </p>
                )}
              </div>
            ))}
          </Panel>
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 [&>*]:min-w-0">
          {shown("/student/mid-timetable") && (
            <Panel
              title="Upcoming Examinations"
              sub="Published Mid-Semester Examination Schedule"
              href="/student/mid-timetable"
              linkLabel="View Timetable"
              loading={dash.isLoading}
              error={dash.isError}
              onRetry={() => void dash.refetch()}
            >
              {d && (upcomingExams.length === 0 ? (
                <p className="py-4 text-center text-sm text-muted-foreground">No upcoming mid-semester examinations scheduled.</p>
              ) : (
                <ul className="divide-y">
                  {upcomingExams.map((e, i) => (
                    <li key={`${e.date}-${e.subjectCode}-${i}`} className="flex items-center gap-3 py-2 text-sm">
                      <span className="w-12 shrink-0 rounded-lg bg-primary/10 py-1 text-center text-primary">
                        <b className="block text-base leading-tight">{e.date.slice(8, 10)}</b>
                        <span className="text-[10px] font-semibold uppercase">
                          {new Date(`${e.date}T00:00:00`).toLocaleDateString("en-IN", { month: "short" })}
                        </span>
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{e.subject}</span>
                        <span className="block text-xs text-muted-foreground">
                          Mid-{e.midNumber}
                          {e.subjectCode ? ` · ${e.subjectCode}` : ""}
                          {e.time ? ` · ${e.time}` : ""}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              ))}
            </Panel>
          )}

          {shown("/student/results") && (
            <Panel
              title="Recent Examination Results"
              sub="Published Semester Results · Overall Pass Status"
              href="/student/results"
              linkLabel="View Results"
              loading={dash.isLoading}
              error={dash.isError}
              onRetry={() => void dash.refetch()}
            >
              {d && (!resSummary ? (
                <p className="py-4 text-center text-sm text-muted-foreground">No semester examination results published yet.</p>
              ) : (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    <span className="rounded-lg bg-primary/10 px-2.5 py-1 text-xs font-semibold text-primary">
                      CGPA: {resSummary.cgpaWithheld ? "Withheld" : resSummary.cgpa !== null ? resSummary.cgpa.toFixed(2) : "—"}
                    </span>
                    <span className="rounded-lg bg-muted px-2.5 py-1 text-xs font-semibold">
                      Credits: {resSummary.creditsEarned}
                    </span>
                    <span className={cn("rounded-lg px-2.5 py-1 text-xs font-semibold", resSummary.backlogCount > 0 ? "bg-red-50 text-red-700" : "bg-emerald-50 text-emerald-700")}>
                      Backlogs: {resSummary.backlogCount}
                    </span>
                  </div>
                  <div className="space-y-2">
                    {resSummary.semesters.map((s) => (
                      <Bar
                        key={s.semester}
                        wide
                        label={`Sem ${s.semester}`}
                        value={s.total > 0 ? Math.round((s.passed / s.total) * 100) : 0}
                        text={s.sgpa !== null && !s.sgpaWithheld ? `SGPA ${s.sgpa.toFixed(2)}` : `${s.passed}/${s.total}`}
                        sub={`${s.passed}/${s.total} passed`}
                        low={s.backlogs > 0}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </Panel>
          )}
        </div>
      </section>

      {/* Quick Access */}
      {quickLinks.length > 0 && (
        <section className="space-y-3">
          <SectionTitle title="Quick Access" sub="Academics, library, certificates and student services" />
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {quickLinks.map((m) => (
              <Link
                key={m.href}
                href={m.href}
                className="group flex items-center gap-3 rounded-2xl border bg-card p-3.5 shadow-sm transition hover:border-primary"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
                  <m.icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{m.label}</span>
                  <span className="block truncate text-xs text-muted-foreground">{m.sub}</span>
                </span>
                <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Shortage KPI Detail Dialog */}
      <Dialog open={shortageOpen} onOpenChange={setShortageOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Subject-wise Attendance Shortage</DialogTitle>
            <DialogDescription>
              Subjects below {STUDENT_SHORTAGE_THRESHOLD}% attendance in the current semester.
            </DialogDescription>
          </DialogHeader>
          {attSummary.shortageSubjects.length === 0 ? (
            <div className="flex items-center gap-2 rounded-xl border bg-emerald-50/70 p-4 text-sm text-emerald-800">
              <CheckCircle2 className="h-5 w-5 shrink-0" />
              <span>All your subjects are at or above {STUDENT_SHORTAGE_THRESHOLD}% attendance.</span>
            </div>
          ) : (
            <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
              {attSummary.shortageSubjects.map((s) => (
                <li key={s.subjectId} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                  <div>
                    <p className="font-semibold">{s.code}</p>
                    <p className="text-xs text-muted-foreground">{s.attended} attended of {s.held} periods</p>
                  </div>
                  <Tag tone={s.percent !== null && s.percent < STUDENT_CRITICAL_THRESHOLD ? "crit" : "warn"}>
                    {fmtPct(s.percent)}
                  </Tag>
                </li>
              ))}
            </ul>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setShortageOpen(false)}>Close</Button>
            {shown("/student/attendance") && (
              <Link href="/student/attendance" onClick={() => setShortageOpen(false)}>
                <Button>Open Attendance Report</Button>
              </Link>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

