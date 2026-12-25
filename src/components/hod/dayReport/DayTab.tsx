"use client";

import { cellFacultyLabel, cellPartLabel } from "@/lib/dashboard/hodDashboard";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowLeftRight, BookOpenCheck, CalendarOff, Clock, ShieldCheck, UserCheck, UserX } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Bar, fmtPct, getJson, hhmm12, Kpi, Panel, SHORT, Tag } from "@/components/dashboard/DashboardParts";
import { dayCounts } from "@/lib/dashboard/hodDayReport";
import { isLateCheckIn } from "@/lib/attendance/lateStatus";
import { LEAVE_TYPE_LABELS, type LeaveTypeCode } from "@/types/leave";
import { cn, dmy } from "@/lib/utils";
import type { ClassCell } from "@/lib/dashboard/hodDashboard";
import type { DayAdjustment, DayPermission } from "@/lib/dashboard/hodDayReportServer";

// HOD > Day Report > Day: everything in the HOD's department on one date (GET /api/college/hod/day-report) -
// classes x periods with head-counts, class work and how each was posted; students; adjustments and leave cover;
// faculty leave, permissions and check-in (the existing /api/college/attendance/report?date=; `scope=college` only
// changes anything for a College Office login - the whole college instead of its own staff - HODs and the Principal ignore it).

export interface DayData {
  date: string;
  /** Every department with sections in the report's scope (the whole-college report's Department picker). */
  departments?: string[];
  classes: { periods: number[]; sections: { id: string; label: string; department: string }[]; cells: Record<string, ClassCell> };
  students: {
    pct: number | null; absentAllDay: number;
    sections: { sectionId: string; label: string; counted: number; present: number; pct: number | null; absentAllDay: number; students: number }[];
    absentees: { name: string; rollNumber: string; section: string; periods: number }[];
    onDuty: { name: string; rollNumber: string; section: string; periods: number[] }[];
  };
  onLeave: { name: string; isHod: boolean; handoverTo: string | null; leaveType: string; halfDay: "FN" | "AN" | null; covers: { period: number; section: string; substitute?: string; subject?: string; held?: boolean }[]; uncovered: number; uncoveredPeriods: { period: number; section: string; subject: string }[] }[];
  adjustments: DayAdjustment[];
  permissions: DayPermission[];
}
export interface RosterRow { uid?: string; name?: string; department?: string; designation?: string; status: string; checkIn: string | null; checkOut: string | null; permittedCheckInTime: string | null; lateAfter?: string | null; lateReason: string | null; remarks: string | null; leaveTypeCode?: string | null; leaveTypeLabel?: string | null; earlyOut?: { reason: string; closingTime: string | null; withPermission: boolean; adjusted: boolean } | null }

const BADGES: { key: keyof NonNullable<ClassCell["flags"]>; mark: string; label: string; cls: string }[] = [
  { key: "late", mark: "L", label: "Marked late", cls: "bg-amber-100 text-amber-900" },
  { key: "offline", mark: "O", label: "Marked offline", cls: "bg-indigo-100 text-indigo-900" },
  { key: "adjustedFrom", mark: "A", label: "Class adjustment", cls: "bg-emerald-100 text-emerald-900" },
  { key: "substituteFor", mark: "S", label: "Leave substitute", cls: "bg-pink-100 text-pink-900" },
  { key: "edited", mark: "E", label: "Edited by Principal / Office", cls: "bg-slate-200 text-slate-800" },
];
const leaveLabel = (code: string) => LEAVE_TYPE_LABELS[code as LeaveTypeCode] ?? code;
const STATUS_TONE: Record<string, "good" | "warn" | "crit" | "info"> = { ACCEPTED: "good", APPROVED: "good", PENDING: "warn", DECLINED: "crit", REJECTED: "crit", CANCELLED: "info" };

/** Check-in rows of one department ("" = all) - the whole-college report narrowed by its Department picker. */
export const rosterOfDepartment = (rows: RosterRow[], department: string) => (department ? rows.filter((r) => r.department === department) : rows);

