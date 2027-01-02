"use client";

import { Suspense, type ReactNode } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import {
  AlarmClock, ArrowRight, CalendarCheck2, CalendarDays, Clock, Inbox, LogIn, LogOut, Repeat2, ShieldCheck, UserCheck, UsersRound,
} from "lucide-react";
import { BannerDatePicker, PastDayNote } from "@/components/dashboard/DashboardDateBar";
import { Card, getJson, hhmm12, initials, Kpi, Panel, SectionTitle, Tag } from "@/components/dashboard/DashboardParts";
import { useDashboardDate } from "@/hooks/useDashboardDate";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { useOfficeUnitWork } from "@/hooks/useOfficeUnitWork";
import { istDateKey } from "@/lib/attendance/istTime";
import type { UnitStaffMonthRow } from "@/lib/officeUnits/attendance";
import type { UnitDashboard, UnitDashLeave, UnitDashRow } from "@/lib/officeUnits/dashboard";
import { dayState, summarizeDay, type DayState } from "@/lib/officeUnits/dashboardSummary";
import { useAuthStore } from "@/store/authStore";
import { cn, dmy } from "@/lib/utils";

// The home page of an office unit's head (Library, Exam Cell ...): today's staff with check-in / check-out, what is
// waiting for them, leave and the month. Anyone who heads no unit gets `fallback` (their usual header).
// Day figures follow the date box; approvals, pending actions and the month stay on today.

const STATE: Record<DayState, { label: string; tone: "good" | "warn" | "crit" | "info" }> = {
  IN: { label: "Checked In", tone: "good" },
  OUT: { label: "Checked Out", tone: "info" },
  NOT_OUT: { label: "Not Checked Out", tone: "warn" },
  LEAVE: { label: "On Leave", tone: "info" },
  ON_DUTY: { label: "On Duty", tone: "info" },
  ABSENT: { label: "Absent", tone: "crit" },
  HOLIDAY: { label: "Holiday", tone: "info" },
  NOT_IN: { label: "Not Checked In", tone: "crit" },
  NOT_DUE: { label: "Not Due Yet", tone: "info" },
};
// Who needs attention first.
const STATE_ORDER: DayState[] = ["NOT_IN", "ABSENT", "NOT_OUT", "IN", "OUT", "NOT_DUE", "ON_DUTY", "LEAVE", "HOLIDAY"];

const PAGE = "/unit-approvals";

interface Waiting { leaves: { id: string; employeeName: string; leaveTypeCode: string | null; fromDate: string | null; toDate: string | null; totalDays: number; reason: string }[]; permissions: { id: string; employeeName: string; date: string; fromTime: string; toTime: string; reason: string }[] }

export function UnitHeadDashboard({ fallback = null }: { fallback?: ReactNode }) {
  const work = useOfficeUnitWork();
  const units = work.data?.heads ?? [];
  if (units.length === 0) return <>{fallback}</>;
  // The date box reads the URL (`?date=`), so the body renders under a Suspense boundary.
  return <Suspense fallback={null}><Body units={units} /></Suspense>;
}

const dayOf = (iso: string | null) => (iso ? dmy(istDateKey(new Date(iso))) : "-");
const range = (from: string, to: string) => (from === to ? dmy(from) : `${dmy(from)} to ${dmy(to)}`);

