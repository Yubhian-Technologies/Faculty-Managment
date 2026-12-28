"use client";

import { useMemo, useState } from "react";
import { Check, ChevronLeft, ChevronRight, FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cn, dmy, formatTime12h } from "@/lib/utils";
import { toRoman } from "@/lib/academic/format";
import { semesterOfYear } from "@/lib/students/principalView";
import type { PeriodCoverageEntry } from "@/components/leave/PeriodCoverageGrid";

type Candidate = PeriodCoverageEntry["candidates"][number];

const WEEKDAY = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const keyOf = (p: PeriodCoverageEntry) => `${p.date}|${p.timetableSlotId}`;

function addDaysIso(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
function mondayOf(iso: string): string {
  const dow = new Date(`${iso}T00:00:00Z`).getUTCDay();
  return addDaysIso(iso, dow === 0 ? -6 : 1 - dow);
}
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const weekday = (iso: string) => WEEKDAY[new Date(`${iso}T00:00:00Z`).getUTCDay()];

/** Who is listed for the selected class: its section's faculty, the applicant's department, or everyone. */
type Scope = "SECTION" | "DEPARTMENT" | "ALL";

/** "II Year I Sem · ECE-A" */
function sectionLabel(p: PeriodCoverageEntry): string {
  const year = p.year ? `${toRoman(p.year)} Year` : "";
  const sem = p.semester ? `${toRoman(semesterOfYear(p.semester))} Sem` : "";
  return [[year, sem].filter(Boolean).join(" "), p.sectionName].filter(Boolean).join(" · ") || "This Section";
}

function consequence(p: PeriodCoverageEntry, c: Candidate): string {
  if (p.coFaculty?.facultyId === c.facultyId) return `Already takes this ${p.isLab ? "lab" : "class"} with you. No acceptance needed.`;
  if (c.crtInClass) return "Already in this class (CRT runs in this period). Takes the whole class.";
  if (c.coTeaching) return `Already in this ${p.isLab ? "lab" : "class"} with you. Takes the whole class.`;
  if (p.isCounselling) return "Takes your counselling students. Attendance only.";
  if (p.isLab) return "Takes this lab and its batch. Attendance only.";
  if (c.ownSubject) return `Teaches ${c.ownSubject} in this period.`;
  return "Marks attendance only.";
}

/**
 * The leave form's class planner. From `md` up, your classes on the leave days are laid out
 * like the timetable (one row per day, one column per period; a week at a time). On a phone
 * it is one day at a time, with Previous / Next Day. Pick a class, then choose where its
 * substitute comes from: that section, your department, or all departments.
 */
export function LeaveSlotPlanner({
  periods, picks, onPick,
}: {
  periods: PeriodCoverageEntry[];
  picks: Record<string, string>;
  onPick: (key: string, facultyId: string) => void;
}) {
  const byKey = useMemo(() => new Map(periods.map((p) => [keyOf(p), p])), [periods]);
  const weeks = useMemo(() => [...new Set(periods.map((p) => mondayOf(p.date)))].sort(), [periods]);
  const columns = useMemo(() => {
    const m = new Map<number, { startTime?: string; endTime?: string }>();
    for (const p of periods) if (!m.has(p.periodNumber) || (!m.get(p.periodNumber)!.startTime && p.startTime)) m.set(p.periodNumber, { startTime: p.startTime, endTime: p.endTime });
    return [...m.entries()].sort((a, b) => a[0] - b[0]);
  }, [periods]);
  const dates = useMemo(() => [...new Set(periods.map((p) => p.date))].sort(), [periods]);

  const [weekAt, setWeekAt] = useState(0);
  const firstOpen = periods.find((p) => !picks[keyOf(p)]) ?? periods[0];
  const [selected, setSelected] = useState<string>(firstOpen ? keyOf(firstOpen) : "");
  const [search, setSearch] = useState("");
  const [chosenScope, setChosenScope] = useState<Scope | null>(null);
  const [department, setDepartment] = useState("");
  const safeWeek = Math.min(weekAt, Math.max(weeks.length - 1, 0));
  // A changed leave range can drop the selected class; fall back to the first one that still needs a substitute.
  const selectedPeriod = byKey.get(selected) ?? firstOpen;
  const selectedKey = selectedPeriod ? keyOf(selectedPeriod) : "";

  const select = (p: PeriodCoverageEntry) => {
    setSelected(keyOf(p));
    setSearch("");
    setChosenScope(null);
    setDepartment("");
    const w = weeks.indexOf(mondayOf(p.date));
    if (w >= 0) setWeekAt(w);
  };

  const monday = weeks[safeWeek] ?? periods[0]?.date ?? "";
  const days = useMemo(() => {
    const all = [0, 1, 2, 3, 4, 5, 6].map((i) => addDaysIso(monday, i));
    return all.filter((d, i) => i < 6 || periods.some((p) => p.date === d));
  }, [monday, periods]);
  // One day, one row: no week chrome, only that day.
  const rows = dates.length === 1 ? dates : days;

  // Phone view: the day shown is the selected class's day.
  const day = selectedPeriod?.date ?? dates[0] ?? "";
  const dayAt = Math.max(dates.indexOf(day), 0);
  const dayPeriods = periods.filter((p) => p.date === day).sort((a, b) => a.periodNumber - b.periodNumber);
  const goToDay = (i: number) => {
    const list = periods.filter((p) => p.date === dates[i]).sort((a, b) => a.periodNumber - b.periodNumber);
    const next = list.find((p) => !picks[keyOf(p)]) ?? list[0];
    if (next) select(next);
  };

  const covered = periods.filter((p) => picks[keyOf(p)]).length;
  const nextOpen = periods.find((p) => !picks[keyOf(p)] && keyOf(p) !== selectedKey);

  const pool = selectedPeriod?.candidates ?? [];
  const inSection = pool.filter((c) => c.tier === 1);
  const inDepartment = pool.filter((c) => c.sameDepartment);
  // Nothing is listed until one of the three is chosen; each class is chosen afresh.
  const scope = chosenScope;
  const departments = [...new Set(pool.map((c) => c.facultyDepartment).filter((d): d is string => !!d))].sort((a, b) => a.localeCompare(b));
  const scopes: { key: Scope; title: string; list: Candidate[] }[] = selectedPeriod ? [
    ...(selectedPeriod.programme ? [] : [{ key: "SECTION" as Scope, title: sectionLabel(selectedPeriod), list: inSection }]),
    { key: "DEPARTMENT", title: inDepartment[0]?.facultyDepartment || "Your Department", list: inDepartment },
    { key: "ALL", title: "All Departments", list: pool },
  ] : [];
  const inScope = !scope ? [] : scope === "SECTION" ? inSection : scope === "DEPARTMENT" ? inDepartment
    : department ? pool.filter((c) => c.facultyDepartment === department) : pool;
  const q = search.trim().toLowerCase();
  const shown = inScope.filter((c) => !q || c.facultyName.toLowerCase().includes(q) || (c.facultyDepartment ?? "").toLowerCase().includes(q));
  const pickedId = selectedPeriod ? picks[selectedKey] : undefined;
  const picked = pool.find((c) => c.facultyId === pickedId);

  const slotButton = (p: PeriodCoverageEntry) => {
    const k = keyOf(p);
    const who = p.candidates.find((c) => c.facultyId === picks[k])?.facultyName;
    const active = k === selectedKey;
    return (
      <button type="button" aria-pressed={active} onClick={() => select(p)}
        className={cn("flex h-full min-h-16 w-full flex-col items-start gap-0.5 rounded-md border px-2 py-1.5 text-left transition-colors",
          active ? "border-primary bg-primary/10" : "hover:bg-muted")}>
        <span className="flex w-full items-center gap-1 text-sm font-medium">
          <span className="min-w-0 flex-1 truncate">{p.subjectCode || p.subjectName}</span>
          {p.isLab && <FlaskConical className="size-4 shrink-0 text-muted-foreground" aria-label="Lab" />}
        </span>
        <span className="w-full truncate text-xs text-muted-foreground">{p.sectionName}</span>
        {who ? (
          <span className="flex w-full items-center gap-1 text-xs text-green-800"><Check className="size-4 shrink-0" aria-hidden /><span className="truncate">{who}</span></span>
        ) : (
          <span className="text-xs text-amber-800">Needs a substitute</span>
        )}
      </button>
    );
  };

  // The timetable table: one row per date, one column per period. Used at every width.
  const table = (tableRows: string[], cols: typeof columns, className: string) => (
    <table className={cn("w-full border-collapse text-sm", className)}>
      <thead>
        <tr className="bg-muted">
          <th scope="col" className="sticky left-0 z-10 w-20 border-b bg-muted px-3 py-2 text-left text-xs font-medium text-muted-foreground">Day</th>
          {cols.map(([n, t]) => (
            <th key={n} scope="col" className="min-w-36 border-b border-l px-3 py-2 text-left text-xs font-medium text-muted-foreground">
              <span className="text-foreground">Period {n}</span>
              {t.startTime && t.endTime && <span className="block font-normal tabular-nums">{formatTime12h(t.startTime)} - {formatTime12h(t.endTime)}</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {tableRows.map((date) => {
          const inLeave = periods.some((p) => p.date === date);
          return (
            <tr key={date} className={cn("border-b last:border-b-0", !inLeave && "bg-muted/50")}>
              <th scope="row" className="sticky left-0 z-10 border-r bg-card px-3 py-2 text-left align-top">
                <span className="block text-sm font-medium">{weekday(date)}</span>
                <span className="block text-xs font-normal tabular-nums text-muted-foreground">{shortDate(date)}</span>
              </th>
              {cols.map(([n]) => {
                // Two classes in one period (e.g. Skill-Building for one section and a lab for another): both are
                // listed in the cell, one under the other, each with its own substitute - none is ever hidden.
                const here = periods.filter((x) => x.date === date && x.periodNumber === n);
                if (here.length === 0) return <td key={n} className="border-l px-3 py-2 align-top text-xs text-muted-foreground">{inLeave ? "No class" : ""}</td>;
                return (
                  <td key={n} className="border-l p-1 align-top">
                    <div className="flex flex-col gap-1">{here.map((p) => <div key={keyOf(p)}>{slotButton(p)}</div>)}</div>
                  </td>
                );
              })}
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-medium">Your classes during this leave</p>
        <span className={cn("rounded-full border px-2 py-0.5 text-xs font-medium tabular-nums", covered === periods.length ? "border-green-200 bg-green-50 text-green-800" : "bg-muted text-muted-foreground")}>
          {covered} of {periods.length} covered
        </span>
      </div>

      {weeks.length > 1 && (
        <div className="hidden items-center justify-between gap-2 md:flex">
          <Button type="button" variant="outline" size="icon" aria-label="Previous week" disabled={safeWeek === 0} onClick={() => setWeekAt(safeWeek - 1)}>
            <ChevronLeft className="size-4" />
          </Button>
          <p className="text-sm font-medium tabular-nums">
            {shortDate(monday)} - {shortDate(addDaysIso(monday, 5))}
            <span className="font-normal text-muted-foreground"> · Week {safeWeek + 1} of {weeks.length}</span>
          </p>
          <Button type="button" variant="outline" size="icon" aria-label="Next week" disabled={safeWeek >= weeks.length - 1} onClick={() => setWeekAt(safeWeek + 1)}>
            <ChevronRight className="size-4" />
          </Button>
        </div>
      )}

      {/* Phone: one day at a time, the single-day table turned upright: one row per period, so it never slides. */}
      <div className="space-y-2 md:hidden">
        <div className="flex items-center justify-between gap-2">
          {dates.length > 1 && (
            <Button type="button" variant="outline" size="icon" aria-label="Previous day" disabled={dayAt === 0} onClick={() => goToDay(dayAt - 1)}>
              <ChevronLeft className="size-4" />
            </Button>
          )}
          <p className="min-w-0 flex-1 text-center text-sm font-medium tabular-nums">
            {day && `${weekday(day)} ${dmy(day)}`}
            {dates.length > 1 && <span className="block text-xs font-normal text-muted-foreground">Day {dayAt + 1} of {dates.length} · {dayPeriods.filter((p) => picks[keyOf(p)]).length} of {dayPeriods.length} covered</span>}
          </p>
          {dates.length > 1 && (
            <Button type="button" variant="outline" size="icon" aria-label="Next day" disabled={dayAt >= dates.length - 1} onClick={() => goToDay(dayAt + 1)}>
              <ChevronRight className="size-4" />
            </Button>
          )}
        </div>
        <div className="rounded-md border">
          <table className="w-full table-fixed border-collapse text-sm">
            <thead>
              <tr className="bg-muted">
                <th scope="col" className="w-28 border-b px-3 py-2 text-left text-xs font-medium text-muted-foreground">Period</th>
                <th scope="col" className="border-b border-l px-3 py-2 text-left text-xs font-medium text-muted-foreground">Class</th>
              </tr>
            </thead>
            <tbody>
              {dayPeriods.map((p) => (
                <tr key={keyOf(p)} className="border-b last:border-b-0">
                  <th scope="row" className="border-r px-3 py-2 text-left align-top">
                    <span className="block text-sm font-medium">Period {p.periodNumber}</span>
                    {p.startTime && p.endTime && <span className="block text-xs font-normal tabular-nums text-muted-foreground">{formatTime12h(p.startTime)} - {formatTime12h(p.endTime)}</span>}
                  </th>
                  <td className="p-1 align-top">{slotButton(p)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Timetable grid (md and up): scrolls inside its own box, the day column stays in view. */}
      <div className="hidden overflow-x-auto rounded-md border md:block">
        {table(rows, columns, "min-w-max")}
      </div>

      {selectedPeriod && (
        <section className="space-y-3 rounded-md border bg-muted p-4" aria-label="Substitute for the selected class">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="break-words text-base font-medium">
                {selectedPeriod.subjectCode || selectedPeriod.subjectName}
                {selectedPeriod.sectionName && <span className="font-normal text-muted-foreground"> · {selectedPeriod.sectionName}</span>}
              </h3>
              <p className="text-xs tabular-nums text-muted-foreground">
                {[`${weekday(selectedPeriod.date)} ${dmy(selectedPeriod.date)}`, `Period ${selectedPeriod.periodNumber}`,
                  selectedPeriod.startTime && selectedPeriod.endTime ? `${formatTime12h(selectedPeriod.startTime)} - ${formatTime12h(selectedPeriod.endTime)}` : null,
                  [selectedPeriod.courseCode, toRoman(selectedPeriod.year), selectedPeriod.semester ? toRoman(semesterOfYear(selectedPeriod.semester)) : null].filter(Boolean).join(" ") || null].filter(Boolean).join(" · ")}
              </p>
              {selectedPeriod.takenFrom && <p className="text-xs text-amber-800">Handed over to you by {selectedPeriod.takenFrom.facultyName}.</p>}
            </div>
            {nextOpen && (
              <Button type="button" variant="outline" size="sm" onClick={() => select(nextOpen)}>
                Next Class Without Substitute
              </Button>
            )}
          </div>

          {pool.length === 0 ? (
            <p className="text-sm text-muted-foreground">No faculty are free in this period. Ask your HOD to arrange it.</p>
          ) : (
            <>
              <div className="min-w-0 space-y-1 sm:max-w-md">
                <p className="text-xs font-medium text-muted-foreground">Faculty From</p>
                <Select key={selectedKey} value={scope ?? ""} onValueChange={(v) => { setChosenScope(v as Scope); setSearch(""); setDepartment(""); }}>
                  <SelectTrigger aria-label="Faculty From"><SelectValue placeholder="Select section or department" /></SelectTrigger>
                  <SelectContent>
                    {scopes.map((o) => <SelectItem key={o.key} value={o.key}>{o.title} ({o.list.length} free)</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {scope && (
              <>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-0 w-full space-y-1 sm:w-auto sm:max-w-xs sm:flex-1">
                  <p className="text-xs font-medium text-muted-foreground">Search</p>
                  <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={scope === "ALL" ? "Name or department" : "Name"} />
                </div>
                {scope === "ALL" && departments.length > 1 && (
                  <div className="min-w-0 w-full space-y-1 sm:w-72">
                    <p className="text-xs font-medium text-muted-foreground">Department</p>
                    <Select value={department || "ALL"} onValueChange={(v) => setDepartment(v === "ALL" ? "" : v)}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">All Departments</SelectItem>
                        {departments.map((d) => <SelectItem key={d} value={d}>{d}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              <ul className="max-h-72 divide-y overflow-y-auto rounded-md border bg-card" role="radiogroup" aria-label="Substitute">
                {shown.length === 0 && (
                  <li className="px-3 py-3 text-sm text-muted-foreground">
                    {q ? "No match." : scope === "SECTION" ? "No one from this section is free." : "No one from your department is free."}
                  </li>
                )}
                {shown.map((c) => {
                  const on = c.facultyId === pickedId;
                  return (
                    <li key={c.facultyId}>
                      <button type="button" role="radio" aria-checked={on} onClick={() => onPick(keyOf(selectedPeriod), c.facultyId)}
                        className={cn("flex w-full items-center gap-3 px-3 py-2 text-left transition-colors", on ? "bg-primary/10" : "hover:bg-muted")}>
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-medium" aria-hidden>
                          {c.facultyName.trim().charAt(0).toUpperCase()}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{c.facultyName}</span>
                          <span className="block truncate text-xs text-muted-foreground">{[c.facultyDepartment, c.ownSubject ? `Teaches ${c.ownSubject} here` : null].filter(Boolean).join(" · ")}</span>
                        </span>
                        <Check className={cn("size-4 shrink-0 text-primary", on ? "opacity-100" : "opacity-0")} aria-hidden />
                      </button>
                    </li>
                  );
                })}
              </ul>
              </>
              )}
              {picked && <p className="text-xs text-muted-foreground">{picked.facultyName}: {consequence(selectedPeriod, picked)}</p>}
            </>
          )}
        </section>
      )}
    </div>
  );
}
