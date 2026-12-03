"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowRight, CalendarDays, ClipboardCheck, FileCheck, GraduationCap, HandCoins, IndianRupee, Receipt, Upload, UsersRound, Wallet,
} from "lucide-react";
import { useAuthStore } from "@/store/authStore";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { isPathHidden } from "@/components/layout/navConfig";
import { istDateKey } from "@/lib/attendance/istTime";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { summarize } from "@/lib/students/strength/query";
import type { StrengthPayload } from "@/lib/students/strength/types";
import type { FeeDashboard } from "@/lib/fees/dashboard";
import { rupee, type FeeOptions } from "@/components/fees/feeApi";
import { Bar, CRIT, fmtPct, getJson, GOOD, hhmm12, Kpi, Panel, SectionTitle, shortDay, Tag, WARN } from "@/components/dashboard/DashboardParts";
import { formatDate } from "@/lib/utils";
import type { Candidate, CandidateApplication } from "@/types";

// College Office home: what the Office looks after, at a glance - students, fees (the year's position and money in
// today), its own staff today, the college's classes today, and candidates sent to Accounts - with the everyday
// actions one tap away. Every card loads / fails on its own; a card whose page Nav Visibility hides is left out.
// Figures come from the APIs the linked pages use (fees: /api/college/fees/dashboard, own college; students:
// student-strength; today: principal/dashboard?part=today, which the Office reads college-wide).

interface TodayData {
  classes: { due: number; posted: number; overdue: unknown[] };
  students: { pct: number | null; absentAllDay: number };
  onLeave: unknown[];
}
type StaffRow = { uid?: string; name?: string; role: string; status: string; checkIn: string | null; permittedCheckInTime: string | null; lateAfter?: string | null };