function Body({ units }: { units: string[] }) {
  const user = useAuthStore((s) => s.user);
  const { nameFor } = useFacultyDisplayNames();
  const dd = useDashboardDate();
  const today = istDateKey();
  const month = today.slice(0, 7);

  const day = useQuery({
    queryKey: ["unit-dash", dd.date],
    queryFn: () => getJson<UnitDashboard>(`/api/college/office-units/dashboard?date=${dd.date}`),
    staleTime: 60_000,
    refetchInterval: dd.isToday ? 5 * 60_000 : false,
  });
  // Today's own read, for the pending actions while a past day is shown.
  const approvals = useQuery({ queryKey: ["office-unit-approvals"], queryFn: () => getJson<Waiting>("/api/college/office-units/approvals"), staleTime: 60_000 });
  const missed = useQuery({ queryKey: ["unit-dash-missed", today], queryFn: () => getJson<{ rows?: unknown[] }>("/api/college/office-units/attendance/regularizations").then((d) => d.rows?.length ?? 0), staleTime: 60_000 });
  const cover = useQuery({ queryKey: ["unit-dash-cover"], queryFn: () => getJson<{ items?: unknown[] }>("/api/leave/adjustment-requests").then((d) => d.items?.length ?? 0), staleTime: 60_000 });
  const monthly = useQuery({ queryKey: ["office-unit-month", month], queryFn: () => getJson<{ rows: UnitStaffMonthRow[] }>(`/api/college/office-units/attendance?month=${month}`), staleTime: 10 * 60_000 });

  const data = day.data;
  const at = { isToday: data?.isToday ?? dd.isToday, now: data?.now ?? "00:00" };
  const sum = data ? summarizeDay(data.rows, at) : null;
  const rows = data ? [...data.rows].sort((a, b) => STATE_ORDER.indexOf(dayState(a, at)) - STATE_ORDER.indexOf(dayState(b, at)) || a.name.localeCompare(b.name)) : [];
  const onLeave = (data?.leaves ?? []).filter((l) => l.part && !l.waitingFor);
  const coming = (data?.leaves ?? []).filter((l) => l.waitingFor || !l.part);
  const holiday = data && data.rows.length > 0 && data.rows.every((r) => dayState(r, at) === "HOLIDAY") ? data.rows[0].holiday ?? "Holiday" : null;

  const leaveWaiting = approvals.data?.leaves ?? [];
  const permWaiting = approvals.data?.permissions ?? [];
  const actions = [
    { key: "leave", label: "Leave Approvals", sub: "Waiting for your approval", href: PAGE, count: approvals.data ? leaveWaiting.length : undefined, icon: CalendarCheck2 },
    { key: "perm", label: "Permission Requests", sub: "Waiting for your approval", href: PAGE, count: approvals.data ? permWaiting.length : undefined, icon: ShieldCheck },
    { key: "missed", label: "Missed Check-In / Check-Out", sub: "Reasons and leaves to decide", href: `${PAGE}?tab=attendance&view=missed`, count: missed.data, icon: UserCheck },
    { key: "cover", label: "Cover Requests", sub: "Colleagues asking you to cover", href: "/leave/adjustments", count: cover.data, icon: Repeat2 },
  ];
  const total = actions.reduce((n, a) => n + (a.count ?? 0), 0);
  const actionsLoading = actions.some((a) => a.count === undefined) && !approvals.isError && !missed.isError && !cover.isError;
  const hour = Number(new Date().toLocaleString("en-IN", { hour: "numeric", hour12: false, timeZone: "Asia/Kolkata" }));
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const kpi = { loading: day.isLoading, error: day.isError };

  return (
    <div className="space-y-5">
      <section className="rounded-xl bg-primary px-5 pb-10 pt-6 text-primary-foreground sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <span className="inline-flex items-center rounded-full border border-white/25 bg-white/15 px-2.5 py-0.5 text-xs font-semibold uppercase tracking-widest">{units.join(" · ")} Head</span>
            <h1 className="mt-2 text-2xl font-semibold tracking-tight">{greeting}, {user ? nameFor("dashboardName", { uid: user.uid }, user.name) : ""}</h1>
            <p className="mt-1 text-sm text-white/85">{dd.longLabel}</p>
          </div>
          <div className="w-full rounded-xl border border-white/20 bg-white/10 px-4 py-3 sm:w-auto sm:min-w-[320px]">
            <BannerDatePicker day={dd} />
            <div className="mt-3 border-t border-white/15 pt-3 text-sm font-semibold">
              {holiday ? `Holiday – ${holiday}` : sum ? `${sum.checkedIn} of ${sum.expected} checked in · ${sum.checkedOut} checked out` : day.isError ? "Not available" : "Loading..."}
              <PastDayNote day={dd} />
            </div>
          </div>
        </div>
      </section>

      <section aria-label="Key numbers" className="relative -mt-12 grid grid-cols-2 gap-3 sm:px-2 md:grid-cols-3 xl:grid-cols-6">
        <Kpi {...kpi} icon={UsersRound} label="Unit Staff" value={sum?.total ?? "-"} sub={sum ? `${sum.expected} expected ${dd.pick("today", "that day")}` : undefined} />
        <Kpi {...kpi} icon={LogIn} label="Checked In" href="#staff" value={sum?.checkedIn ?? "-"} unit={sum ? ` / ${sum.expected}` : undefined}
          sub={sum ? (sum.notIn > 0 ? <Tag tone="crit">{sum.notIn} not checked in</Tag> : sum.notDue > 0 ? <Tag tone="info">{sum.notDue} not due yet</Tag> : undefined) : undefined} />
        <Kpi {...kpi} icon={LogOut} label="Checked Out" href="#staff" value={sum?.checkedOut ?? "-"} unit={sum ? ` / ${sum.checkedIn}` : undefined}
          sub={sum && sum.checkedIn > sum.checkedOut ? dd.pick(`${sum.checkedIn - sum.checkedOut} still in`, `${sum.checkedIn - sum.checkedOut} did not check out`) : undefined} />
        <Kpi {...kpi} icon={AlarmClock} label="Late Check-Ins" href="#staff" value={sum?.late ?? "-"} />
        <Kpi {...kpi} icon={CalendarDays} label="On Leave" href="#leave" value={sum?.onLeave ?? "-"} sub={coming.length ? `${coming.length} coming up or requested` : undefined} />
        <Kpi icon={Inbox} label="Pending Actions" href="#waiting" value={total} loading={actionsLoading && total === 0} sub={total === 0 ? "All caught up" : undefined} />
      </section>

      <section id="waiting" className="scroll-mt-20 space-y-2 rounded-xl">
        <SectionTitle title="Pending Actions" />
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {actions.map((a) => (
            <Link key={a.key} href={a.href} className="flex items-center gap-3 rounded-xl border bg-card p-4 transition hover:border-primary">
              <span className={cn("grid h-10 min-w-10 place-items-center rounded-xl px-2 text-base font-semibold tabular-nums", (a.count ?? 0) > 0 ? "bg-red-50 text-red-600" : "bg-primary/10 text-primary")}>
                {a.count ?? "-"}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-semibold">{a.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{a.sub}</span>
              </span>
              <ArrowRight className="ml-auto h-4 w-4 shrink-0 text-muted-foreground" />
            </Link>
          ))}
        </div>
      </section>

      {leaveWaiting.length + permWaiting.length > 0 && (
        <Panel title="Waiting for Your Approval" href={PAGE} linkLabel="Review">
          <ul className="divide-y">
            {leaveWaiting.map((r) => (
              <RequestRow key={r.id} name={r.employeeName} tag="Leave" detail={`${r.leaveTypeCode ?? "Other"} · ${dayOf(r.fromDate)} to ${dayOf(r.toDate)} · ${r.totalDays} day${r.totalDays === 1 ? "" : "s"}`} reason={r.reason} />
            ))}
            {permWaiting.map((r) => (
              <RequestRow key={r.id} name={r.employeeName} tag="Permission" detail={`${dmy(r.date)} · ${hhmm12(r.fromTime)} to ${hhmm12(r.toTime)}`} reason={r.reason} />
            ))}
          </ul>
        </Panel>
      )}

      <Panel id="staff" title={dd.pick("Today's Staff Attendance", "Staff Attendance")} sub={data?.isToday ? `Updated ${hhmm12(data.now)}` : dd.label}
        href={`${PAGE}?tab=attendance`} linkLabel="Correct Attendance" loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
        {data && (rows.length === 0 ? <Empty>No staff in your unit yet.</Empty> : (
          <>
          <ul className="divide-y sm:hidden">
            {rows.map((r) => <StaffCard key={r.uid} row={r} state={dayState(r, at)} showShift={data.isToday} showUnit={units.length > 1} />)}
          </ul>
          <div className="hidden overflow-x-auto sm:block" role="region" aria-label="Staff Attendance" tabIndex={0}>
            <table className="w-full min-w-[640px] text-sm">
              <thead className="border-b text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Name</th>
                  {data.isToday && <th className="py-2 pr-3 font-medium">Shift</th>}
                  <th className="py-2 pr-3 font-medium">Check-In</th>
                  <th className="py-2 pr-3 font-medium">Check-Out</th>
                  <th className="py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => <StaffRow key={r.uid} row={r} state={dayState(r, at)} showShift={data.isToday} showUnit={units.length > 1} />)}
              </tbody>
            </table>
          </div>
          </>
        ))}
      </Panel>

      <div id="leave" className="grid scroll-mt-20 gap-3 rounded-xl lg:grid-cols-2">
        <Panel title={dd.pick("On Leave Today", "On Leave")} loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
          {onLeave.length === 0 ? <Empty>No one is on leave.</Empty> : <LeaveList items={onLeave} />}
        </Panel>
        <Panel title="Upcoming and Pending Leave" sub="Next 14 days" loading={day.isLoading} error={day.isError} onRetry={() => void day.refetch()}>
          {coming.length === 0 ? <Empty>No leave requested or coming up.</Empty> : <LeaveList items={coming} />}
        </Panel>
      </div>

      <Panel title="This Month" sub={new Date(`${month}-01T00:00:00+05:30`).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "Asia/Kolkata" })}
        href={`${PAGE}?tab=attendance&view=monthly`} linkLabel="Monthly Report" loading={monthly.isLoading} error={monthly.isError} onRetry={() => void monthly.refetch()}>
        {monthly.data && (monthly.data.rows.length === 0 ? <Empty>No staff in your unit yet.</Empty> : (
          <>
          <ul className="divide-y sm:hidden">
            {monthly.data.rows.map((r) => (
              <li key={r.facultyId} className="space-y-2 py-2 text-sm">
                <p className="font-medium text-foreground">{r.facultyName}</p>
                <dl className="grid grid-cols-5 gap-2 text-center">
                  {([["Present", r.present], ["Late", r.lateArrivals], ["Leave", r.onLeave], ["Absent", r.absent], ["Pending", r.pending]] as const).map(([label, v]) => (
                    <div key={label}><dt className="text-xs text-muted-foreground">{label}</dt><dd className="tabular-nums">{v ?? 0}</dd></div>
                  ))}
                </dl>
              </li>
            ))}
          </ul>
          <div className="hidden overflow-x-auto sm:block" role="region" aria-label="This Month" tabIndex={0}>
            <table className="w-full min-w-[520px] text-sm">
              <thead className="border-b text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-2 pr-3 font-medium">Name</th>
                  {["Present", "Late", "Leave", "Absent", "Pending"].map((h) => <th key={h} className="py-2 pl-3 text-right font-medium">{h}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y">
                {monthly.data.rows.map((r) => (
                  <tr key={r.facultyId}>
                    <td className="py-2 pr-3 font-medium text-foreground">{r.facultyName}</td>
                    {[r.present, r.lateArrivals, r.onLeave, r.absent, r.pending].map((v, i) => <td key={i} className="py-2 pl-3 text-right tabular-nums">{v ?? 0}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          </>
        ))}
      </Panel>

      {approvals.isError && <Card className="p-4 text-sm text-destructive">Unable to load the requests waiting for you.</Card>}
    </div>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-sm text-muted-foreground">{children}</p>;
}

function Person({ name }: { name: string }) {
  return <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary/10 text-xs font-semibold text-primary">{initials(name)}</span>;
}

function RequestRow({ name, tag, detail, reason }: { name: string; tag: string; detail: string; reason: string }) {
  return (
    <li className="flex items-center gap-3 py-2 text-sm">
      <Person name={name} />
      <span className="min-w-0 flex-1">
        <span className="font-medium">{name}</span>
        <span className="block text-xs text-muted-foreground">{detail}</span>
        {reason && <span className="block truncate text-xs text-muted-foreground">{reason}</span>}
      </span>
      <Tag tone="warn">{tag}</Tag>
    </li>
  );
}

function StaffRow({ row, state, showShift, showUnit }: { row: UnitDashRow; state: DayState; showShift: boolean; showUnit: boolean }) {
  return (
    <tr>
      <td className="py-2 pr-3">
        <span className="flex items-center gap-2">
          <Person name={row.name} />
          <span className="min-w-0">
            <span className="block font-medium text-foreground">{row.name}</span>
            <span className="block text-xs text-muted-foreground">{[row.designation, showUnit ? row.unit : ""].filter(Boolean).join(" · ")}</span>
          </span>
        </span>
      </td>
      {showShift && (
        <td className="py-2 pr-3">
          <span className="block">{row.timing.label}</span>
          <span className="block text-xs text-muted-foreground">{hhmm12(row.timing.start)}{row.timing.end ? ` to ${hhmm12(row.timing.end)}` : ""}</span>
        </td>
      )}
      <td className="py-2 pr-3 tabular-nums">
        {row.checkIn ? hhmm12(row.checkIn) : <Clock className="h-4 w-4 text-muted-foreground" aria-label="No check-in" />}
        {row.late && <span className="ml-2"><Tag tone="warn">Late</Tag></span>}
      </td>
      <td className="py-2 pr-3 tabular-nums">{row.checkOut ? hhmm12(row.checkOut) : "-"}</td>
      <td className="py-2 text-right">
        <Tag tone={STATE[state].tone}>{STATE[state].label}</Tag>
        {row.leavePart && row.leavePart !== "FULL" && <span className="block text-xs text-muted-foreground">{row.leavePart === "FN" ? "Forenoon" : "Afternoon"} leave</span>}
      </td>
    </tr>
  );
}

// One person's day on a phone: name and status on top, times underneath.
function StaffCard({ row, state, showShift, showUnit }: { row: UnitDashRow; state: DayState; showShift: boolean; showUnit: boolean }) {
  return (
    <li className="space-y-2 py-3 text-sm">
      <div className="flex items-start gap-2">
        <Person name={row.name} />
        <span className="min-w-0 flex-1">
          <span className="block break-words font-medium text-foreground">{row.name}</span>
          <span className="block text-xs text-muted-foreground">{[row.designation, showUnit ? row.unit : ""].filter(Boolean).join(" · ")}</span>
        </span>
        <span className="shrink-0 text-right">
          <Tag tone={STATE[state].tone}>{STATE[state].label}</Tag>
          {row.leavePart && row.leavePart !== "FULL" && <span className="block text-xs text-muted-foreground">{row.leavePart === "FN" ? "Forenoon" : "Afternoon"} leave</span>}
        </span>
      </div>
      <dl className="grid grid-cols-2 gap-2">
        <div><dt className="text-xs text-muted-foreground">Check-In</dt><dd className="flex items-center gap-2 tabular-nums">{row.checkIn ? hhmm12(row.checkIn) : "-"}{row.late && <Tag tone="warn">Late</Tag>}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Check-Out</dt><dd className="tabular-nums">{row.checkOut ? hhmm12(row.checkOut) : "-"}</dd></div>
        {showShift && (
          <div className="col-span-2"><dt className="text-xs text-muted-foreground">Shift</dt><dd>{row.timing.label} · {hhmm12(row.timing.start)}{row.timing.end ? ` to ${hhmm12(row.timing.end)}` : ""}</dd></div>
        )}
      </dl>
    </li>
  );
}

function LeaveList({ items }: { items: UnitDashLeave[] }) {
  return (
    <ul className="divide-y">
      {items.map((l) => (
        <li key={l.id} className="flex items-center gap-3 py-2 text-sm">
          <Person name={l.name} />
          <span className="min-w-0 flex-1">
            <span className="font-medium">{l.name}</span>
            <span className="block text-xs text-muted-foreground">
              {l.type} · {range(l.from, l.to)} · {l.days} day{l.days === 1 ? "" : "s"}
              {l.part && l.part !== "FULL" ? ` · ${l.part === "FN" ? "Forenoon" : "Afternoon"}` : ""}
            </span>
          </span>
          {l.waitingFor ? <Tag tone="warn">Waiting for {l.waitingFor}</Tag> : <Tag tone="good">Approved</Tag>}
        </li>
      ))}
    </ul>
  );
}