export function DayTab({ data, loading, error, onRetry, department = "" }: { data?: DayData; loading: boolean; error: boolean; onRetry: () => void; department?: string }) {
  const roster = useQuery({
    queryKey: ["dayreport", "roster", data?.date],
    enabled: !!data?.date,
    staleTime: 5 * 60_000,
    queryFn: () => getJson<{ roster: RosterRow[] }>(`/api/college/attendance/report?date=${data!.date}&scope=college`).then((d) => d.roster ?? []),
  });
  const [picked, setPicked] = useState<{ key: string; label: string } | null>(null);
  const counts = data ? dayCounts(data) : null;
  const noClasses = !!data && data.classes.sections.length === 0;

  const checkIn = useMemo(() => rosterOfDepartment(roster.data ?? [], department).map((r) => {
    const late = isLateCheckIn(r.checkIn, r.permittedCheckInTime, r.lateAfter);
    return { ...r, late };
  }).sort((a, b) => (a.name ?? "").localeCompare(b.name ?? "")), [roster.data, department]);
  const present = checkIn.filter((r) => r.checkIn).length;
  const checkInHoliday = checkIn.length > 0 && checkIn.every((r) => r.status === "HOLIDAY" || r.status === "WEEKEND");

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <Kpi icon={BookOpenCheck} label="Classes Posted" loading={loading} error={error} tone={counts && counts.notPosted ? "crit" : undefined}
          value={noClasses && counts?.due === 0 ? "Off" : counts ? `${counts.posted}` : "-"} unit={!(noClasses && counts?.due === 0) && counts ? ` of ${counts.due}` : undefined} sub={noClasses && counts?.due === 0 ? "Holiday / No classes" : counts ? (counts.notPosted ? `${counts.notPosted} not posted` : "All posted") : undefined} />
        <Kpi icon={UserCheck} label="Student Attendance" loading={loading} error={error} value={noClasses && data?.students.pct == null ? "Off" : fmtPct(data?.students.pct)}
          sub={data ? (noClasses && data.students.pct == null ? "No classes held" : `${data.students.sections.reduce((n, s) => n + s.present, 0).toLocaleString("en-IN")} of ${data.students.sections.reduce((n, s) => n + s.counted, 0).toLocaleString("en-IN")} present`) : undefined} />
        <Kpi icon={UserX} label="Absent All Day" loading={loading} error={error} value={data?.students.absentAllDay ?? "-"} />
        <Kpi icon={ShieldCheck} label="On Permissions" loading={loading} error={error} value={data?.students.onDuty.length ?? "-"} />
        <Kpi icon={CalendarOff} label="Faculty on Leave" loading={loading} error={error} value={data?.onLeave.length ?? "-"}
          tone={data && data.onLeave.some((l) => l.uncovered) ? "crit" : undefined}
          sub={data ? (data.onLeave.some((l) => l.uncovered) ? `${data.onLeave.reduce((n, l) => n + l.uncovered, 0)} periods without cover` : undefined) : undefined} />
        <Kpi icon={ArrowLeftRight} label="Faculty Adjustments" loading={loading} error={error} value={data ? data.adjustments.length + data.onLeave.reduce((n, l) => n + l.covers.length, 0) : "-"} />
        <Kpi icon={Clock} label="Late / Offline Marks" loading={loading} error={error} value={counts ? `${counts.late} / ${counts.offline}` : "-"} sub="posted after the class" />
      </div>

      {noClasses && !loading && <p className="rounded-xl border bg-muted/40 px-4 py-6 text-center text-sm text-muted-foreground">No classes were scheduled on this day (Sunday, a holiday, or no timetable).</p>}

      {!noClasses && (
        <Panel title="Classes and Attendance" loading={loading} error={error} onRetry={onRetry}
          sub={<>Each class of the day. Choose a posted class for who was absent and what was taught. {BADGES.map((b) => <span key={b.mark} className="ml-1.5 whitespace-nowrap"><Badge mark={b.mark} cls={b.cls} /> {b.label}</span>)}</>}>
          {data && <DayGrid data={data} onPick={setPicked} />}
        </Panel>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Attendance by Section" sub="Present share of the classes posted that day." loading={loading} error={error}>
          {data && (data.students.sections.length ? (
            <div className="space-y-2">{[...data.students.sections].sort((a, b) => a.label.localeCompare(b.label)).map((s) => (
              <Bar key={s.sectionId} wide label={s.label} value={s.pct ?? 0} text={fmtPct(s.pct)} low={(s.pct ?? 100) < SHORT} refLine={SHORT} title={`${s.label}: ${s.present} of ${s.counted} present · ${s.absentAllDay} absent all day`} />
            ))}</div>
          ) : <Empty>No attendance was posted.</Empty>)}
        </Panel>
        <Panel title="Students Absent All Day" sub="Marked absent in every class they had. Students on approved permission all day are under On Permissions." loading={loading} error={error}>
          {data && <StudentLists absent={data.students.absentees} onDuty={data.students.onDuty} />}
        </Panel>
      </div>

      <Panel title="Adjustments and Substitutes" sub="Periods handed to a colleague, swaps, and leave cover." loading={loading} error={error}>
        {data && (() => {
          const rows: { key: string; period: number; section: string; who: string; kind: string; subject: string; status: string; tone: "good" | "warn" | "crit" | "info" }[] = [];
          data.adjustments.forEach((a, i) => a.legs.forEach((l, j) => rows.push({
            key: `a${i}-${j}`, period: l.period, section: l.section, who: `${l.toName} takes ${l.fromName}'s period`, kind: a.kind === "SWAP" ? "Swap" : "Adjustment",
            subject: `${l.toSubject} (own subject)`, status: a.statusLabel, tone: STATUS_TONE[a.status] ?? "info",
          })));
          data.onLeave.forEach((l, i) => {
            l.covers.forEach((c, j) => rows.push({ key: `c${i}-${j}`, period: c.period, section: c.section, who: c.held ? `${c.substitute} (${l.name} on leave)` : `${c.substitute ?? "-"} for ${l.name}`, kind: c.held ? "Held without substitute" : "Leave substitute", subject: c.subject || "-", status: c.held ? "Class held" : "Covered", tone: "good" }));
            l.uncoveredPeriods.forEach((u, j) => rows.push({ key: `u${i}-${j}`, period: u.period, section: u.section, who: `No substitute - ${l.name} on leave, attendance not posted`, kind: "Leave substitute", subject: u.subject, status: "Cover missing", tone: "crit" }));
          });
          rows.sort((a, b) => a.period - b.period || a.section.localeCompare(b.section));
          return rows.length ? (
            <div className="overflow-x-auto"><table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground"><tr>{["Period", "Section", "Who", "Kind", "Subject Taught", "Status"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y">{rows.map((r) => (
                <tr key={r.key}><td className="px-2 py-1.5 tabular-nums">P{r.period}</td><td className="px-2 py-1.5">{r.section}</td><td className="px-2 py-1.5">{r.who}</td><td className="px-2 py-1.5">{r.kind}</td><td className="px-2 py-1.5">{r.subject}</td><td className="px-2 py-1.5"><Tag tone={r.tone}>{r.status}</Tag></td></tr>
              ))}</tbody>
            </table></div>
          ) : <Empty>No adjustments, swaps or leave cover.</Empty>;
        })()}
      </Panel>

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel title="Faculty on Leave and Permissions" loading={loading} error={error}>
          {data && <>
            <SimpleTable head={["Name", "Leave", "Part", "Handover", "Classes"]} empty="Nobody was on leave."
              rows={data.onLeave.map((l) => [`${l.name}${l.isHod ? " (HOD)" : ""}`, leaveLabel(l.leaveType), l.halfDay === "FN" ? "Forenoon" : l.halfDay === "AN" ? "Afternoon" : "Full day", l.handoverTo ?? "-",
                l.uncovered ? `${l.uncovered} without cover` : l.covers.length ? `${l.covers.length} covered` : "-"])} />
            <p className="mb-1 mt-4 text-sm font-semibold">Permissions</p>
            <SimpleTable head={["Name", "Time", "Reason", "Status"]} empty="No permissions."
              rows={data.permissions.map((p) => [p.name, `${hhmm12(p.from)} – ${hhmm12(p.to)}`, p.reason, p.statusLabel])} />
          </>}
        </Panel>
        <Panel title="Faculty Check-In" sub={roster.data ? (checkInHoliday ? `Holiday / Off (${checkIn[0]?.remarks || "No attendance required"})` : `${present} of ${checkIn.length} checked in`) : undefined} loading={loading || roster.isLoading} error={roster.isError} onRetry={() => void roster.refetch()}>
          {roster.data && (checkIn.length ? (
            <div className="max-h-[420px] overflow-auto"><table className="w-full text-sm">
              <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground"><tr>{["Name", "In", "Leave Type", "Out", "Status", "Note"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
              <tbody className="divide-y">{checkIn.map((r, i) => (
                <tr key={r.uid ?? i}>
                  <td className="px-2 py-1.5">{r.name}</td>
                  <td className="px-2 py-1.5 tabular-nums">{r.checkIn ? hhmm12(r.checkIn) : "-"}</td>
                  <td className="px-2 py-1.5">{r.leaveTypeLabel ? <Tag tone="info">{r.leaveTypeLabel}</Tag> : r.status === "ON_LEAVE" ? <Tag tone="info">Leave</Tag> : "-"}</td>
                  <td className="px-2 py-1.5 tabular-nums">{r.checkOut ? hhmm12(r.checkOut) : "-"}</td>
                  <td className="px-2 py-1.5">{r.status === "NOT_CHECKED_OUT" ? <Tag tone="warn">Not Checked Out</Tag> : r.checkIn
                    ? (r.late ? <Tag tone="warn">Late</Tag> : r.earlyOut ? <Tag tone="warn">Early Out</Tag> : <Tag tone="good">Present</Tag>)
                    : r.status === "ON_LEAVE" ? <Tag tone="info">On Leave</Tag> : r.status === "HOLIDAY" || r.status === "WEEKEND" ? <Tag tone="info">{r.status === "WEEKEND" ? "Sunday / Off" : "Holiday"}</Tag> : <Tag tone="crit">{r.status === "ABSENT" ? "Absent (LOP)" : "Not Checked In"}</Tag>}</td>
                  <td className="px-2 py-1.5 text-xs text-muted-foreground">{r.late && r.lateReason ? `Late: ${r.lateReason}` : r.earlyOut ? `Left ${r.earlyOut.closingTime ? hhmm12(r.earlyOut.closingTime) : "early"}: ${r.earlyOut.reason}${r.earlyOut.withPermission ? " (permission)" : ""}` : r.remarks ?? ""}</td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <Empty>No faculty check-in records.</Empty>)}
        </Panel>
      </div>

      {!noClasses && (
        <Panel title="Class Work" sub="What each faculty member recorded while marking attendance." loading={loading} error={error}>
          {data && <ClassWork data={data} />}
        </Panel>
      )}

      <CellDialog data={data} picked={picked} onClose={() => setPicked(null)} />
    </div>
  );
}

function Badge({ mark, cls }: { mark: string; cls: string }) {
  return <span className={cn("inline-grid h-4 min-w-4 place-items-center rounded px-0.5 text-[10px] font-bold leading-none", cls)}>{mark}</span>;
}
function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-4 text-center text-sm text-muted-foreground">{children}</p>;
}
function SimpleTable({ head, rows, empty, max }: { head: string[]; rows: string[][]; empty?: string; max?: number }) {
  if (!rows.length) return <Empty>{empty ?? "Nothing to show."}</Empty>;
  const shown = max ? rows.slice(0, max) : rows;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-muted-foreground"><tr>{head.map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y">{shown.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className="px-2 py-1.5">{c}</td>)}</tr>)}</tbody>
      </table>
      {max && rows.length > max && <p className="pt-2 text-xs text-muted-foreground">+ {rows.length - max} more</p>}
    </div>
  );
}

