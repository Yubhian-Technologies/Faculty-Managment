"use client";

import { cellFacultyLabel, cellPartLabel } from "@/lib/dashboard/hodDashboard";
import { useState } from "react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import type { ClassCell } from "@/lib/dashboard/hodDashboard";
import { acronym, Legend, SHORT } from "@/components/dashboard/DashboardParts";

// Today's class grid (sections x periods) shared by the HOD dashboard and the Principal / VP dashboard: posted cells
// show present / marked (click for the absentees), running / not posted / later today / substitute are coloured, a
// Total row per period, and the not-posted list under it.

const CELL: Record<ClassCell["status"], { cls: string; mark: string; label: string }> = {
  POSTED: { cls: "bg-emerald-100 text-emerald-800", mark: "✓", label: "Posted" },
  NOW: { cls: "bg-blue-600 text-white ring-2 ring-inset ring-blue-300", mark: "●", label: "Running now" },
  OVERDUE: { cls: "bg-red-100 text-red-800", mark: "!", label: "Not posted" },
  UPCOMING: { cls: "bg-muted text-muted-foreground ring-1 ring-inset ring-border", mark: "", label: "Later today" },
};

export interface ClassGridData {
  periods: number[];
  sections: { id: string; label: string; department: string }[];
  cells: Record<string, ClassCell>;
  total: number;
  overdue: { section: string; period: number; subject: string; faculty: string }[];
}

/** Today's classes, sections x periods. `departments` (Principal / VP, whole college) adds department chips that narrow
 *  the grid to one department's sections; an HOD's own grid leaves it out. */
