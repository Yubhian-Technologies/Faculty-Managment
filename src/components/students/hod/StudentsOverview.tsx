"use client";

import { cachedFetch } from "@/lib/client/cachedFetch";
import { DownloadProfileButton } from "@/components/studentProfile/DownloadProfileButton";
import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CalendarCheck2, ChevronRight, Download, FileSpreadsheet, GraduationCap, LayoutGrid, Tags } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatShortCourseName, toRoman } from "@/lib/academic/format";
import { ADMISSION_CATEGORIES, admissionCategoryLabel, semesterOfYear } from "@/lib/students/principalView";

// HOD Students page overview (GET /api/college/hod/students-overview): number cards, one card per section, quick
// filters and - for a picked filter or section - its own focused list. A click on a card scrolls down to the list it
// stands for, on the same page. The per-student figures (today, semester %,
// mentor, mobile) also feed the main table's columns (onData). A row opens StudentQuickPanel.

export interface OverviewStudent { r: string; n: string; s: string; /** undefined = not known here (the line is left out). */ t?: "P" | "A" | "OD" | null; p: number | null; m: string | null; mob: string; adm: string; g: string; /** true = hosteller, false = day scholar, null = not recorded. */ h?: boolean | null; /** Year of study (0 = unknown). */ y?: number; /** An approved permission covers today. */ pm?: boolean; /** The periods it covers ("All day" / "Periods 5, 6, 7"). */ pp?: string; /** Section key (department|year|section; "" = none) - section cards match on it. */ k?: string }
interface OverviewSection { key: string; name: string; department: string; year: number; strength: number; mentored: number; todayPct: number | null; semesterPct: number | null; below: number; below65: number; semester: number | null; courseName: string; incharge: string }
interface Overview {
  kpis: { total: number; boys: number; girls: number; admission: Record<string, number>; below75: number; below65: number; absentToday: number; onDutyToday: number; presentToday: number; permissionToday: number; absentWithoutPermissionToday: number; noMobile: number; noMentor: number; noSection: number };
  sections: OverviewSection[];
  students: Record<string, OverviewStudent>;
  order: string[];
}

// Branch colours for the section cards: a left bar, a light tint and the branch name in the same hue (fixed order).
const BRANCH_TONES = [
  { card: "border-l-blue-500 bg-card", text: "text-blue-700 dark:text-blue-300" },
  { card: "border-l-emerald-500 bg-card", text: "text-emerald-700 dark:text-emerald-300" },
  { card: "border-l-violet-500 bg-card", text: "text-violet-700 dark:text-violet-300" },
  { card: "border-l-amber-500 bg-card", text: "text-amber-700 dark:text-amber-300" },
  { card: "border-l-cyan-500 bg-card", text: "text-cyan-700 dark:text-cyan-300" },
  { card: "border-l-rose-500 bg-card", text: "text-rose-700 dark:text-rose-300" },
  { card: "border-l-teal-500 bg-card", text: "text-teal-700 dark:text-teal-300" },
  { card: "border-l-orange-500 bg-card", text: "text-orange-700 dark:text-orange-300" },
];

type Chip = "low" | "low65" | "hostel" | "day" | "absent" | "present" | "permission" | "nosection" | `adm:${string}`;
const SHORT = 75;
const CRITICAL = 65;
/** Rows a card's list shows at first, and adds with each "Show more". */
const LIST_STEP = 50;
/** "I - A": year in roman, then the section. */
export const sectionText = (s: OverviewStudent) => (s.s ? [s.y ? toRoman(s.y) : "", s.s].filter(Boolean).join(" - ") : "");
const pctOf =(n: number, total: number) => (total ? `${((n / total) * 100).toFixed(1)}%` : "-");
const fmt = (p: number | null) => (p == null ? "-" : `${p.toFixed(1)}%`);