/**
 * Absent all day / on permissions in a small space: section chips with counts (choose one to narrow the list), a search, and
 * the names in a short box that scrolls inside the card - so a day with many absentees doesn't stretch the page.
 */
function StudentLists({ absent, onDuty }: { absent: DayData["students"]["absentees"]; onDuty: DayData["students"]["onDuty"] }) {
  const [which, setWhich] = useState<"absent" | "duty">("absent");
  const [section, setSection] = useState("");
  const [search, setSearch] = useState("");
  const list = which === "absent"
    ? absent.map((a) => ({ rollNumber: a.rollNumber, name: a.name, section: a.section, note: `${a.periods} class${a.periods === 1 ? "" : "es"}` }))
    : onDuty.map((a) => ({ rollNumber: a.rollNumber, name: a.name, section: a.section, note: a.periods.map((p) => `P${p}`).join(", ") }));
  const bySection = new Map<string, number>();
  for (const x of list) bySection.set(x.section, (bySection.get(x.section) ?? 0) + 1);
  const q = search.trim().toLowerCase();
  const shown = list.filter((x) => (!section || x.section === section) && (!q || `${x.rollNumber} ${x.name}`.toLowerCase().includes(q)));
  const chip = (active: boolean) => cn("rounded-full border px-2.5 py-0.5 text-xs font-medium transition", active ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground hover:text-foreground");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs" role="tablist" aria-label="Which students">
          {([["absent", `Absent All Day (${absent.length})`], ["duty", `On Permissions (${onDuty.length})`]] as const).map(([k, l]) => (
            <button key={k} type="button" role="tab" aria-selected={which === k} onClick={() => { setWhich(k); setSection(""); }}
              className={cn("rounded-md px-2.5 py-1 font-medium", which === k ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{l}</button>
          ))}
        </div>
        {list.length > 8 && <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search Regd. No or name"
          className="h-8 w-48 rounded-md border bg-background px-2 text-xs focus:outline-none focus:ring-2 focus:ring-primary/30" aria-label="Search students" />}
      </div>
      {list.length === 0 ? <Empty>{which === "absent" ? "Nobody was absent all day." : "Nobody was on approved permission all day."}</Empty> : <>
        {bySection.size > 1 && (
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={chip(!section)} onClick={() => setSection("")}>All {list.length}</button>
            {[...bySection.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([s, n]) => (
              <button key={s} type="button" className={chip(section === s)} onClick={() => setSection(section === s ? "" : s)}>{s} <b className="tabular-nums">{n}</b></button>
            ))}
          </div>
        )}
        <ul className="grid max-h-64 gap-1 overflow-y-auto pr-1 sm:grid-cols-2">
          {shown.map((x) => (
            <li key={`${x.section}|${x.rollNumber}`} className="flex items-baseline justify-between gap-2 rounded-md bg-muted/40 px-2 py-1 text-xs">
              <span className="min-w-0 truncate"><span className="font-medium tabular-nums">{x.rollNumber}</span> {x.name}</span>
              <span className="shrink-0 text-muted-foreground">{section ? x.note : `${x.section} · ${x.note}`}</span>
            </li>
          ))}
        </ul>
        {shown.length === 0 && <Empty>No student matches.</Empty>}
      </>}
    </div>
  );
}

/** Sections x periods: subject, head-count and badges per class; red = not posted. */
function DayGrid({ data, onPick }: { data: DayData; onPick: (p: { key: string; label: string }) => void }) {
  const [onlyMissing, setOnlyMissing] = useState(false);
  const { periods, sections, cells } = data.classes;
  const missing = new Set(sections.filter((s) => periods.some((p) => cells[`${s.id}|${p}`]?.status === "OVERDUE")).map((s) => s.id));
  const rows = onlyMissing ? sections.filter((s) => missing.has(s.id)) : sections;
  return (
    <>
      {missing.size > 0 && (
        <div className="mb-2 flex justify-end">
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-xs" role="tablist" aria-label="Which sections">
            {([[false, `All Sections (${sections.length})`], [true, `Only Not Posted (${missing.size})`]] as const).map(([v, label]) => (
              <button key={label} type="button" role="tab" aria-selected={onlyMissing === v} onClick={() => setOnlyMissing(v)}
                className={cn("rounded-md px-2.5 py-1 font-medium", onlyMissing === v ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{label}</button>
            ))}
          </div>
        </div>
      )}
      <div className="max-h-[560px] overflow-auto rounded-lg">
        <table className="w-full border-separate border-spacing-1 text-xs">
          <thead className="sticky top-0 z-10 bg-card"><tr>
            <th className="sticky left-0 z-10 bg-card" />
            {periods.map((p) => <th key={p} className="min-w-[118px] py-1 text-left font-medium text-muted-foreground">P{p}</th>)}
          </tr></thead>
          <tbody>{rows.map((s) => (
            <tr key={s.id}>
              <th scope="row" className="sticky left-0 z-[1] whitespace-nowrap bg-card pr-2 text-left align-top font-semibold">{s.label}</th>
              {periods.map((p) => {
                const key = `${s.id}|${p}`;
                const c = cells[key];
                if (!c) return <td key={p} className="rounded-md bg-muted/40 text-center text-muted-foreground/60">–</td>;
                if (c.status !== "POSTED") {
                  return (
                    <td key={p} className={cn("rounded-md p-1.5 align-top", c.status === "OVERDUE" ? "bg-red-50 ring-1 ring-inset ring-red-200 dark:bg-red-950/40" : "bg-muted/40")}>
                      <p className="truncate font-semibold" title={c.subject}>{c.subject || "-"}</p>
                      <p className={c.status === "OVERDUE" ? "font-medium text-red-700 dark:text-red-300" : "text-muted-foreground"}>{c.status === "OVERDUE" ? "Not posted" : "Later"}</p>
                      <p className="truncate text-muted-foreground" title={cellFacultyLabel(c)}>{cellFacultyLabel(c)}</p>
                    </td>
                  );
                }
                const low = !!c.total && (c.present ?? 0) / c.total < SHORT / 100;
                return (
                  <td key={p} className="p-0 align-top">
                    <button type="button" onClick={() => onPick({ key, label: `${s.label} · P${p}` })}
                      className={cn("h-full w-full rounded-md p-1.5 text-left ring-1 ring-inset transition hover:ring-2 hover:ring-primary",
                        low ? "bg-amber-50 ring-amber-200 dark:bg-amber-950/40" : "bg-emerald-50 ring-emerald-200 dark:bg-emerald-950/40")}>
                      <p className="flex items-center gap-1 font-semibold"><span className="truncate" title={c.subject}>{c.subject}</span>{BADGES.filter((b) => c.flags?.[b.key]).map((b) => <Badge key={b.mark} mark={b.mark} cls={b.cls} />)}</p>
                      <p className={cn("tabular-nums", low ? "text-amber-800 dark:text-amber-300" : "text-emerald-800 dark:text-emerald-300")}>{c.present ?? 0}/{c.total ?? 0} present</p>
                      <p className="truncate text-muted-foreground" title={cellFacultyLabel(c)}>{cellFacultyLabel(c)}</p>
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}

function CellDialog({ data, picked, onClose }: { data?: DayData; picked: { key: string; label: string } | null; onClose: () => void }) {
  const c = picked && data ? data.classes.cells[picked.key] : null;
  const f = c?.flags;
  return (
    <Dialog open={!!c} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[85vh] max-w-xl overflow-y-auto">
        {c && picked && data && <>
          <DialogHeader>
            <DialogTitle>{picked.label} · {c.subject}</DialogTitle>
            <DialogDescription>{cellFacultyLabel(c)}{c.start ? ` · ${hhmm12(c.start)}–${hhmm12(c.end)}` : ""} · {dmy(data.date)}</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-3 gap-2 text-center">
            {[["Present", c.present ?? 0], ["Absent", (c.total ?? 0) - (c.present ?? 0)], ["On Permissions", c.onDuty ?? 0]].map(([l, v]) => (
              <div key={l} className="rounded-lg border p-2"><p className="text-xs text-muted-foreground">{l}</p><p className="text-xl font-bold tabular-nums">{v}</p></div>
            ))}
          </div>
          {c.parts ? c.parts.map((x, i) => (
            <div key={i}><p className="text-sm font-semibold">{cellPartLabel(x)}</p><p className="text-sm text-muted-foreground">{x.absent.length ? `Absent: ${x.absent.map((a) => `${a.rollNumber} ${a.name}`).join(", ")}` : "Everyone was present."}</p></div>
          )) : (c.absent?.length ?? 0) > 0 && <div><p className="text-sm font-semibold">Absent</p><p className="text-sm text-muted-foreground">{c.absent!.map((a) => `${a.rollNumber} ${a.name}`).join(", ")}</p></div>}
          <div><p className="text-sm font-semibold">Class Work</p><p className={cn("text-sm", c.classWork ? "text-foreground" : "text-muted-foreground")}>{c.classWork || "Not recorded."}</p></div>
          {f && (
            <ul className="space-y-1 text-sm">
              {f.late && <li className="text-amber-800 dark:text-amber-300"><b>Marked late</b>{f.late.submittedAt ? ` (${dmy(f.late.submittedAt.slice(0, 10))} ${hhmm12(f.late.submittedAt.slice(11, 16))})` : ""}: {f.late.reason}{f.late.notCheckedIn ? " · Not checked in that day" : ""}</li>}
              {f.offline && <li><b>Marked offline</b> on the phone at {hhmm12(f.offline.markedAt.slice(11, 16))}, sent later.</li>}
              {f.adjustedFrom && <li><b>Class adjustment:</b> taken over from {f.adjustedFrom}.</li>}
              {f.substituteFor && <li><b>Leave substitute</b> for {f.substituteFor}{f.attendanceOnly ? " (attendance only)" : ""}.</li>}
              {f.edited && <li><b>Edited</b> by {f.edited.byName}{f.edited.reason ? `: ${f.edited.reason}` : ""}.</li>}
            </ul>
          )}
        </>}
      </DialogContent>
    </Dialog>
  );
}

function ClassWork({ data }: { data: DayData }) {
  const [onlyMissing, setOnlyMissing] = useState(false);
  const rows = data.classes.sections.flatMap((s) => data.classes.periods.map((p) => ({ s, p, c: data.classes.cells[`${s.id}|${p}`] })))
    .filter((r) => r.c && (r.c.status === "POSTED" || r.c.status === "OVERDUE"))
    .filter((r) => !onlyMissing || !r.c!.classWork?.trim());
  return (
    <>
      <label className="mb-2 flex items-center justify-end gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />Only classes with nothing recorded</label>
      <div className="max-h-[520px] overflow-auto"><table className="w-full text-sm">
        <thead className="sticky top-0 bg-card text-left text-xs text-muted-foreground"><tr>{["Section", "Period", "Subject", "Faculty", "Recorded"].map((h) => <th key={h} className="px-2 py-1.5 font-medium">{h}</th>)}</tr></thead>
        <tbody className="divide-y">{rows.map(({ s, p, c }) => (
          <tr key={`${s.id}|${p}`} className="align-top">
            <td className="whitespace-nowrap px-2 py-1.5">{s.label}</td><td className="px-2 py-1.5">P{p}</td><td className="px-2 py-1.5">{c!.subject}</td><td className="px-2 py-1.5">{cellFacultyLabel(c!)}</td>
            <td className={cn("px-2 py-1.5", !c!.classWork && "text-red-700 dark:text-red-300")}>{c!.classWork || (c!.status === "OVERDUE" ? "Not recorded - attendance not posted" : "Not recorded")}</td>
          </tr>
        ))}</tbody>
      </table>{rows.length === 0 && <Empty>Nothing to show.</Empty>}</div>
    </>
  );
}
