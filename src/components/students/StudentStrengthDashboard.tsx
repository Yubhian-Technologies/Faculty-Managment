"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, LayoutGrid, Loader2, Printer, RefreshCw, Search, Table2, Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { toCSV, downloadCSV } from "@/lib/utils/csv";
import { romanYear, UNSET_LABELS } from "@/lib/students/strength/config";
import type { StrengthStudentItem } from "@/lib/students/strength/drilldown";
import { cellKey, columnTotal, compareYears, groupSections, sectionMatcher, yearTotal, type DeptSections } from "@/lib/students/strength/sectionPivot";
import {
  courseYearSummary,
  buildReport,
  describeFilters,
  describeScope,
  describeStatus,
  filterOptions,
  sanitizeFilters,
  totalFor,
  type CourseYearSummary,
  type ScopePart,
} from "@/lib/students/strength/query";
import { downloadStrengthXlsx, printStrengthReport, strengthCsvRows, type ExportContext } from "@/lib/students/strength/exporters";
import type { ProgramMatrix, SectionRow, StrengthFilters, StrengthPayload } from "@/lib/students/strength/types";

// The dashboard never counts anything itself beyond summing the aggregated
// cells the server built from the live student records
// (lib/students/strength). Every number - cards, tables, the answer, the
// print-out, the Excel file - is one of those sums, so changing a filter is
// instant and nothing here can drift from the student database.

const NONE = "__none__"; // Select values can't be "" - stands for the "not set" key.
const ALL = "__all__";
const toSel = (key: string | number | undefined) => (key === undefined ? ALL : key === "" ? NONE : String(key));
const fromSel = (v: string): string | undefined => (v === ALL ? undefined : v === NONE ? "" : v);
const fmt = (n: number) => n.toLocaleString("en-IN");

const REFRESH_AFTER_MS = 30_000;

type FetchResult = { ok: true; data: StrengthPayload } | { ok: false; error: string };

async function fetchStrength(): Promise<FetchResult> {
  try {
    const res = await fetch("/api/college/student-strength?fresh=1", { cache: "no-store" });
    const json = (await res.json()) as StrengthPayload & { error?: string };
    if (!res.ok) return { ok: false, error: json.error ?? "Unable to load enrolled students." };
    return { ok: true, data: json };
  } catch {
    return { ok: false, error: "Network error - try again" };
  }
}