/** `roomy`: taller, wider cells (the Principal's full-width grid). `hodDetail` (HOD): the picked cell's two-line heading, absentees by Regd. No without names. */
export function ClassGrid({ data, onMore, departments, roomy = false, hodDetail = false, holidayReason = null }: { data: ClassGridData; onMore?: () => void; departments?: { name: string; code: string }[]; roomy?: boolean; hodDetail?: boolean; holidayReason?: string | null }) {
  // With many sections the grid scrolls inside the card (period row and section names stay in view), and the
  // viewer can narrow it to the sections with a period not posted yet (and, college-wide, to one department).
  const [onlyOverdue, setOnlyOverdue] = useState(false);
  const [dept, setDept] = useState("");
  const [selectedSectionId, setSelectedSectionId] = useState("");
  const [showAllOverdue, setShowAllOverdue] = useState(false);
  // A cell clicked (posted, not-posted, running, upcoming): details are listed under the grid.
  const [picked, setPicked] = useState<string | null>(null);
  // A student with no Regd. No yet is still shown by name, so nobody is a blank line.
  const absentee = (a: { name: string; rollNumber: string }) => hodDetail
    ? <li key={a.rollNumber + a.name} className="truncate tabular-nums">{a.rollNumber || a.name}</li>
    : <li key={a.rollNumber + a.name} className="truncate"><span className="tabular-nums text-muted-foreground">{a.rollNumber}</span> {a.name}</li>;
  if (data.total === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        {holidayReason ? `Today is a holiday — ${holidayReason}. No classes scheduled.` : "No Classes Scheduled Today"}
      </p>
    );
  }
  const inDept = dept ? data.sections.filter((s) => s.department === dept) : data.sections;
  const activeSection = selectedSectionId && inDept.some((s) => s.id === selectedSectionId) ? selectedSectionId : "";
  const inSection = activeSection ? inDept.filter((s) => s.id === activeSection) : inDept;
  const overdueIds = new Set(inSection.filter((s) => data.periods.some((p) => data.cells[`${s.id}|${p}`]?.status === "OVERDUE")).map((s) => s.id));
  const rows = onlyOverdue ? inSection.filter((s) => overdueIds.has(s.id)) : inSection;
  const many = data.sections.length > 5;
  const chips = (departments ?? []).filter((d) => data.sections.some((s) => s.department === d.name));
  const deptOverdue = data.overdue.filter((o) => inSection.some((s) => s.label === o.section));
  // One section's period cells, and each period's head-count - the same for both layouts below.
  const renderCells = (s: { id: string }) => data.periods.map((p) => {
    const c = data.cells[`${s.id}|${p}`];
    if (!c) return <td key={p} className={cn("min-w-10 text-center text-muted-foreground/60", roomy ? "h-9" : "h-7")}>–</td>;
    const look = CELL[c.status];
    const covered = c.covered && c.status !== "OVERDUE";
    // Posted: the head-count, present / marked (below 75% shown amber); click for the absentees.
    const counted = c.status === "POSTED" && !!c.total;
    const low = counted && (c.present ?? 0) / c.total! < SHORT / 100;
    const key = `${s.id}|${p}`;
    if (counted) {
      return (
        <td key={p} className="p-0">
          <button type="button" onClick={() => setPicked(picked === key ? null : key)}
            className={cn("w-full rounded-md px-1 text-center font-semibold tabular-nums", roomy ? "h-9 min-w-16 text-xs" : "h-7 min-w-12 text-xs",
              low ? "bg-amber-100 text-amber-900 ring-1 ring-inset ring-amber-300" : "bg-emerald-100 text-emerald-800",
              covered && "ring-2 ring-inset ring-amber-400", picked === key && "ring-2 ring-inset ring-primary")}>
            {c.present}/{c.total}
          </button>
        </td>
      );
    }
    return (
      <td key={p} className="p-0">
        <button
          type="button"
          onClick={() => setPicked(picked === key ? null : key)}
          title={`${c.subject}${c.faculty ? ` · ${cellFacultyLabel(c)}` : ""} (${look.label})`}
          className={cn("w-full rounded-md text-center font-semibold", roomy ? "h-9 min-w-16 text-xs" : "h-7 min-w-12 text-xs", covered ? "bg-amber-400 text-amber-950" : look.cls, picked === key && "ring-2 ring-inset ring-primary")}
        >
          {covered ? "⇄" : look.mark}
        </button>
      </td>
    );
  });
  const renderTotals = (cls: string) => data.periods.map((p) => {
    const cs = inSection.map((sec) => data.cells[`${sec.id}|${p}`]).filter((c) => c?.status === "POSTED" && c.total);
    const pr = cs.reduce((n, c) => n + (c!.present ?? 0), 0), tot = cs.reduce((n, c) => n + (c!.total ?? 0), 0);
    return <td key={p} className={cls}>{tot ? `${pr}/${tot}` : "–"}</td>;
  });
  return (
    <>
      {chips.length > 1 && (
        <div className="mb-2 flex flex-wrap gap-1.5" role="tablist" aria-label="Department">
          {[{ name: "", code: "All Departments" }, ...chips].map((d) => (
            <button key={d.name || "all"} type="button" role="tab" aria-selected={dept === d.name} title={d.name || undefined} onClick={() => setDept(d.name)}
              className={cn("rounded-full border px-2.5 py-0.5 text-xs font-medium", dept === d.name ? "border-primary bg-primary text-primary-foreground" : "hover:border-primary hover:text-foreground text-muted-foreground")}>
              {d.code}
            </button>
          ))}
        </div>
      )}
      {inDept.length > 1 && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={activeSection || "all"} onValueChange={(v) => { setSelectedSectionId(v === "all" ? "" : v); setPicked(null); }}>
              <SelectTrigger aria-label="Select section" className="h-7 w-auto gap-2 text-xs text-foreground"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All Sections ({inDept.length})</SelectItem>
                {inDept.map((s) => (
                  <SelectItem key={s.id} value={s.id}>{s.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span>{rows.length} of {inDept.length} sections</span>
          </div>
          <div className="inline-flex rounded-lg border bg-muted/40 p-0.5" role="tablist" aria-label="Which sections">
            {([[false, "All Sections"], [true, `Only Not Posted (${overdueIds.size})`]] as const).map(([v, label]) => (
              <button key={label} type="button" role="tab" aria-selected={onlyOverdue === v} onClick={() => setOnlyOverdue(v)}
                className={cn("rounded-md px-2.5 py-1 font-medium", onlyOverdue === v ? "bg-background text-foreground shadow-sm" : "hover:text-foreground")}>{label}</button>
            ))}
          </div>
        </div>
      )}
      {rows.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">Every section has posted all its periods so far.</p>
      ) : !many ? (
      // A few sections: the section names are a pane of their own and only the periods scroll sideways, so on a phone a period
      // cell can never be drawn under or beside the names. Rows line up because every row has the same height in both tables.
      <div className="flex items-start">
        <table className="shrink-0 border-separate border-spacing-1 text-xs">
          <thead><tr><th className="h-6" /></tr></thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                <th scope="row" className={cn("whitespace-nowrap pr-2 text-left font-semibold text-foreground/80", roomy ? "h-9" : "h-7")}>{s.label}</th>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><th scope="row" className="h-6 pr-2 text-left font-semibold">Total</th></tr></tfoot>
        </table>
        <div className="min-w-0 flex-1 overflow-x-auto">
          <table className="w-full border-separate border-spacing-1 text-xs">
            <thead><tr>{data.periods.map((p) => <th key={p} className="h-6 font-medium text-muted-foreground">P{p}</th>)}</tr></thead>
            <tbody>{rows.map((s) => <tr key={s.id}>{renderCells(s)}</tr>)}</tbody>
            <tfoot><tr>{renderTotals("h-6 text-center text-xs font-semibold tabular-nums text-foreground/80")}</tr></tfoot>
          </table>
        </div>
      </div>
      ) : (
      <div className={cn("overflow-auto", many && (roomy ? "max-h-[480px] rounded-lg" : "max-h-[340px] rounded-lg"))}>
        <table className="w-full border-separate border-spacing-1 text-xs">
          <thead className="sticky top-0 z-10 bg-card">
            <tr>
              <th className="sticky left-0 z-20 bg-card after:pointer-events-none after:absolute after:inset-y-0 after:-right-1 after:w-1 after:bg-card" />
              {data.periods.map((p) => <th key={p} className="py-1 font-medium text-muted-foreground">P{p}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((s) => (
              <tr key={s.id}>
                {/* The label column stays put while the periods scroll. Above every cell (z-20), opaque, and its 4px gap to
                    the next cell is painted too (after:) - otherwise the coloured cells show through beside / over it. */}
                <th scope="row" className="sticky left-0 z-20 whitespace-nowrap bg-card pr-2 text-left font-semibold text-foreground/80 after:pointer-events-none after:absolute after:inset-y-0 after:-right-1 after:w-1 after:bg-card">
                  {s.label}
                </th>
                {renderCells(s)}
              </tr>
            ))}
          </tbody>
          {/* Each period's head-count over every section posted so far. */}
          <tfoot className="sticky bottom-0 bg-card">
            <tr>
              <th scope="row" className="sticky left-0 z-20 bg-card pr-2 pt-1 text-left font-semibold after:pointer-events-none after:absolute after:inset-y-0 after:-right-1 after:w-1 after:bg-card">Total</th>
              {renderTotals("pt-1 text-center text-xs font-semibold tabular-nums text-foreground/80")}
            </tr>
          </tfoot>
        </table>
      </div>
      )}
      {picked && data.cells[picked] ? (() => {
        const c = data.cells[picked];
        const [sid, p] = picked.split("|");
        const sec = data.sections.find((x) => x.id === sid);
        const absent = c.absent ?? [];
        const isPosted = c.status === "POSTED" && !!c.total;
        return (
          <div className="mt-2 rounded-lg border bg-muted/30 p-2.5 text-xs">
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              {!isPosted ? (
                <div className="space-y-0.5">
                  <p className="font-semibold">{sec?.label} | P{p} | {c.subject} | {cellFacultyLabel(c) || "Faculty not assigned"}</p>
                  <p className={cn("font-medium", c.status === "OVERDUE" ? "text-red-600" : "text-muted-foreground")}>
                    Status: {CELL[c.status].label}
                  </p>
                </div>
              ) : hodDetail ? (
                <div className="space-y-1">
                  <p className="font-semibold">{sec?.label} | P{p} | {c.subject} | {cellFacultyLabel(c)}</p>
                  <p className="font-medium">Present: {c.present} | Absent: {(c.total ?? 0) - (c.present ?? 0)}{c.onDuty ? <> | Permissions: {c.onDuty}</> : null} | Total: {c.total} students</p>
                </div>
              ) : (
                <p className="font-semibold">{sec?.label} · P{p} · {c.subject} · {cellFacultyLabel(c)} - {c.present} present of {c.total}, {(c.total ?? 0) - (c.present ?? 0)} absent</p>
              )}
              <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => setPicked(null)}>Close</button>
            </div>
            {!isPosted ? null : c.parts ? (
              <div className="space-y-1.5">
                {c.parts.map((x, i) => (
                  <div key={i}>
                    <p className="font-medium">{cellPartLabel(x)}</p>
                    {x.absent.length === 0 ? <p className="text-muted-foreground">Everyone was present.</p> : (
                      <ul className="grid grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2 lg:grid-cols-3">
                        {x.absent.map(absentee)}
                      </ul>
                    )}
                  </div>
                ))}
              </div>
            ) : absent.length === 0 ? <p className="text-muted-foreground">{(c.present ?? 0) >= (c.total ?? 0) ? "Everyone was present." : "The absent students' names are not available here - open Attendance Reports."}</p> : (
              <ul className="grid grid-cols-1 gap-x-4 gap-y-0.5 sm:grid-cols-2 lg:grid-cols-3">
                {absent.map(absentee)}
              </ul>
            )}
          </div>
        );
      })() : null}
      <Legend items={[
        { color: "#10b981", label: "Posted (present / marked)" }, { color: "#fcd34d", label: `Posted, below ${SHORT}%` }, { color: "#2563eb", label: "Running now ●" },
        { color: "#ef4444", label: "Not posted !" }, { color: "#fbbf24", label: "Substitute / adjusted ⇄" }, { color: "#cbd5e1", label: "Later today" },
      ]} />
      {deptOverdue.length > 0 && (
        <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2.5">
          <p className="mb-1.5 text-xs font-semibold text-red-700">Not posted yet ({deptOverdue.length})</p>
          <ul className="grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
            {(showAllOverdue ? deptOverdue : deptOverdue.slice(0, 8)).map((o, i) => (
              <li key={i} className="truncate"><span className="font-medium">P{o.period} · {o.section}</span> <span className="text-muted-foreground" title={o.subject}>{acronym(o.subject)} · {o.faculty}</span></li>
            ))}
          </ul>
          {deptOverdue.length > 8 && (
            <div className="mt-1.5 flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => setShowAllOverdue((v) => !v)} className="text-xs font-medium text-red-700 hover:underline">
                {showAllOverdue ? "Show fewer" : `Show all ${deptOverdue.length} classes`}
              </button>
              {onMore && (
                <button type="button" onClick={onMore} className="text-xs font-medium text-red-700 hover:underline">
                  Open full table →
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </>
  );
}