export function TodayMark({ t }: { t: OverviewStudent["t"] | undefined }) {
  if (t === "P") return <span className="inline-grid h-6 w-6 place-items-center rounded-md bg-emerald-50 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">P</span>;
  if (t === "A") return <span className="inline-grid h-6 w-6 place-items-center rounded-md bg-red-50 text-xs font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300">A</span>;
  if (t === "OD") return <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">OD</span>;
  return <span className="text-xs text-muted-foreground">Not yet</span>;
}
export function TodayStatus({ s }: { s: OverviewStudent | undefined }) {
  if (!s?.pm) return <TodayMark t={s?.t} />;
  return (
    <span className="flex items-center gap-1.5 whitespace-nowrap">
      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">Permission</span>
      {s.pp && <span className="text-xs text-muted-foreground">{s.pp}</span>}
      {s.t === "P" && <TodayMark t="P" />}
    </span>
  );
}
export const PctCell = ({ p }: { p: number | null | undefined }) =>
  p == null ? <span className="text-muted-foreground/60">-</span> : <span className={cn("font-semibold tabular-nums", p < SHORT && "text-red-600")}>{p.toFixed(1)}%</span>;
export const Missing = ({ children }: { children: React.ReactNode }) =>
  <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">{children}</span>;

/** Hover look of a card that opens a list, and its "View ..." line. Put `group` on the card. */
const CARD_HOVER = "group cursor-pointer hover:-translate-y-0.5 hover:border-primary hover:bg-primary/5 hover:shadow-sm";
function CardHint({ children }: { children: string }) {
  return (
    <span className="mt-auto flex items-center gap-0.5 self-end text-xs font-semibold text-muted-foreground/70 transition group-hover:text-primary group-hover:underline">
      {children}
      <ChevronRight aria-hidden className="h-3.5 w-3.5 transition group-hover:translate-x-0.5" />
    </span>
  );
}

function Kpi({ icon: Icon, label, value, sub, tone, onClick, active, hint, children }: {
  icon: typeof GraduationCap; label: string; value: React.ReactNode; sub?: React.ReactNode; tone?: "crit" | "warn"; onClick?: () => void; active?: boolean; hint?: string; children?: React.ReactNode;
}) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick}
      className={cn("flex flex-col gap-1.5 rounded-xl border bg-card p-4 text-left shadow-sm transition", onClick && CARD_HOVER, active && "border-primary bg-primary/5 ring-1 ring-primary")}>
      <span className="flex items-start justify-between gap-2 text-xs font-medium text-muted-foreground">
        <span className={cn(onClick && "group-hover:text-primary")}>{label}</span>
        <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-lg", tone === "crit" ? "bg-red-50 text-red-600 dark:bg-red-950/40" : tone === "warn" ? "bg-amber-50 text-amber-700 dark:bg-amber-950/40" : "bg-primary/10 text-primary")}><Icon className="h-3.5 w-3.5" /></span>
      </span>
      <span className={cn("text-2xl font-semibold tabular-nums", tone === "crit" && "text-red-600", tone === "warn" && "text-amber-700 dark:text-amber-400")}>{value}</span>
      {children}
      {sub && <span className="text-xs text-muted-foreground">{sub}</span>}
      {onClick && hint && <CardHint>{hint}</CardHint>}
    </button>
  );
}