export function StudentStrengthDashboard() {
  const [data, setData] = useState<StrengthPayload | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadedAt, setLoadedAt] = useState(0);

  const [filters, setFilters] = useState<StrengthFilters>({ status: "ENROLLED" });
  const [search, setSearch] = useState("");
  const [isExporting, setIsExporting] = useState(false);

  // Applies a fetch result. Only ever called from promise callbacks / event
  // handlers, never synchronously from an effect body.
  const apply = useCallback((res: FetchResult, background: boolean) => {
    if (res.ok) {
      setData(res.data);
      setError(null);
      setLoadedAt(Date.now());
    } else if (background) {
      toast({ variant: "destructive", title: res.error });
    } else {
      setError(res.error);
    }
    setIsLoading(false);
    setIsRefreshing(false);
  }, []);

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    apply(await fetchStrength(), true);
  }, [apply]);

  useEffect(() => {
    let cancelled = false;
    void fetchStrength().then((res) => {
      if (!cancelled) apply(res, false);
    });
    return () => {
      cancelled = true;
    };
  }, [apply]);

  // Counts are live, so pick up student changes made elsewhere as soon as the
  // administrator comes back to this tab.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - loadedAt > REFRESH_AFTER_MS) void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [refresh, loadedAt]);

  const cells = data?.cells;
  const meta = data?.meta;

  const options = useMemo(() => (cells && meta ? filterOptions(cells, meta, filters) : null), [cells, meta, filters]);
  // After a refresh a previously chosen section/department may no longer exist.
  const f = useMemo(() => (options ? sanitizeFilters(filters, options) : filters), [filters, options]);

  const report = useMemo(() => (cells && meta ? buildReport(cells, meta, f) : null), [cells, meta, f]);
  const answer = useMemo(() => (cells ? totalFor(cells, f) : 0), [cells, f]);
  // Each course with its years, for the answer card - read from the same report
  // logic (configured-but-empty courses included, as an exact 0).
  const courseYears = useMemo(
    () => (cells && meta ? courseYearSummary(buildReport(cells, meta, f, { includeEmptyDepartments: true }), meta) : []),
    [cells, meta, f]
  );

  function change(patch: Partial<StrengthFilters>) {
    if (!cells || !meta) return;
    const next = { ...f, ...patch };
    setFilters(sanitizeFilters(next, filterOptions(cells, meta, next)));
  }

  const ctx = useMemo<ExportContext | null>(() => {
    if (!data || !meta) return null;
    return {
      collegeName: data.collegeName || "College",
      session: data.session || "",
      selection: describeFilters(f, meta).replace(/^Whole college$/, data.scope === "department" ? "All students under your department" : "Whole college") + (data.scope === "department" ? " · Your department only" : ""),
      statusRule: describeStatus(f.status, meta),
      generatedAt: new Date(data.generatedAt),
    };
  }, [data, meta, f]);

  async function onExcel() {
    if (!report || !ctx) return;
    setIsExporting(true);
    try {
      await downloadStrengthXlsx(report, ctx, `enrolled-students-${ctx.session || "current"}.xlsx`);
    } catch {
      toast({ variant: "destructive", title: "Excel export failed" });
    } finally {
      setIsExporting(false);
    }
  }
  function onCsv() {
    if (!report || !ctx) return;
    downloadCSV(toCSV(strengthCsvRows(report)), `enrolled-students-sections-${ctx.session || "current"}.csv`);
  }
  function onPrint() {
    if (!report || !ctx) return;
    if (!printStrengthReport(report, ctx)) toast({ variant: "destructive", title: "Allow pop-ups to print the report" });
  }

  if (isLoading) {
    return (
      <div className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Calculating strength from student records…
      </div>
    );
  }
  if (error && !data) {
    return (
      <Card>
        <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
          <AlertTriangle className="h-6 w-6 text-destructive" />
          <p className="text-sm text-muted-foreground">{error}</p>
          <Button variant="outline" onClick={() => { setIsLoading(true); void fetchStrength().then((res) => apply(res, false)); }}>Try again</Button>
        </CardContent>
      </Card>
    );
  }
  if (!data || !meta || !cells || !options || !report || !ctx) return null;

  const hasStudents = data.health.totalRecords > 0;
  const scoped = data.scope === "department";
  const filtered = f.program !== undefined || f.branch !== undefined || f.year !== undefined || f.section !== undefined || f.batch !== undefined;
  const observedStatuses = new Set(cells.map((c) => c.status));
  const statusOptions = meta.statuses.filter((s) => s.countsInStrength || observedStatuses.has(s.key));

  const scopeParts = describeScope(f, meta);

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary">
              Current academic year: {data.session || "-"}
            </span>
            {data.scope === "department" && (
              <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">Only students belonging to your assigned department are accessible.</span>
            )}
          </div>
          <p className="text-xs text-muted-foreground">Updated {new Date(data.generatedAt).toLocaleTimeString("en-IN")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" onClick={() => void refresh()} disabled={isRefreshing}>
            <RefreshCw className={`mr-2 h-4 w-4 ${isRefreshing ? "animate-spin" : ""}`} />Refresh
          </Button>
          <Button variant="outline" size="sm" onClick={() => void onExcel()} disabled={isExporting || !hasStudents}>
            <FileSpreadsheet className="mr-2 h-4 w-4" />Excel
          </Button>
          <Button variant="outline" size="sm" onClick={onCsv} disabled={!hasStudents}>
            <Download className="mr-2 h-4 w-4" />CSV
          </Button>
          <Button variant="outline" size="sm" onClick={onPrint} disabled={!hasStudents}>
            <Printer className="mr-2 h-4 w-4" />Print
          </Button>
        </div>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
            <FilterSelect label="Course" value={toSel(f.program)} onChange={(v) => change({ program: fromSel(v) })} allLabel="All courses">
              {options.programs.map((p) => <SelectItem key={p.key || NONE} value={toSel(p.key)}>{p.label}</SelectItem>)}
            </FilterSelect>
            <FilterSelect label="Department" value={toSel(f.branch)} onChange={(v) => change({ branch: fromSel(v) })} allLabel="All departments">
              {options.branches.map((b) => (
                <SelectItem key={b.key || NONE} value={toSel(b.key)}>
                  {b.code && b.code !== b.label ? `${b.code} - ${b.label}` : b.label}
                </SelectItem>
              ))}
            </FilterSelect>
            <FilterSelect label="Year" value={toSel(f.year)} onChange={(v) => change({ year: v === ALL ? undefined : Number(v) })} allLabel="All years">
              {options.years.map((y) => <SelectItem key={y} value={String(y)}>{y ? `${romanYear(y)} Year` : "Year not set"}</SelectItem>)}
            </FilterSelect>
            <FilterSelect label="Section" value={toSel(f.section)} onChange={(v) => change({ section: fromSel(v) })} allLabel="All sections">
              {options.sections.map((s) => <SelectItem key={s.key || NONE} value={toSel(s.key)}>{s.key === "" ? UNSET_LABELS.section : s.label}</SelectItem>)}
            </FilterSelect>
            <FilterSelect label="Admission batch" value={toSel(f.batch)} onChange={(v) => change({ batch: fromSel(v) })} allLabel="All batches">
              {options.batches.map((b) => <SelectItem key={b.key} value={b.key}>{b.label}</SelectItem>)}
            </FilterSelect>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">Student status</label>
              <Select value={f.status} onValueChange={(v) => change({ status: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ENROLLED">Enrolled students</SelectItem>
                  <SelectItem value="ALL">All students (every status)</SelectItem>
                  {statusOptions.map((s) => <SelectItem key={s.key} value={s.key}>{s.label} only</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span />

            {(filtered || f.status !== "ENROLLED") && (
              <Button variant="ghost" size="sm" className="h-7" onClick={() => setFilters({ status: "ENROLLED" })}>Reset filters</Button>
            )}
          </div>
        </CardContent>
      </Card>

      {!hasStudents ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-2 py-14 text-center">
            <Users className="h-7 w-7 text-muted-foreground" />
            <p className="text-sm font-medium">No students yet</p>
            <p className="text-xs text-muted-foreground">Strength appears here as soon as students are added or imported.</p>
          </CardContent>
        </Card>
      ) : (
        <>
          {/* The answer */}
          <Card className="border-primary/30 bg-primary/5">
            <CardContent className="space-y-4 p-5">
              <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div>
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{filtered ? "Exact count for your selection" : scoped ? "Total students strength" : "Enrolled students"}</p>
                  <p className="mt-1 text-5xl font-bold tabular-nums text-primary" data-testid="strength-answer">{fmt(answer)}</p>
                  {f.status !== "ENROLLED" && <p className="mt-1 text-xs text-muted-foreground">{describeStatus(f.status, meta)}</p>}
                </div>
                <ScopeChips parts={scopeParts} scoped={scoped} />
              </div>
              {courseYears.length > 0 && (
                <div className="border-t border-primary/20 pt-3">
                  <CourseYearList courses={courseYears} onPick={(patch) => change(patch)} />
                </div>
              )}
            </CardContent>
          </Card>

          {/* Department x Year */}
          <div className="space-y-3">
            <SectionHeading icon={Table2} title="Student Details: Department and Year-Wise" />
            {scoped && (
              <p className="text-xs text-muted-foreground">Only students assigned to your responsibility are included. For example, if you teach a common first-year branch, only its first-year students are counted; students from subsequent years are managed by the respective branch HODs.</p>
            )}
            {report.matrices.length === 0 ? (
              <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">0 students match this selection.</CardContent></Card>
            ) : (
              report.matrices.map((m) => (
                <MatrixTable
                  key={m.program || NONE}
                  matrix={m}
                  activeBranch={f.branch}
                  activeYear={f.year}
                  onPickBranch={(branch) => change({ program: m.program, branch, year: undefined, section: undefined })}
                  onPickCell={(branch, year) => change({ program: m.program, branch, year, section: undefined })}
                />
              ))
            )}
            <div className="flex items-center justify-between rounded-lg border-2 border-primary/40 bg-primary/5 px-4 py-2.5">
              <span className="text-sm font-bold tracking-wide">{filtered ? "TOTAL FOR SELECTION" : scoped ? "TOTAL - YOUR DEPARTMENT" : "OVERALL STRENGTH"}</span>
              <span className="text-xl font-bold tabular-nums text-primary">{fmt(report.total)}</span>
            </div>
          </div>

          {/* Section-wise */}
          <SectionBreakdown
            rows={report.sections}
            total={report.total}
            search={search}
            onSearch={setSearch}
            filters={f}
          />

          {/* Data checks */}
          <DataChecks health={data.health} />
        </>
      )}
    </div>
  );
}

// ─── Pieces ─────────────────────────────────────────────────────────────────

function FilterSelect({
  label, value, onChange, allLabel, children,
}: { label: string; value: string; onChange: (v: string) => void; allLabel: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-xs font-medium text-muted-foreground">{label}</label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{allLabel}</SelectItem>
          {children}
        </SelectContent>
      </Select>
    </div>
  );
}

/** What the number covers, one dimension at a time ("Course: All courses", "Department: IT", ...). */
function ScopeChips({ parts, scoped }: { parts: ScopePart[]; scoped: boolean }) {
  return (
    <div className="flex flex-wrap gap-1.5 md:max-w-xl md:justify-end" data-testid="strength-scope">
      {parts.map((p) => (
        <span
          key={p.label}
          className={`rounded-full border px-2.5 py-1 text-xs ${p.all ? "bg-background text-muted-foreground" : "border-primary/40 bg-primary/10 font-medium text-primary"}`}
        >
          <span className="opacity-70">{p.label}:</span> {p.value}
        </span>
      ))}
      {scoped && <span className="rounded-full border bg-background px-2.5 py-1 text-xs text-muted-foreground">Your department only</span>}
    </div>
  );
}

/**
 * Each course, one after another, with its total and its year-wise counts -
 * nothing finer (no departments, no sections; those live in the tables below).
 * Course names and year chips filter to themselves when clicked.
 */
function CourseYearList({ courses, onPick }: { courses: CourseYearSummary[]; onPick: (patch: Partial<StrengthFilters>) => void }) {
  return (
    <ul className="divide-y divide-primary/15" data-testid="strength-courses">
      {courses.map((c) => (
        <li key={c.key || NONE} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-2" data-testid="strength-course">
          <button
            type="button"
            title={`Filter to ${c.label}`}
            onClick={() => onPick({ program: c.key })}
            className={`flex min-w-[15rem] items-baseline gap-2 text-left hover:underline ${c.count === 0 ? "opacity-50" : ""}`}
          >
            <span className="text-sm font-bold">{c.label}</span>
            <span className="text-lg font-bold tabular-nums text-primary" data-testid="strength-course-count">{fmt(c.count)}</span>
          </button>
          <div className="flex flex-wrap gap-1.5">
            {c.years.map((y) => (
              <button
                key={y.year}
                type="button"
                title={`Filter to ${c.label} · ${y.label}`}
                onClick={() => onPick({ program: c.key, year: y.year })}
                className={`flex items-baseline gap-1.5 rounded-lg border bg-background px-2.5 py-1 transition-colors hover:border-primary hover:bg-primary/5 ${y.count === 0 ? "opacity-50" : ""}`}
              >
                <span className="text-xs text-muted-foreground">{y.label}</span>
                <span className="text-sm font-semibold tabular-nums">{fmt(y.count)}</span>
              </button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  );
}

function MatrixTable({
  matrix, activeBranch, activeYear, onPickBranch, onPickCell,
}: {
  matrix: ProgramMatrix;
  activeBranch: string | undefined;
  activeYear: number | undefined;
  onPickBranch: (branch: string) => void;
  onPickCell: (branch: string, year: number) => void;
}) {
  return (
    <div className="w-fit max-w-full overflow-hidden rounded-lg border bg-card">
      <div className="border-b bg-muted/50 px-4 py-2 text-center text-sm font-bold tracking-wide">{matrix.label.toUpperCase()}</div>
      <div className="overflow-x-auto">
        <table className="table-fixed border-collapse text-sm" style={{ width: `${3.5 + 27 + 6 + 5 * matrix.years.length + 6}rem` }}>
          <thead>
            <tr className="bg-muted/30 text-xs uppercase text-muted-foreground">
              <th className="w-14 border-b border-r px-3 py-2 text-center font-semibold">S.NO</th>
              <th className="w-[27rem] border-b border-r px-3 py-2 text-left font-semibold">Branch</th>
              <th className="w-24 border-b border-r px-3 py-2 text-left font-semibold">Code</th>
              {matrix.years.map((y) => <th key={y} className="w-20 border-b border-r px-3 py-2 text-center font-semibold">{romanYear(y)}</th>)}
              <th className="w-24 border-b px-3 py-2 text-center font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {matrix.rows.map((r, i) => (
              <tr key={r.branch || NONE} className={`hover:bg-muted/30 ${activeBranch === r.branch ? "bg-primary/5" : ""}`}>
                <td className="border-b border-r px-3 py-1.5 text-center text-muted-foreground">{i + 1}</td>
                <td className="border-b border-r px-3 py-1.5">
                  <button type="button" className="text-left hover:underline" onClick={() => onPickBranch(r.branch)} title="Filter to this department">
                    <span className="font-semibold">{r.label}</span>
                  </button>
                </td>
                <td className="border-b border-r px-3 py-1.5 font-semibold">{r.code || "-"}</td>
                {matrix.years.map((y) => (
                  <td key={y} className={`border-b border-r px-3 py-1.5 text-center tabular-nums ${activeBranch === r.branch && activeYear === y ? "bg-primary/10 font-semibold" : ""}`}>
                    <button
                      type="button"
                      onClick={() => onPickCell(r.branch, y)}
                      className={`w-full hover:underline ${(r.byYear[y] ?? 0) === 0 ? "text-muted-foreground/60" : ""}`}
                      title="Filter to this department and year"
                    >
                      {fmt(r.byYear[y] ?? 0)}
                    </button>
                  </td>
                ))}
                <td className="border-b px-3 py-1.5 text-center font-semibold tabular-nums">{fmt(r.total)}</td>
              </tr>
            ))}
            {matrix.rows.length === 0 && (
              <tr><td colSpan={matrix.years.length + 4} className="px-3 py-5 text-center text-muted-foreground">0 students</td></tr>
            )}
            <tr className="bg-muted/40 font-bold">
              <td colSpan={3} className="border-r px-3 py-2 text-center">TOTAL</td>
              {matrix.years.map((y) => <td key={y} className="border-r px-3 py-2 text-center tabular-nums">{fmt(matrix.byYear[y] ?? 0)}</td>)}
              <td className="px-3 py-2 text-center tabular-nums">{fmt(matrix.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}

interface SectionDrilldownTarget {
  title: string;
  subtitle: string;
  program: string;
  branch: string;
  year?: number;
  unplaced: boolean;
  sectionNames?: string[];
}

/** Section-wise strength, condensed: one small Year x Section table per department. */
function SectionBreakdown({
  rows, total, search, onSearch, filters,
}: { rows: SectionRow[]; total: number; search: string; onSearch: (v: string) => void; filters: StrengthFilters }) {
  const q = search.trim();
  const match = q ? sectionMatcher(rows, q) : undefined;
  const courses = groupSections(rows, { includeEmpty: true, match });
  const sectionTotal = rows.reduce((n, r) => n + r.count, 0);
  const visibleTotal = match ? rows.filter(match).reduce((n, r) => n + r.count, 0) : sectionTotal;
  const detainedAwaitingPlacement = !match && filters.section === undefined ? Math.max(0, total - sectionTotal) : 0;

  const [drill, setDrill] = useState<SectionDrilldownTarget | null>(null);
  const [drillStudents, setDrillStudents] = useState<StrengthStudentItem[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);
  const [drillError, setDrillError] = useState<string | null>(null);

  async function openDrilldown(target: SectionDrilldownTarget) {
    setDrill(target);
    setDrillStudents([]);
    setDrillError(null);
    setDrillLoading(true);
    try {
      const sp = new URLSearchParams();
      sp.set("program", target.program);
      sp.set("branch", target.branch);
      if (target.year !== undefined) sp.set("year", String(target.year));
      if (target.unplaced) sp.set("unplaced", "1");
      else if (target.sectionNames?.length) {
        for (const n of target.sectionNames) sp.append("section", n);
      }
      sp.set("status", filters.status);
      if (filters.batch !== undefined) sp.set("batch", filters.batch);
      const res = await fetch(`/api/college/student-strength/students?${sp.toString()}`, { cache: "no-store" });
      const json = (await res.json()) as { students?: StrengthStudentItem[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load students");
      setDrillStudents(json.students ?? []);
    } catch (err) {
      setDrillError(err instanceof Error ? err.message : "Unable to load students");
    } finally {
      setDrillLoading(false);
    }
  }

  return (
    <div className="space-y-3">
      <SectionHeading icon={LayoutGrid} title="Student Details: Department-Year-Section-Wise">
        <div className="relative w-full sm:w-72">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={search} onChange={(e) => onSearch(e.target.value)} placeholder="Search: CSE, CSE A, II year" aria-label="Search department, year or section" className="h-9 bg-background pl-9" />
        </div>
      </SectionHeading>
      {courses.length === 0 && (
        <Card><CardContent className="py-6 text-center text-sm text-muted-foreground">{q ? "No sections match your search." : "0 students match this selection."}</CardContent></Card>
      )}
      {courses.map((course) => (
        <div key={course.program || NONE} className="space-y-2">
          <h3 className="border-b pb-1 text-xs font-bold tracking-wide">{course.label.toUpperCase()}</h3>
          <div className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
            {course.multi.map((d) => (
              <DeptSectionTable
                key={d.branch || NONE}
                dept={d}
                onInspect={(target) => void openDrilldown({ ...target, program: course.program })}
              />
            ))}
            {course.single.length > 0 && (
              <SingleSectionTable
                depts={course.single}
                onInspect={(target) => void openDrilldown({ ...target, program: course.program })}
              />
            )}
          </div>
        </div>
      ))}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-4 py-2 text-sm font-bold">
        <span>
          {q ? "TOTAL (shown)" : "TOTAL"}
          {detainedAwaitingPlacement > 0 && (
            <span className="ml-2 text-xs font-normal text-muted-foreground">
              (+ {fmt(detainedAwaitingPlacement)} detained awaiting next-year placement = {fmt(total)} enrolled)
            </span>
          )}
        </span>
        <span className="tabular-nums">{fmt(visibleTotal)}</span>
      </div>

      <StrengthStudentsDialog
        open={!!drill}
        title={drill?.title ?? "Students"}
        subtitle={drill?.subtitle}
        students={drillStudents}
        loading={drillLoading}
        error={drillError}
        onClose={() => setDrill(null)}
      />
    </div>
  );
}

/** The student list opened from a count: Regd. No, name, course, department, year and section. */
function StrengthStudentsDialog({
  open, title, subtitle, students, loading, error, onClose,
}: { open: boolean; title: string; subtitle?: string; students: StrengthStudentItem[]; loading: boolean; error: string | null; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const shown = query
    ? students.filter((s) => s.rollNumber.toLowerCase().includes(query) || s.name.toLowerCase().includes(query) || s.department.toLowerCase().includes(query))
    : students;
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { setSearch(""); onClose(); } }}>
      <DialogContent className="flex max-h-[86vh] w-[calc(100vw-2rem)] flex-col gap-3 sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {subtitle && <DialogDescription>{subtitle}</DialogDescription>}
        </DialogHeader>
        {students.length > 8 && (
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search Regd. No, name, department..." className="h-9 pl-8" />
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-auto rounded-lg border">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading students…
            </div>
          ) : error ? (
            <p className="py-10 text-center text-sm text-destructive">{error}</p>
          ) : shown.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">No matching students found.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-[1] bg-muted text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">S.No</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Regd. No</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Name</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Course</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Department</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Year</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Section</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {shown.map((s, idx) => (
                  <tr key={s.id} className="hover:bg-muted/30">
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">{idx + 1}</td>
                    <td className="px-3 py-2 font-semibold tabular-nums whitespace-nowrap">{s.rollNumber || "-"}</td>
                    <td className="px-3 py-2">{s.name || "-"}</td>
                    <td className="px-3 py-2">{s.course || "-"}</td>
                    <td className="px-3 py-2">
                      <span>{s.department || "-"}</span>
                      {s.filedDepartment && <span className="block text-[11px] text-muted-foreground">Filed: {s.filedDepartment}</span>}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{s.year ? romanYear(s.year) : "-"}</td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {s.section || <span className="font-medium text-amber-700">No Section</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** The title band above each of the two reports. */
function SectionHeading({ icon: Icon, title, children }: { icon: React.ElementType; title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/20 border-l-4 border-l-primary bg-gradient-to-r from-primary/15 via-primary/5 to-transparent px-4 py-3 shadow-sm">
      <div className="flex min-w-0 items-center gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
          <Icon className="h-5 w-5" />
        </span>
        <h2 className="text-base font-bold tracking-tight sm:text-lg">{title}</h2>
      </div>
      {children}
    </div>
  );
}

const th = "px-3 py-1.5 text-right font-semibold";
const td = "px-3 py-1 text-right tabular-nums";
const noSection = <span className="text-muted-foreground/50">&ndash;</span>;

function SectionCard({ title, subtitle, total, children }: { title: string; subtitle?: string; total?: number; children: React.ReactNode }) {
  return (
    <div className="overflow-hidden rounded-lg border bg-card">
      <div className="flex items-baseline justify-between gap-3 border-b bg-muted/50 px-3 py-1.5">
        <p className="min-w-0 truncate text-sm" title={subtitle ? `${title} - ${subtitle}` : title}>
          <span className="font-bold">{title}</span>
          {subtitle && <span className="ml-2 text-xs text-muted-foreground">{subtitle}</span>}
        </p>
        {total !== undefined && <span className="text-sm font-bold tabular-nums text-primary">{fmt(total)}</span>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm [&_tbody_tr]:border-t [&_thead]:text-xs [&_thead]:uppercase [&_thead]:text-muted-foreground">
          {children}
        </table>
      </div>
    </div>
  );
}

/** Years as rows, sections as columns. Hovering a count shows the section's name as recorded; clicking opens the student list. */
function DeptSectionTable({
  dept, onInspect,
}: {
  dept: DeptSections;
  onInspect: (target: Omit<SectionDrilldownTarget, "program">) => void;
}) {
  const deptTitle = dept.code && dept.code !== dept.label ? `${dept.code} (${dept.label})` : dept.label;
  return (
    <SectionCard title={dept.code || dept.label} subtitle={dept.code && dept.code !== dept.label ? dept.label : undefined} total={dept.total}>
      <thead>
        <tr>
          <th className="px-3 py-1.5 text-left font-semibold">Year</th>
          {dept.columns.map((c) => <th key={c.key || NONE} className={`${th} ${c.unplaced ? "text-amber-700" : ""}`}>{c.label}</th>)}
          <th className={th}>Total</th>
        </tr>
      </thead>
      <tbody>
        {dept.years.map((y) => (
          <tr key={y} className="hover:bg-muted/30">
            <td className="px-3 py-1">{y ? romanYear(y) : "-"}</td>
            {dept.columns.map((c) => {
              const cell = dept.cells.get(cellKey(y, c.key));
              const yrLabel = y ? `${romanYear(y)} Year` : "Year not set";
              return (
                <td key={c.key || NONE} className={td} title={cell && !c.unplaced ? `Section ${cell.names.join(", ")}` : undefined}>
                  {cell && cell.count > 0 ? (
                    <button
                      type="button"
                      onClick={() => onInspect({
                        title: `${deptTitle} · ${yrLabel} · ${c.unplaced ? "No Section" : `Section ${cell.names.join(", ")}`}`,
                        subtitle: `${fmt(cell.count)} student${cell.count === 1 ? "" : "s"}`,
                        branch: dept.branch,
                        year: y,
                        unplaced: c.unplaced,
                        sectionNames: c.unplaced ? undefined : cell.names,
                      })}
                      className={
                        c.unplaced
                          ? "cursor-pointer font-semibold text-amber-700 underline decoration-dotted underline-offset-2 hover:text-amber-900 hover:decoration-solid"
                          : "cursor-pointer underline-offset-2 hover:text-primary hover:underline"
                      }
                    >
                      {fmt(cell.count)}
                    </button>
                  ) : cell ? fmt(cell.count) : noSection}
                </td>
              );
            })}
            <td className={`${td} bg-muted/40 font-semibold`}>{fmt(yearTotal(dept, y))}</td>
          </tr>
        ))}
        <tr className="bg-muted/40 font-bold">
          <td className="px-3 py-1">Total</td>
          {dept.columns.map((c) => {
            const colTotal = columnTotal(dept, c.key);
            const allColNames = c.unplaced
              ? undefined
              : Array.from(new Set(dept.years.flatMap((y) => dept.cells.get(cellKey(y, c.key))?.names ?? [])));
            return (
              <td key={c.key || NONE} className={td}>
                {colTotal > 0 ? (
                  <button
                    type="button"
                    onClick={() => onInspect({
                      title: `${deptTitle} · All Years · ${c.unplaced ? "No Section" : `Section ${c.label}`}`,
                      subtitle: `${fmt(colTotal)} student${colTotal === 1 ? "" : "s"}`,
                      branch: dept.branch,
                      unplaced: c.unplaced,
                      sectionNames: allColNames,
                    })}
                    className={
                      c.unplaced
                        ? "cursor-pointer font-bold text-amber-700 underline decoration-dotted underline-offset-2 hover:text-amber-900 hover:decoration-solid"
                        : "cursor-pointer underline-offset-2 hover:text-primary hover:underline"
                    }
                  >
                    {fmt(colTotal)}
                  </button>
                ) : fmt(colTotal)}
              </td>
            );
          })}
          <td className={td}>{fmt(dept.total)}</td>
        </tr>
      </tbody>
    </SectionCard>
  );
}

/** Departments with one section each share a Department x Year table. */
function SingleSectionTable({
  depts, onInspect,
}: {
  depts: DeptSections[];
  onInspect: (target: Omit<SectionDrilldownTarget, "program">) => void;
}) {
  const years = [...new Set(depts.flatMap((d) => d.years))].sort(compareYears);
  const hasUnplaced = depts.some((d) => columnTotal(d, "") > 0);
  const totalUnplaced = depts.reduce((n, d) => n + columnTotal(d, ""), 0);
  return (
    <SectionCard title="Departments with a single section">
      <thead>
        <tr>
          <th className="px-3 py-1.5 text-left font-semibold">Department</th>
          {years.map((y) => <th key={y} className={th}>{y ? romanYear(y) : "-"}</th>)}
          <th className={th}>Total</th>
          {hasUnplaced && <th className={`${th} text-amber-700`}>No Section</th>}
        </tr>
      </thead>
      <tbody>
        {depts.map((d) => {
          const deptTitle = d.code && d.code !== d.label ? `${d.code} (${d.label})` : d.label;
          const unplaced = columnTotal(d, "");
          return (
            <tr key={d.branch || NONE} className="hover:bg-muted/30">
              <td className="px-3 py-1 font-semibold">{d.name}</td>
              {years.map((y) => {
                const count = d.years.includes(y) ? yearTotal(d, y) : 0;
                return (
                  <td key={y} className={td}>
                    {d.years.includes(y) && count > 0 ? (
                      <button
                        type="button"
                        onClick={() => onInspect({
                          title: `${deptTitle} · ${y ? `${romanYear(y)} Year` : "Year not set"}`,
                          subtitle: `${fmt(count)} student${count === 1 ? "" : "s"}`,
                          branch: d.branch,
                          year: y,
                          unplaced: false,
                        })}
                        className="cursor-pointer underline-offset-2 hover:text-primary hover:underline"
                      >
                        {fmt(count)}
                      </button>
                    ) : d.years.includes(y) ? fmt(count) : noSection}
                  </td>
                );
              })}
              <td className={`${td} bg-muted/40 font-semibold`}>{fmt(d.total)}</td>
              {hasUnplaced && (
                <td className={td}>
                  {unplaced > 0 ? (
                    <button
                      type="button"
                      onClick={() => onInspect({
                        title: `${deptTitle} · All Years · No Section`,
                        subtitle: `${fmt(unplaced)} student${unplaced === 1 ? "" : "s"}`,
                        branch: d.branch,
                        unplaced: true,
                      })}
                      className="cursor-pointer font-semibold text-amber-700 underline decoration-dotted underline-offset-2 hover:text-amber-900 hover:decoration-solid"
                    >
                      {fmt(unplaced)}
                    </button>
                  ) : noSection}
                </td>
              )}
            </tr>
          );
        })}
        <tr className="bg-muted/40 font-bold">
          <td className="px-3 py-1">Total</td>
          {years.map((y) => <td key={y} className={td}>{fmt(depts.reduce((n, d) => n + yearTotal(d, y), 0))}</td>)}
          <td className={td}>{fmt(depts.reduce((n, d) => n + d.total, 0))}</td>
          {hasUnplaced && <td className={`${td} text-amber-700`}>{fmt(totalUnplaced)}</td>}
        </tr>
      </tbody>
    </SectionCard>
  );
}

function DataChecks({ health }: { health: StrengthPayload["health"] }) {
  const issues: { label: string; detail?: string; onOpen?: () => void }[] = [];
  const [open, setOpen] = useState(false);
  const [students, setStudents] = useState<StrengthStudentItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function openUnplaced() {
    setOpen(true);
    setStudents([]);
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/college/student-strength/students?unplaced=1&status=ENROLLED", { cache: "no-store" });
      const json = (await res.json()) as { students?: StrengthStudentItem[]; error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load students.");
      setStudents(json.students ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load students.");
    } finally {
      setLoading(false);
    }
  }

  if (health.duplicateRolls.length > 0) {
    issues.push({
      label: `${health.duplicateRolls.length} Regd. No${health.duplicateRolls.length === 1 ? " is" : "s are"} shared by more than one student`,
      detail: health.duplicateRolls
        .slice(0, 8)
        .map((d) => `${d.roll} (${d.holders.map((h) => h.name || "unnamed").join(", ")})`)
        .join(" · "),
    });
  }
  if (health.enrolledWithoutSection > 0) issues.push({ label: `${fmt(health.enrolledWithoutSection)} enrolled student(s) not yet placed in a section`, onOpen: () => void openUnplaced() });
  if (health.enrolledWithoutProgram > 0) issues.push({ label: `${fmt(health.enrolledWithoutProgram)} enrolled student(s) have no course recorded` });
  if (health.enrolledWithoutYear > 0) issues.push({ label: `${fmt(health.enrolledWithoutYear)} enrolled student(s) have no year of study` });
  if (health.enrolledUnknownBranch > 0) issues.push({ label: `${fmt(health.enrolledUnknownBranch)} enrolled student(s) sit under a department that isn't in the Departments list` });
  if (health.unrecognizedStatus > 0) issues.push({ label: `${fmt(health.unrecognizedStatus)} student(s) have an unrecognized status and are excluded from strength` });

  return (
    <Card>
      <CardContent className="space-y-2 p-4">
        <h2 className="text-sm font-semibold">Data checks</h2>
        {issues.length === 0 ? (
          <p className="flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-400">
            <CheckCircle2 className="h-4 w-4" /> Every student is assigned to a course, department, year and section, and every Regd. No is unique.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {issues.map((i) => (
              <li key={i.label} className="flex items-start gap-2 text-sm">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <span>
                  {i.onOpen ? (
                    <button type="button" onClick={i.onOpen} className="text-left underline-offset-2 hover:underline" title="View these students">
                      {i.label}
                    </button>
                  ) : i.label}
                  {i.onOpen && <span className="block text-xs text-muted-foreground">Click to see their Regd. No, name, course, department and year.</span>}
                  {i.detail && <span className="block text-xs text-muted-foreground">{i.detail}</span>}
                </span>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <StrengthStudentsDialog
        open={open}
        title="Students Not Placed in a Section"
        subtitle="Enrolled students with no section yet. Place them from the Students page."
        students={students}
        loading={loading}
        error={error}
        onClose={() => setOpen(false)}
      />
    </Card>
  );
}
