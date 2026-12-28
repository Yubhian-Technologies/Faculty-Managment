"use client";

import { Fragment, useMemo, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Download, FileSpreadsheet, FileText, Layers, Search, SlidersHorizontal } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import { semLabel, toRoman } from "@/lib/academic/format";
import type { Course, CourseCatalogItem, Department } from "@/types";
import {
  DEFAULT_MATRIX_COLUMNS,
  SUBJECT_MATRIX_COLUMNS,
  buildSubjectMatrixReport,
  cellValue,
  matrixBlocks,
  totalCellValue,
  type ExportLayoutMode,
  type MatrixViewMode,
  type SubjectMatrixColumnKey,
  type SubjectMatrixRow,
  formatCategory,
} from "@/lib/subjects/report/subjectMatrixReport";
import { exportSubjectsMatrixPdf } from "@/lib/subjects/report/exportSubjectsPdf";
import { exportSubjectsMatrixDocx } from "@/lib/subjects/report/exportSubjectsDocx";

const ALL = "__all__";

interface MatrixApiResponse {
  college: { name: string; logoUrl?: string };
  rows: SubjectMatrixRow[];
}

// `hideHeader` / `linkSubjects={false}`: embedded in HOD > Subjects, whose HOD cannot open the Academics subject page.
export function SubjectsMatrixExplorer({ hideHeader = false, linkSubjects = true }: { hideHeader?: boolean; linkSubjects?: boolean } = {}) {
  const [selectedCourseKey, setSelectedCourseKey] = useState("");
  const [selectedRegulation, setSelectedRegulation] = useState(ALL);
  const [viewMode, setViewMode] = useState<MatrixViewMode>("dept-wise");
  const [selectedDeptId, setSelectedDeptId] = useState(ALL);
  const [selectedYear, setSelectedYear] = useState(ALL);
  const [selectedSem, setSelectedSem] = useState(ALL);
  const [search, setSearch] = useState("");

  // Export configuration
  const [exportOpen, setExportOpen] = useState(false);
  const [layoutMode, setLayoutMode] = useState<ExportLayoutMode>("grouped");
  const [includeTotals, setIncludeTotals] = useState(true);
  // Non-teaching / attendance-only subjects (Honors/Minors, Library, Mentoring, Seminar ...): shown, and downloaded, only when ticked.
  const [includeNonTeaching, setIncludeNonTeaching] = useState(true);
  const [selectedCols, setSelectedCols] = useState<SubjectMatrixColumnKey[]>(DEFAULT_MATRIX_COLUMNS);
  const [exportBusy, setExportBusy] = useState<"pdf" | "docx" | null>(null);

  const { data: catalogData } = useQuery({
    queryKey: ["course-catalog"],
    queryFn: async () => {
      const res = await fetch("/api/college/course-catalog");
      if (!res.ok) throw new Error("Unable to load course catalog");
      return (await res.json()) as { items?: CourseCatalogItem[] };
    },
  });

  const { data: coursesData } = useQuery({
    queryKey: ["college-courses"],
    queryFn: async () => {
      const res = await fetch("/api/college/courses");
      if (!res.ok) throw new Error("Unable to load courses");
      return (await res.json()) as { courses?: Course[] };
    },
  });

  const { data: deptsData } = useQuery({
    queryKey: ["college-departments"],
    queryFn: async () => {
      const res = await fetch("/api/college/departments");
      if (!res.ok) throw new Error("Unable to load departments");
      return (await res.json()) as { departments?: Department[] };
    },
  });

  const courseOptions = useMemo(() => {
    const map = new Map<string, { key: string; name: string; catalogId?: string; courseId: string; regulations: string[] }>();
    const catalogById = new Map((catalogData?.items ?? []).map((i) => [i.id, i]));
    for (const c of coursesData?.courses ?? []) {
      if (c.isActive === false) continue;
      const key = c.catalogId || c.id;
      if (map.has(key)) continue;
      const cat = c.catalogId ? catalogById.get(c.catalogId) : undefined;
      map.set(key, {
        key,
        name: cat?.name ?? c.name,
        catalogId: c.catalogId,
        courseId: c.id,
        regulations: cat?.regulations ?? [],
      });
    }
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [catalogData, coursesData]);

  const activeCourse = useMemo(
    () => courseOptions.find((c) => c.key === selectedCourseKey) ?? courseOptions[0] ?? null,
    [courseOptions, selectedCourseKey],
  );

  const { data: matrixData, isLoading, error } = useQuery({
    queryKey: ["subjects-matrix", activeCourse?.catalogId ?? activeCourse?.courseId ?? "", selectedRegulation],
    enabled: !!activeCourse,
    queryFn: async () => {
      if (!activeCourse) return null;
      const qs = new URLSearchParams();
      if (activeCourse.catalogId) qs.set("catalogId", activeCourse.catalogId);
      else qs.set("courseId", activeCourse.courseId);
      if (selectedRegulation !== ALL) qs.set("regulation", selectedRegulation);
      const res = await fetch(`/api/college/academics/subjects-matrix?${qs}`);
      const json = (await res.json()) as MatrixApiResponse & { error?: string };
      if (!res.ok) throw new Error(json.error ?? "Unable to load subjects");
      return json;
    },
  });

  const rows = matrixData?.rows ?? [];

  const availableDepts = useMemo(() => {
    const ids = new Set(rows.map((r) => r.departmentId));
    return (deptsData?.departments ?? [])
      .filter((d) => ids.has(d.id))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [rows, deptsData]);

  const availableYears = useMemo(
    () => Array.from(new Set(rows.map((r) => r.year).filter((y) => y > 0))).sort((a, b) => a - b),
    [rows],
  );

  // Shown as year-semester in Roman numerals ("II-I"); a number shared by several years (numbered within the year) reads "Semester I".
  const availableSems = useMemo(() => {
    const yearsOf = new Map<number, Set<number>>();
    for (const r of rows) if (r.semester > 0 && (selectedYear === ALL || r.year === Number(selectedYear))) yearsOf.set(r.semester, (yearsOf.get(r.semester) ?? new Set()).add(r.year));
    return [...yearsOf.entries()].sort((a, b) => a[0] - b[0]).map(([sem, years]) => ({
      sem,
      label: years.size === 1 ? semLabel(sem, [...years][0]) : `Semester ${toRoman(((sem - 1) % 2) + 1)}`,
    }));
  }, [rows, selectedYear]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (selectedDeptId !== ALL && r.departmentId !== selectedDeptId) return false;
      if (selectedYear !== ALL && r.year !== Number(selectedYear)) return false;
      if (selectedSem !== ALL && r.semester !== Number(selectedSem)) return false;
      if (!includeNonTeaching && r.type === "NON_TEACHING") return false;
      if (q) {
        const match = [r.code, r.name, r.shortCode ?? "", r.departmentName, r.category ?? "", formatCategory(r), r.type].some((v) =>
          v.toLowerCase().includes(q),
        );
        if (!match) return false;
      }
      return true;
    });
  }, [rows, selectedDeptId, selectedYear, selectedSem, search, includeNonTeaching]);

  const previewReport = useMemo(
    () =>
      buildSubjectMatrixReport({
        collegeName: matrixData?.college.name ?? "College",
        logoUrl: matrixData?.college.logoUrl,
        courseName: activeCourse?.name ?? "",
        regulation: selectedRegulation !== ALL ? selectedRegulation : undefined,
        viewMode,
        layoutMode: "grouped",
        selectedColumns: DEFAULT_MATRIX_COLUMNS,
        includeTotals: true,
        rows: filteredRows,
      }),
    [matrixData, activeCourse, selectedRegulation, viewMode, filteredRows],
  );

  const toggleCol = (key: SubjectMatrixColumnKey) => {
    setSelectedCols((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  async function handleExport(kind: "pdf" | "docx") {
    if (filteredRows.length === 0) {
      toast({ variant: "destructive", title: "No subjects to export" });
      return;
    }
    if (selectedCols.length === 0) {
      toast({ variant: "destructive", title: "Select at least one column to export" });
      return;
    }
    setExportBusy(kind);
    try {
      const report = buildSubjectMatrixReport({
        collegeName: matrixData?.college.name ?? "College",
        logoUrl: matrixData?.college.logoUrl,
        courseName: activeCourse?.name ?? "Subjects",
        regulation: selectedRegulation !== ALL ? selectedRegulation : undefined,
        viewMode,
        layoutMode,
        selectedColumns: selectedCols,
        includeTotals,
        rows: filteredRows,
      });
      const baseName = `${(activeCourse?.name ?? "subjects").replace(/\s+/g, "_")}_${viewMode}_${selectedRegulation === ALL ? "all_reg" : selectedRegulation}`;
      if (kind === "pdf") await exportSubjectsMatrixPdf(report, `${baseName}.pdf`);
      else await exportSubjectsMatrixDocx(report, `${baseName}.docx`);
      toast({ variant: "success", title: `Downloaded ${kind.toUpperCase()} report` });
      setExportOpen(false);
    } catch {
      toast({ variant: "destructive", title: `Failed to export ${kind.toUpperCase()}` });
    } finally {
      setExportBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      {!hideHeader && (
        <PageHeader
          title="Department & Year-Wise Subjects"
          description="Explore curriculum subjects grouped by department, year, and semester, and export formatted PDF or Word (DOCX) reports with the college header."
        />
      )}

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-lg border bg-muted/40 p-1" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "dept-wise"}
                onClick={() => setViewMode("dept-wise")}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  viewMode === "dept-wise" ? "bg-background shadow-xs text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Layers className="mr-1.5 inline h-4 w-4" />
                Department-Wise (Year &amp; Sem)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "year-wise"}
                onClick={() => setViewMode("year-wise")}
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                  viewMode === "year-wise" ? "bg-background shadow-xs text-foreground" : "text-muted-foreground hover:text-foreground",
                )}
              >
                <FileSpreadsheet className="mr-1.5 inline h-4 w-4" />
                Year-Wise (All Departments)
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setExportOpen(true)} disabled={filteredRows.length === 0}>
                <SlidersHorizontal className="mr-1.5 h-4 w-4" />
                Configure &amp; Export
              </Button>
              <Button variant="outline" size="sm" onClick={() => void handleExport("pdf")} disabled={filteredRows.length === 0 || exportBusy !== null}>
                <FileText className="mr-1.5 h-4 w-4" />
                {exportBusy === "pdf" ? "Generating…" : "PDF"}
              </Button>
              <Button size="sm" onClick={() => void handleExport("docx")} disabled={filteredRows.length === 0 || exportBusy !== null}>
                <Download className="mr-1.5 h-4 w-4" />
                {exportBusy === "docx" ? "Generating…" : "DOCX"}
              </Button>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <div>
              <Label className="text-xs">Course</Label>
              <Select value={activeCourse?.key ?? ""} onValueChange={(v) => { setSelectedCourseKey(v); setSelectedRegulation(ALL); setSelectedDeptId(ALL); setSelectedYear(ALL); setSelectedSem(ALL); }}>
                <SelectTrigger className="mt-1 h-9"><SelectValue placeholder="Select course" /></SelectTrigger>
                <SelectContent>
                  {courseOptions.map((c) => (
                    <SelectItem key={c.key} value={c.key}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-xs">Regulation</Label>
              <Select value={selectedRegulation} onValueChange={setSelectedRegulation}>
                <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All Regulations</SelectItem>
                  {(activeCourse?.regulations ?? []).map((r) => (
                    <SelectItem key={r} value={r}>{r}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-xs">Department</Label>
              <Select value={selectedDeptId} onValueChange={setSelectedDeptId}>
                <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All Departments</SelectItem>
                  {availableDepts.map((d) => (
                    <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-xs">Year</Label>
              <Select value={selectedYear} onValueChange={(v) => { setSelectedYear(v); setSelectedSem(ALL); }}>
                <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All Years</SelectItem>
                  {availableYears.map((y) => (
                    <SelectItem key={y} value={String(y)}>Year {y}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-xs">Semester</Label>
              <Select value={selectedSem} onValueChange={setSelectedSem}>
                <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All Semesters</SelectItem>
                  {availableSems.map((s) => (
                    <SelectItem key={s.sem} value={String(s.sem)}>{s.label.startsWith("Semester") ? s.label : `Semester ${s.label}`}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label className="text-xs">Search</Label>
              <div className="relative mt-1">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Code, name, dept…"
                  className="h-9 pl-8"
                />
              </div>
            </div>
          </div>
          <label className="mt-3 flex w-fit items-center gap-2 text-sm">
            <Checkbox checked={includeNonTeaching} onCheckedChange={(c) => setIncludeNonTeaching(c === true)} />
            Include Co-curricular &amp; Enrichment Components (Library, Mentoring, Seminars, Student Development Activities, etc.)
          </label>
        </CardContent>
      </Card>

      {error && (
        <p className="rounded-lg border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive" role="alert">
          {error instanceof Error ? error.message : "Unable to load subjects"}
        </p>
      )}

      {isLoading ? (
        <div className="h-40 animate-shimmer rounded-xl border bg-muted/30" />
      ) : previewReport.groups.length === 0 ? (
        <Card>
          <CardContent className="p-8 text-center text-sm text-muted-foreground">
            No assigned subjects match the current filters.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {previewReport.groups.map((group) => (
            <Card key={group.key} className="overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/40 px-4 py-2.5">
                <h3 className="text-sm font-semibold">{group.title}</h3>
                <span className="text-xs text-muted-foreground">
                  {group.totals.count} subject{group.totals.count === 1 ? "" : "s"} · {group.totals.hoursPerWeek} hrs/wk · {group.totals.credits} credits
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b bg-muted/20 text-xs text-muted-foreground">
                      {previewReport.columns.map((col) => (
                        <th key={col.key} className={cn("px-3 py-2 font-medium", col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left")}>
                          {col.shortLabel}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {matrixBlocks(group.rows).map((block) => (
                      <Fragment key={block.label}>
                        <tr>
                          <th colSpan={previewReport.columns.length} className="border-y bg-muted/40 px-3 py-2 text-left text-sm font-semibold">{block.label}</th>
                        </tr>
                        {block.rows.map((row, idx) => (
                        <tr key={row.id} className="hover:bg-muted/20">
                          {previewReport.columns.map((col) => (
                            <td
                              key={col.key}
                              className={cn(
                                "px-3 py-2",
                                col.key === "code" && "font-mono text-xs",
                                col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left",
                              )}
                            >
                              {linkSubjects && (col.key === "code" || col.key === "name") ? (
                                <Link
                                  href={`/academics/subjects/${encodeURIComponent(row.subjectId)}`}
                                  className="text-primary underline-offset-2 hover:underline"
                                >
                                  {cellValue(row, idx, col.key)}
                                </Link>
                              ) : (
                                cellValue(row, idx, col.key)
                              )}
                            </td>
                          ))}
                        </tr>
                        ))}
                      </Fragment>
                    ))}
                    <tr className="border-t-2 bg-muted/30 font-semibold">
                      {previewReport.columns.map((col, idx) => (
                        <td
                          key={col.key}
                          className={cn(
                            "px-3 py-2 text-xs",
                            col.align === "right" ? "text-right" : col.align === "center" ? "text-center" : "text-left",
                          )}
                        >
                          {totalCellValue(group.totals, col.key, idx)}
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={exportOpen} onOpenChange={setExportOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Configure Tabular Export</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label className="text-xs">Table Layout</Label>
                <Select value={layoutMode} onValueChange={(v) => setLayoutMode(v as ExportLayoutMode)}>
                  <SelectTrigger className="mt-1 h-9"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="grouped">Grouped Tables (per Dept / Year / Sem)</SelectItem>
                    <SelectItem value="consolidated">Single Consolidated Table</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex items-end pb-1.5">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={includeTotals} onCheckedChange={(c) => setIncludeTotals(c === true)} />
                  Include L-T-P &amp; Credits Totals
                </label>
              </div>
              <div className="flex items-end pb-1.5 sm:col-span-2">
                <label className="flex items-center gap-2 text-sm">
                  <Checkbox checked={includeNonTeaching} onCheckedChange={(c) => setIncludeNonTeaching(c === true)} />
                  Include Co-curricular &amp; Enrichment Components in the download
                </label>
              </div>
            </div>

            <div>
              <Label className="text-xs">Columns to Include</Label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {SUBJECT_MATRIX_COLUMNS.map((col) => (
                  <label key={col.key} className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={selectedCols.includes(col.key)}
                      onCheckedChange={() => toggleCol(col.key)}
                    />
                    {col.label}
                  </label>
                ))}
              </div>
            </div>
          </div>
          <DialogFooter className="gap-2">
            <Button variant="outline" onClick={() => void handleExport("pdf")} disabled={exportBusy !== null}>
              <FileText className="mr-1.5 h-4 w-4" />
              {exportBusy === "pdf" ? "Generating PDF…" : "Download PDF"}
            </Button>
            <Button onClick={() => void handleExport("docx")} disabled={exportBusy !== null}>
              <Download className="mr-1.5 h-4 w-4" />
              {exportBusy === "docx" ? "Generating DOCX…" : "Download DOCX"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