/** A number card whose lines are each a filter: the card itself isn't clickable. */
function RowsKpi({ icon: Icon, label, tone, rows, picked, onPick, children }: {
  icon: typeof GraduationCap; label: string; tone?: "crit"; picked: Chip | null; onPick: (c: Chip) => void; children?: React.ReactNode;
  rows: { chip: Chip; label: string; value: React.ReactNode; color?: string }[];
}) {
  return (
    <div className="flex flex-col gap-1.5 rounded-xl border bg-card p-4 shadow-sm">
      <span className="flex items-start justify-between gap-2 text-xs font-medium text-muted-foreground">
        <span>{label}</span>
        <span className={cn("grid h-7 w-7 shrink-0 place-items-center rounded-lg", tone === "crit" ? "bg-red-50 text-red-600 dark:bg-red-950/40" : "bg-primary/10 text-primary")}><Icon className="h-3.5 w-3.5" /></span>
      </span>
      {rows.map((r) => (
        <button key={r.chip} type="button" aria-pressed={picked === r.chip} onClick={() => onPick(r.chip)} title="Click to see this list"
          className={cn("group -mx-1.5 flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-transparent px-1.5 text-left transition hover:border-primary/40 hover:bg-primary/5 hover:shadow-sm", picked === r.chip && "border-primary bg-primary/5")}>
          <span className="text-xs font-medium text-muted-foreground group-hover:text-primary group-hover:underline">{r.label}</span>
          <span className="flex items-center gap-1">
            <span className={cn("text-lg font-semibold tabular-nums", r.color)}>{r.value}</span>
            <ChevronRight aria-hidden className={cn("h-3.5 w-3.5 shrink-0 transition group-hover:translate-x-0.5 group-hover:text-primary", picked === r.chip ? "text-primary" : "text-muted-foreground/50")} />
          </span>
        </button>
      ))}
      {children}
    </div>
  );
}

function Bar({ parts }: { parts: { n: number; className: string }[] }) {
  const total = parts.reduce((a, p) => a + p.n, 0);
  if (!total) return null;
  return <span className="flex h-1.5 gap-0.5 overflow-hidden rounded-full bg-muted">{parts.filter((p) => p.n > 0).map((p, i) => <i key={i} className={cn("block h-full", p.className)} style={{ flex: p.n }} />)}</span>;
}