const lakh = (n: number) => (n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(2)} L` : rupee(n));

export function OfficeDashboardHome() {
  const user = useAuthStore((s) => s.user);
  const { nameFor } = useFacultyDisplayNames();
  const { collegeInfo } = useCollegeInfo();
  const { hiddenModules, hiddenItems } = useNavVisibility();
  const shown = (href: string) => !user?.role || !isPathHidden(href, user.role, hiddenModules, hiddenItems);
  const today = istDateKey();
  const [todayLabel] = useState(() => new Date().toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" }));
  const hour = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";

  const showFees = shown("/college-office/fees");
  const options = useQuery({ queryKey: ["odash", "feeopts"], enabled: showFees, staleTime: 30 * 60_000, queryFn: () => getJson<FeeOptions>("/api/college/fees/options") });
  const fees = useQuery({
    queryKey: ["odash", "fees", options.data?.academicYear], enabled: showFees && !!options.data?.academicYear, staleTime: 2 * 60_000,
    queryFn: () => getJson<FeeDashboard>(`/api/college/fees/dashboard?academicYear=${encodeURIComponent(options.data!.academicYear)}`),
  });
  const strength = useQuery({ queryKey: ["odash", "strength"], staleTime: 10 * 60_000, queryFn: () => getJson<StrengthPayload>("/api/college/student-strength") });
  const day = useQuery({ queryKey: ["odash", "today", today], staleTime: 60_000, refetchInterval: 5 * 60_000, queryFn: () => getJson<TodayData>("/api/college/principal/dashboard?part=today") });
  // The Office's own staff today (its unit's roster - no scope).
  const staff = useQuery({
    queryKey: ["odash", "staff", today], staleTime: 2 * 60_000, enabled: shown("/college-office/staff-attendance"),
    queryFn: () => getJson<{ roster: StaffRow[] }>(`/api/college/attendance/report?date=${today}`).then((d) => d.roster ?? []),
  });
  const sent = useQuery({
    queryKey: ["odash", "sent"], staleTime: 5 * 60_000, enabled: shown("/college-office/candidates"),
    queryFn: async () => {
      const [apps, cands] = await Promise.all([
        getJson<{ applications?: CandidateApplication[] }>("/api/college/candidate-applications?stage=DECISION"),
        getJson<{ candidates?: Candidate[] }>("/api/college/candidates"),
      ]);
      const person = new Map((cands.candidates ?? []).map((c) => [c.id, c]));
      return (apps.applications ?? []).map((a) => ({ id: a.id, name: person.get(a.candidateId)?.name ?? "Unknown", position: a.position, department: a.department }));
    },
  });

  const enrolled = useMemo(() => (strength.data?.cells ? summarize(strength.data.cells, strength.data.meta, "ENROLLED") : null), [strength.data]);
  const staffToday = useMemo(() => {
    const rows = staff.data;
    if (!rows) return null;
    const off = new Set(["HOLIDAY", "WEEKEND"]);
    const expected = rows.filter((r) => !off.has(r.status));
    const present = expected.filter((r) => r.status === "PRESENT" || r.status === "HALF_DAY" || r.status === "ON_DUTY");
    const late = present.filter((r) => r.status === "PRESENT" && isLateCheckIn(r.checkIn, r.permittedCheckInTime, r.lateAfter));
    const onLeave = expected.filter((r) => r.status === "ON_LEAVE");
    const notIn = expected.filter((r) => !["PRESENT", "HALF_DAY", "ON_DUTY", "ON_LEAVE", "ABSENT"].includes(r.status));
    const absent = expected.filter((r) => r.status === "ABSENT");
    return { total: rows.length, expected: expected.length, present: present.length, late, onLeave, notIn, absent };
  }, [staff.data]);

  const f = fees.data;
  const collectedPct = f && f.totals.payable > 0 ? (f.totals.collected / f.totals.payable) * 100 : null;
  const last7 = f ? f.collections.daily.slice(-7) : [];
  const max7 = Math.max(1, ...last7.map((d) => d.amount));

  const actions = [
    { href: "/college-office/fees", label: "Collect Fees", icon: IndianRupee },
    { href: "/college-office/students", label: "Students", icon: GraduationCap },
    { href: "/college-office/students/import", label: "Import Students", icon: Upload, page: "/college-office/students" },
    { href: "/college-office/staff-attendance", label: "Staff Attendance", icon: ClipboardCheck },
    { href: "/certificates", label: "Certificates", icon: FileCheck },
    { href: "/college-office/fees/concessions", label: "Fee Concessions", icon: HandCoins },
  ].filter((a) => shown(a.page ?? a.href));

  return (
    <div className="space-y-5">
      {/* Banner */}
      <section className="rounded-2xl bg-gradient-to-br from-[#1e2a78] to-[#3b4cca] p-5 text-white shadow-sm sm:p-6">
        <p className="text-sm text-white/75">{todayLabel}</p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">{greeting}, {user ? nameFor("dashboardName", { uid: user.uid }, user.name) : "Office"}</h1>
        <p className="mt-1 text-sm text-white/80">{collegeInfo?.name ?? "Your college"} · College Office</p>
        {actions.length > 0 && (
          <div className="mt-4 flex flex-wrap gap-2">
            {actions.map((a) => (
              <Link key={a.href} href={a.href} className="inline-flex items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3 py-1.5 text-xs font-medium transition hover:bg-white/20">
                <a.icon className="h-3.5 w-3.5" />{a.label}
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Number cards */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-3 xl:grid-cols-6">
        <Kpi icon={GraduationCap} label="Students" href={shown("/college-office/students") ? "/college-office/students" : undefined} loading={strength.isLoading} error={strength.isError}
          value={enrolled ? enrolled.total.toLocaleString("en-IN") : "-"} sub={enrolled ? enrolled.byProgram.slice(0, 2).map((p) => `${p.label} ${p.count.toLocaleString("en-IN")}`).join(" · ") : undefined} />
        <Kpi icon={UsersRound} label="Student Attendance Today" href="/principal/attendance-reports" loading={day.isLoading} error={day.isError}
          value={fmtPct(day.data?.students.pct)} sub={day.data ? `${day.data.students.absentAllDay.toLocaleString("en-IN")} absent all day` : undefined} />
        {showFees && <Kpi icon={IndianRupee} label="Fees Collected Today" href="/college-office/fees" loading={fees.isLoading || options.isLoading} error={fees.isError || options.isError}
          value={f ? lakh(f.collections.today.amount) : "-"} sub={f ? `${f.collections.today.count} receipt${f.collections.today.count === 1 ? "" : "s"} · this month ${lakh(f.collections.month.amount)}` : undefined} />}
        {showFees && <Kpi icon={Wallet} label={`Fee Balance ${options.data?.academicYear ?? ""}`} href="/college-office/fees" tone={f && f.totals.overdue > 0 ? "crit" : undefined}
          loading={fees.isLoading || options.isLoading} error={fees.isError || options.isError}
          value={f ? lakh(f.totals.balance) : "-"}
          meter={collectedPct != null ? [{ value: collectedPct, color: GOOD }] : undefined}
          sub={f ? <>{fmtPct(collectedPct, 0)} collected{f.totals.overdue > 0 && <> · <Tag tone="crit">{lakh(f.totals.overdue)} overdue</Tag></>}</> : undefined} />}
        {shown("/college-office/staff-attendance") && <Kpi icon={ClipboardCheck} label="Office Staff Today" href="/college-office/staff-attendance" loading={staff.isLoading} error={staff.isError}
          value={staffToday ? staffToday.present : "-"} unit={staffToday ? ` / ${staffToday.expected}` : undefined}
          sub={staffToday ? `${staffToday.late.length} late · ${staffToday.onLeave.length} on leave · ${staffToday.notIn.length} not checked in` : undefined} />}
        <Kpi icon={CalendarDays} label="Classes Today" href="/principal/day-report" loading={day.isLoading} error={day.isError}
          value={day.data ? day.data.classes.posted : "-"} unit={day.data ? ` / ${day.data.classes.due}` : undefined}
          sub={day.data ? (day.data.classes.overdue.length ? <Tag tone="warn">{day.data.classes.overdue.length} not posted</Tag> : "Every class so far posted") : undefined} />
      </section>

      {/* Fees */}
      {showFees && (
        <>
          <SectionTitle title={`Fees ${options.data?.academicYear ?? ""}`} sub="This college · same figures as Fees > Dashboard" />
          <div className="grid gap-4 lg:grid-cols-3">
            <Panel title="Fee Position" sub={f ? `${f.totals.students.toLocaleString("en-IN")} students` : undefined} href="/college-office/fees" linkLabel="Fees" loading={fees.isLoading} error={fees.isError} onRetry={() => void fees.refetch()}>
              {f && (
                <div className="space-y-2.5">
                  <Bar label="Collected" value={collectedPct ?? 0} text={fmtPct(collectedPct, 0)} />
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                    <dt className="text-muted-foreground">Payable</dt><dd className="text-right tabular-nums">{rupee(f.totals.payable)}</dd>
                    <dt className="text-muted-foreground">Collected</dt><dd className="text-right font-semibold tabular-nums" style={{ color: GOOD }}>{rupee(f.totals.collected)}</dd>
                    <dt className="text-muted-foreground">Balance</dt><dd className="text-right font-semibold tabular-nums">{rupee(f.totals.balance)}</dd>
                    <dt className="text-muted-foreground">Overdue</dt><dd className="text-right font-semibold tabular-nums" style={{ color: f.totals.overdue > 0 ? CRIT : undefined }}>{rupee(f.totals.overdue)} <span className="text-xs font-normal text-muted-foreground">({f.totals.overdueStudents})</span></dd>
                    <dt className="text-muted-foreground">Cleared</dt><dd className="text-right tabular-nums">{f.totals.cleared.toLocaleString("en-IN")} students</dd>
                    <dt className="text-muted-foreground">Not started paying</dt><dd className="text-right tabular-nums">{f.totals.notStarted.toLocaleString("en-IN")} students</dd>
                    <dt className="text-muted-foreground">Concession requests</dt><dd className="text-right tabular-nums">{f.pendingConcessions > 0 ? <Tag tone="warn">{f.pendingConcessions} waiting</Tag> : "None waiting"}</dd>
                  </dl>
                </div>
              )}
            </Panel>
            <Panel title="Money In - Last 7 Days" sub={f ? `This year ${lakh(f.collections.year.amount)} · ${f.collections.year.count.toLocaleString("en-IN")} receipts` : undefined} loading={fees.isLoading} error={fees.isError} onRetry={() => void fees.refetch()}>
              {f && (last7.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No fees received in the last 7 days.</p> : (
                <div className="space-y-2">
                  {last7.map((d) => (
                    <div key={d.date} className="grid grid-cols-[4.5rem_1fr_5.5rem] items-center gap-2 text-xs">
                      <span className="text-muted-foreground">{d.date === today ? "Today" : shortDay(d.date)}</span>
                      <span className="h-2 overflow-hidden rounded-full bg-muted"><i className="block h-full rounded-full bg-primary" style={{ width: `${(d.amount / max7) * 100}%` }} /></span>
                      <span className="text-right font-medium tabular-nums">{lakh(d.amount)}</span>
                    </div>
                  ))}
                </div>
              ))}
            </Panel>
            <Panel title="How It Was Paid" sub={f ? `Counter ${lakh(f.collections.bySource.COUNTER)} · Online ${lakh(f.collections.bySource.ONLINE)}` : undefined} loading={fees.isLoading} error={fees.isError} onRetry={() => void fees.refetch()}>
              {f && (f.collections.byMode.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No payments yet this year.</p> : (
                <div className="space-y-2">
                  {f.collections.byMode.slice().sort((a, b) => b.amount - a.amount).map((m) => (
                    <Bar key={m.mode} wide label={m.mode.replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase())} value={f.collections.year.amount ? (m.amount / f.collections.year.amount) * 100 : 0} text={lakh(m.amount)} title={`${m.count} payments`} />
                  ))}
                  {f.online.failed + f.online.pending > 0 && <p className="pt-1 text-xs text-muted-foreground">Online: {f.online.success} paid · {f.online.failed} failed · {f.online.pending} pending</p>}
                </div>
              ))}
            </Panel>
          </div>
        </>
      )}

      {/* Today */}
      <SectionTitle title="Today" sub={todayLabel} />
      <div className="grid gap-4 lg:grid-cols-2">
        {shown("/college-office/staff-attendance") && (
          <Panel title="Office Staff Not In Yet" sub={staffToday ? `${staffToday.present} of ${staffToday.expected} present` : undefined} href="/college-office/staff-attendance" linkLabel="Staff Attendance" loading={staff.isLoading} error={staff.isError} onRetry={() => void staff.refetch()}>
            {staffToday && ([...staffToday.notIn, ...staffToday.absent, ...staffToday.late, ...staffToday.onLeave].length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{staffToday.total ? "Everyone is in on time." : "No office staff on the roster."}</p>
            ) : (
              <ul className="divide-y text-sm">
                {[
                  ...staffToday.notIn.map((r) => ({ r, tag: <Tag tone="crit">Not Checked In</Tag> })),
                  ...staffToday.absent.map((r) => ({ r, tag: <Tag tone="crit">Absent</Tag> })),
                  ...staffToday.late.map((r) => ({ r, tag: <Tag tone="warn">Late {r.checkIn ? hhmm12(r.checkIn) : ""}</Tag> })),
                  ...staffToday.onLeave.map((r) => ({ r, tag: <Tag tone="info">On Leave</Tag> })),
                ].slice(0, 8).map(({ r, tag }, i) => (
                  <li key={`${r.uid ?? r.name}-${i}`} className="flex items-center justify-between gap-2 py-2"><span className="truncate">{r.name}</span>{tag}</li>
                ))}
              </ul>
            ))}
          </Panel>
        )}
        <Panel title="Classes Across the College" sub="Attendance posted by the faculty today" href="/principal/day-report" linkLabel="Day Report" loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
          {day.data && (
            <div className="space-y-2.5">
              <Bar wide label="Classes posted" value={day.data.classes.due ? (day.data.classes.posted / day.data.classes.due) * 100 : 0} text={`${day.data.classes.posted} of ${day.data.classes.due}`} low={day.data.classes.overdue.length > 0} />
              <Bar wide label="Students present" value={day.data.students.pct ?? 0} text={fmtPct(day.data.students.pct)} low={(day.data.students.pct ?? 100) < 75} />
              <p className="text-xs text-muted-foreground">
                {day.data.classes.overdue.length > 0 ? <><span style={{ color: WARN }}>●</span> {day.data.classes.overdue.length} classes ended without attendance · </> : null}
                {day.data.onLeave.length} faculty on leave today
              </p>
            </div>
          )}
        </Panel>
      </div>

      {/* Hiring */}
      {shown("/college-office/candidates") && (
        <Panel title="Sent to Accounts" sub="Candidates approved by the Principal" href="/college-office/candidates" linkLabel="Candidates" loading={sent.isLoading} error={sent.isError} onRetry={() => void sent.refetch()}>
          {sent.data && (sent.data.length === 0 ? <p className="py-6 text-center text-sm text-muted-foreground">No candidates have been sent to Accounts yet.</p> : (
            <ul className="divide-y text-sm">
              {sent.data.slice(0, 5).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 py-2.5">
                  <span className="min-w-0"><span className="block truncate font-medium">{c.name}</span><span className="block truncate text-xs text-muted-foreground">{c.position} · {c.department}</span></span>
                  <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </li>
              ))}
            </ul>
          ))}
        </Panel>
      )}

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Receipt className="h-3.5 w-3.5" />Figures as on {formatDate(new Date())}{showFees && options.data ? ` · fees for ${options.data.academicYear}` : ""}.
      </p>
    </div>
  );
}