export function StudentsOverview({ query, reloadKey, onData, onFocusChange, onOpen, beforeList }: {
  /** The list's filter query (department / coreDepartment / course / year). */
  query: string;
  /** Changes on every Load / Refresh (the list's applied filters). */
  reloadKey: unknown;
  onData: (students: Record<string, OverviewStudent> | null) => void;
  onFocusChange: (active: boolean) => void;
  onOpen: (studentId: string) => void;
  /** Shown between the cards and the list a picked card opens. */
  beforeList?: React.ReactNode;
}) {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [chip, setChip] = useState<Chip | null>(null);
  const [section, setSection] = useState<string | null>(null);
  const [shown, setShown] = useState(LIST_STEP);
  // Set on each click that should bring a part of the page into view (a new object every time).
  const [scrollRequest, setScrollRequest] = useState<{ to: "list" | "sections" } | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sectionsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!scrollRequest) return;
    // A moment later: picking a card moves the page's filters above the list first.
    const timer = setTimeout(() => (scrollRequest.to === "list" ? listRef : sectionsRef).current?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    return () => clearTimeout(timer);
  }, [scrollRequest]);

  useEffect(() => {
    let live = true;
    cachedFetch(`/api/college/hod/students-overview?${query}`)
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error ?? "Unable to load the overview."); return j as Overview; })
      .then((j) => { if (live) { setError(""); setData(j); onData(j.students); } })
      .catch((e: Error) => { if (live) { setData(null); onData(null); setError(e.message); } });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, reloadKey]);
  useEffect(() => { onFocusChange(!!chip || !!section); }, [chip, section, onFocusChange]);

  const focused = useMemo(() => {
    if (!data || (!chip && !section)) return [];
    return data.order.filter((id) => {
      const s = data.students[id];
      if (!s) return false;
      if (section && (s.k ?? s.s) !== section) return false;
      switch (chip) {
        case "low": return s.p != null && s.p < SHORT;
        case "low65": return s.p != null && s.p < CRITICAL;
        case "hostel": return s.h === true;
        case "day": return s.h === false;
        case "absent": return s.t === "A" && !s.pm;
        case "present": return s.t === "P";
        case "permission": return s.pm === true;
        case "nosection": return !s.s;
        case null: return true;
        default: {
          if (!chip.startsWith("adm:")) return true;
          const category = admissionCategoryLabel(s.adm);
          const wanted = chip.slice(4);
          return wanted === "Others" ? !(ADMISSION_CATEGORIES as readonly string[]).includes(category) : category === wanted;
        }
      }
    });
  }, [data, chip, section]);

  if (error) return <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive">{error}</p>;
  if (!data) return <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">{Array.from({ length: 5 }, (_, i) => <div key={i} className="h-28 animate-pulse rounded-xl bg-muted" />)}</div>;

  const k = data.kpis;
  const adm = Object.entries(k.admission).sort((a, b) => b[1] - a[1]);
  // The five categories always, in order (spellings merged); every other type (or none) is counted as "Others".
  const catCounts = ADMISSION_CATEGORIES.map((c) => adm.reduce((n, [raw, count]) => n + (admissionCategoryLabel(raw) === c ? count : 0), 0));
  const otherAdm = k.total - catCounts.reduce((a, b) => a + b, 0);
  const admShown: [string, number][] = ADMISSION_CATEGORIES.map((c, i) => [c, catCounts[i]]);
  // What a row's "Today" reads in exports.
  const todayText = (s: OverviewStudent) => (s.pm ? `Permission${s.pp ? ` (${s.pp})` : ""}${s.t === "P" ? ", Present" : ""}` : s.t === "P" ? "Present" : s.t === "A" ? "Absent" : s.t === "OD" ? "On duty" : "Not yet");
  // One colour per branch (department), in the order the cards list them, so sections of a branch read as a group.
  const branchIndex = new Map<string, number>();
  for (const sec of data.sections) if (!branchIndex.has(sec.department)) branchIndex.set(sec.department, branchIndex.size);
  // The picked section card, named like the card: "II B.Tech CSE A" (export title).
  const pickedSection = section ? data.sections.find((x) => x.key === section) : undefined;
  const sectionLabel = pickedSection ? [toRoman(pickedSection.year), pickedSection.department, pickedSection.name].filter(Boolean).join(" ") : section ?? "";
  // Exports exactly the rows the picked filter / section shows.
  async function exportFocused(kind: "xlsx" | "pdf") {
    const chipLabel = chip ? (chip.startsWith("adm:") ? chip.slice(4) : (chips.find(([c]) => c === chip)?.[1] ?? "")) : "";
    const { downloadTableXlsx, downloadTablePdf } = await import("@/lib/attendance/tableExport");
    const label = [chipLabel, section ? `Section ${sectionLabel}` : ""].filter(Boolean).join(" · ") || "Students";
    const rows = focused.map((id, i) => {
      const s = data!.students[id];
      return [i + 1, s.r || "-", s.n, sectionText(s) || "Unassigned", todayText(s),
        s.p == null ? "-" : `${s.p.toFixed(1)}%`, s.m ?? "Not assigned", s.mob || "Missing"];
    });
    const spec = { title: `Students - ${label}`, subtitle: `${rows.length} student${rows.length === 1 ? "" : "s"}`, headers: ["S.No", "Regd. No", "Name", "Section", "Today", "Attendance", "Counsellor", "Mobile"], rows };
    const name = `Students_${label.replace(/[^A-Za-z0-9]+/g, "_")}`;
    await (kind === "xlsx" ? downloadTableXlsx(spec, name) : downloadTablePdf(spec, name));
  }
  // Each card shows exactly what it counts, so a top card drops a picked section and a section card drops a picked
  // figure. A second click on the same card goes back to the full list.
  const toggle = (c: Chip) => {
    setShown(LIST_STEP);
    setSection(null);
    setChip(chip === c ? null : c);
    if (chip !== c) setScrollRequest({ to: "list" });
  };
  const toggleSection = (key: string) => {
    setShown(LIST_STEP);
    setChip(null);
    setSection(section === key ? null : key);
    if (section !== key) setScrollRequest({ to: "list" });
  };
  // Total Students is the page's own (paged) list, unfiltered by the cards.
  const showAll = () => {
    setChip(null);
    setSection(null);
    setScrollRequest({ to: "list" });
  };
  // Labels for the filters the cards can still pick (used in export titles).
  const chips: [Chip, string][] = [["low", `Below ${SHORT}%`], ["low65", `Below ${CRITICAL}%`], ["present", "Present Today"], ["absent", "Absent Today"], ["permission", "Permissions Today"]];
  const withShare = (n: number) => <>{n}{k.total > 0 && <span className="ml-1 text-xs font-medium text-muted-foreground">({pctOf(n, k.total)})</span>}</>;

  return (
    <div className="space-y-4">
      <section aria-label="Key numbers" className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <Kpi icon={GraduationCap} label="Total Students" value={k.total} sub={`${k.boys} boys · ${k.girls} girls`} onClick={showAll} hint="View list">
          <Bar parts={[{ n: k.boys, className: "bg-primary" }, { n: k.girls, className: "bg-pink-400" }]} />
        </Kpi>
        <Kpi icon={LayoutGrid} label="Sections" value={data.sections.length} sub={data.sections.length ? undefined : "None yet"}
          onClick={data.sections.length ? () => setScrollRequest({ to: "sections" }) : undefined} hint="View sections" />
        <RowsKpi icon={Tags} label="Admission Type" picked={chip} onPick={toggle}
          rows={[...admShown, ...(otherAdm > 0 ? [["Others", otherAdm] as [string, number]] : [])].map(([a, n]) => ({ chip: `adm:${a}` as Chip, label: a, value: n }))}>
          <Bar parts={admShown.map(([, n], i) => ({ n, className: ["bg-primary", "bg-amber-500", "bg-emerald-500", "bg-sky-500", "bg-violet-500"][i] }))} />
        </RowsKpi>
        <RowsKpi icon={AlertTriangle} tone="crit" label="Student Attendance" picked={chip} onPick={toggle}
          rows={[
            { chip: "low", label: `Below ${SHORT}%`, value: withShare(k.below75), color: "text-red-600" },
            { chip: "low65", label: `Below ${CRITICAL}%`, value: withShare(k.below65), color: "text-red-600" },
          ]} />
        <RowsKpi icon={CalendarCheck2} label="Today's Attendance" picked={chip} onPick={toggle}
          rows={[
            { chip: "present", label: "Present", value: k.presentToday, color: "text-emerald-600" },
            { chip: "absent", label: "Absent", value: k.absentWithoutPermissionToday, color: "text-red-600" },
            { chip: "permission", label: "Permissions", value: k.permissionToday, color: "text-primary" },
          ]} />
      </section>

      {data.sections.length > 0 && (
        <section ref={sectionsRef} aria-label="Sections" className="scroll-mt-20 grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(270px,1fr))]">
          {data.sections.map((s) => {
            const tone = BRANCH_TONES[branchIndex.get(s.department)! % BRANCH_TONES.length];
            const course = formatShortCourseName(s.courseName);
            // Stored semesters may run across the course (III year = 5 / 6); shown as I / II of that year.
            const title = [toRoman(s.year), course, s.semester ? `${toRoman(semesterOfYear(s.semester))} Sem.` : "", s.name].filter(Boolean).join(" ");
            return (
            <button key={s.key} type="button" onClick={() => toggleSection(s.key)}
              className={cn("flex flex-col gap-2 rounded-xl border border-l-4 p-3.5 text-left shadow-sm transition", tone.card, CARD_HOVER, section === s.key && "border-primary bg-primary/5 ring-1 ring-primary")}>
              <span className={cn("font-semibold", tone.text)}>{title}</span>
              <span className="-mt-1 text-xs text-muted-foreground">Number of students : <b className="text-foreground">{s.strength}</b></span>
              <span className="grid grid-cols-4 gap-1 text-xs text-muted-foreground">
                <span>Today<b className="block text-sm text-foreground tabular-nums">{fmt(s.todayPct)}</b></span>
                <span>Semester<b className={cn("block text-sm tabular-nums", s.semesterPct != null && s.semesterPct < SHORT ? "text-red-600" : "text-foreground")}>{fmt(s.semesterPct)}</b></span>
                <span>&lt;{SHORT}<b className={cn("block text-sm tabular-nums", s.below ? "text-red-600" : "text-foreground")}>{s.below} <i className="text-xs font-normal not-italic">({pctOf(s.below, s.strength)})</i></b></span>
                <span>&lt;{CRITICAL}<b className={cn("block text-sm tabular-nums", s.below65 ? "text-red-600" : "text-foreground")}>{s.below65} <i className="text-xs font-normal not-italic">({pctOf(s.below65, s.strength)})</i></b></span>
              </span>
              <span className="text-xs text-muted-foreground">{s.incharge ? `Class in-charge: ${s.incharge}` : "No class in-charge set"} · Counsellors allocated for {s.mentored} of {s.strength}</span>
              <CardHint>View students</CardHint>
            </button>
            );
          })}
        </section>
      )}

      {/* Where a card's click scrolls to: the focused list below, or - with none picked - the page's list after it. */}
      <div ref={listRef} className={cn("scroll-mt-20", chip || section || beforeList ? "space-y-4" : "!mt-0")}>
      {beforeList}

      {(chip || section) && (
        <div className="overflow-hidden rounded-lg border">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50"><tr>{["Regd. No", "Name", "Section", "Today", "Attendance", "Counsellor", "Mobile"].map((h) => <th key={h} className="whitespace-nowrap px-4 py-3 text-left font-medium text-muted-foreground">{h}</th>)}</tr></thead>
              <tbody className="divide-y">
                {focused.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">No students match this filter.</td></tr>
                ) : focused.slice(0, shown).map((id) => {
                  const s = data.students[id];
                  return (
                    <tr key={id} tabIndex={0} role="button" onClick={() => onOpen(id)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(id); }}
                      className="cursor-pointer bg-background hover:bg-muted/30">
                      <td className="whitespace-nowrap px-4 py-2.5 font-medium">{s.r || "-"}</td>
                      <td className="px-4 py-2.5">{s.n}</td>
                      <td className="whitespace-nowrap px-4 py-2.5">{sectionText(s) || <Missing>Unassigned</Missing>}</td>
                      <td className="px-4 py-2.5">
                        {s.pm ? (
                          // A part-day permission student may also be present in other periods - show both.
                          <span className="flex items-center gap-1.5 whitespace-nowrap">
                            <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">Permission</span>
                            {s.pp && <span className="text-xs text-muted-foreground">{s.pp}</span>}
                            {s.t === "P" && <TodayMark t="P" />}
                          </span>
                        ) : <TodayMark t={s.t} />}
                      </td>
                      <td className="px-4 py-2.5"><PctCell p={s.p} /></td>
                      <td className="whitespace-nowrap px-4 py-2.5">{s.m ?? <Missing>Not assigned</Missing>}</td>
                      <td className="px-4 py-2.5 tabular-nums">{s.mob || <Missing>Missing</Missing>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {focused.length > shown && (
            <div className="flex justify-center border-t py-2">
              <Button size="sm" variant="outline" onClick={() => setShown((n) => n + LIST_STEP)}>Show more</Button>
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t px-4 py-2">
            <p className="text-xs text-muted-foreground">{focused.length > shown ? `Showing ${shown} of ${focused.length} students` : `${focused.length} student${focused.length === 1 ? "" : "s"}`} · click the card again to go back to the full list</p>
            <div className="flex gap-1.5">
              <Button size="sm" variant="outline" className="h-7" disabled={!focused.length} onClick={() => void exportFocused("xlsx")}><FileSpreadsheet className="mr-1.5 h-3.5 w-3.5" />Excel</Button>
              <Button size="sm" variant="outline" className="h-7" disabled={!focused.length} onClick={() => void exportFocused("pdf")}><Download className="mr-1.5 h-3.5 w-3.5" />PDF</Button>
            </div>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}

interface SubjectRow { subjectId: string; subjectName: string; subjectCode: string; held: number; attend: number; percent: number }

/** A student at a glance: the overview's figures plus subject-wise attendance, with links to the full pages. */
export function StudentQuickPanel({ studentId, info, onClose, onOpenProfile, onOpenAttendance, onMove, showDownloadProfile }: {
  studentId: string | null;
  info: OverviewStudent | null;
  onClose: () => void;
  onOpenProfile: (id: string) => void;
  onOpenAttendance: (id: string) => void;
  /** Present when the student's row is on the page (Move Section needs the full row). */
  onMove?: () => void;
  /** The Student Profile PDF (HOD, Principal / VP, College Admin - the server re-checks). */
  showDownloadProfile?: boolean;
}) {
  const [subjects, setSubjects] = useState<SubjectRow[] | null>(null);
  const [total, setTotal] = useState<{ held: number; attend: number; percent: number } | null>(null);
  useEffect(() => {
    if (!studentId) return;
    let live = true;
    fetch(`/api/college/student-attendance-history?studentId=${encodeURIComponent(studentId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { subjects?: SubjectRow[]; total?: { held: number; attend: number; percent: number } } | null) => { if (live) { setSubjects(j?.subjects ?? []); setTotal(j?.total ?? null); } })
      .catch(() => { if (live) setSubjects([]); });
    return () => { live = false; };
  }, [studentId]);

  return (
    <Dialog open={!!studentId} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{info?.n ?? "Student"}</DialogTitle>
          <p className="text-sm text-muted-foreground">{info?.r || "No Regd. No"}{info?.s ? ` · ${info.s}` : ""}</p>
        </DialogHeader>
        {info && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-1.5">
              {info.p != null && <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", info.p < SHORT ? "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300" : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300")}>{info.p.toFixed(1)}% this semester</span>}
              {info.adm && <span className="rounded-full bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">{admissionCategoryLabel(info.adm) || info.adm}</span>}
              {info.g && <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-semibold">{info.g === "F" ? "Female" : "Male"}</span>}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5">
              {info.t !== undefined && <><dt className="text-muted-foreground">Today</dt><dd>{info.pm ? `On approved permission${info.pp ? ` (${info.pp})` : ""}${info.t === "P" ? ", present in other periods" : ""}` : info.t === "P" ? "Present" : info.t === "A" ? "Absent in every period so far" : info.t === "OD" ? "On duty" : "Not marked yet"}</dd></>}
              <dt className="text-muted-foreground">Counsellor</dt><dd>{info.m ?? "Not assigned"}</dd>
              <dt className="text-muted-foreground">Mobile</dt><dd className="tabular-nums">{info.mob || "Missing"}</dd>
            </dl>
            <div>
              <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Subject-wise attendance{total ? ` · ${total.attend}/${total.held} (${total.percent.toFixed(1)}%)` : ""}</p>
              {subjects === null ? <div className="h-16 animate-pulse rounded-lg bg-muted" /> : subjects.length === 0 ? <p className="text-xs text-muted-foreground">No attendance recorded yet.</p> : (
                <ul className="space-y-1.5">
                  {subjects.map((s) => (
                    <li key={s.subjectId} className="grid grid-cols-[minmax(0,1fr)_96px_52px] items-center gap-2 text-xs">
                      <span className="truncate" title={s.subjectName}>{s.subjectName}</span>
                      <span className="h-1.5 overflow-hidden rounded-full bg-muted"><i className={cn("block h-full", s.percent < SHORT ? "bg-red-500" : "bg-emerald-500")} style={{ width: `${Math.min(100, s.percent)}%` }} /></span>
                      <span className={cn("text-right font-semibold tabular-nums", s.percent < SHORT && "text-red-600")}>{s.percent.toFixed(0)}%</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => studentId && onOpenProfile(studentId)}>Open Full Profile</Button>
              <Button size="sm" variant="outline" onClick={() => studentId && onOpenAttendance(studentId)}>Attendance History</Button>
              {onMove && <Button size="sm" variant="outline" onClick={onMove}>Move Section</Button>}
              {showDownloadProfile && studentId && <DownloadProfileButton studentId={studentId} />}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
