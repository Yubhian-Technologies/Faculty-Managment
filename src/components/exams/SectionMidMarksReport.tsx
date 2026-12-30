"use client";

import { useMemo, useState } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileDown, Search } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { getJson } from "@/components/dashboard/DashboardParts";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import { subjectColumnSpans } from "@/lib/subjects/subjectOrder";
import type { MidReportClass } from "@/lib/midMarks/sectionReportServer";
import { programmeShort, semesterInYear } from "@/lib/college/academicCalendar";
import { classLine, downloadSectionMidPdf, downloadSectionMidXlsx, type SectionMidReportView } from "./sectionMidMarksExport";

// A section's FROZEN Mid marks, a column per subject (api/college/mid-marks-report): HOD (their departments), class
// in-charge (their sections), Principal / VP / Exam Cell. Excel and PDF in the college's template (SL NO,
// Registration Number, Name of the Student, SUBJ1 ...).

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";
type FilterKey = "course" | "year" | "semester" | "department" | "section";
// The filters in the order they narrow the list: each offers only what the ones before it leave, plus "All" ("").
const semOf = (c: MidReportClass) => (c.semester ? semesterInYear(c.semester) : 0);
const FILTERS: { key: FilterKey; label: string; all: string; value: (c: MidReportClass) => string; text: (c: MidReportClass) => string }[] = [
  { key: "course", label: "Course", all: "All Courses", value: (c) => c.courseName, text: (c) => programmeShort(c.courseName) },
  { key: "year", label: "Year", all: "All Years", value: (c) => String(c.year ?? ""), text: (c) => `${ROMAN[c.year ?? 0] ?? c.year} Year` },
  { key: "semester", label: "Semester", all: "All Semesters", value: (c) => String(semOf(c) || ""), text: (c) => `${ROMAN[semOf(c)]} Sem` },
  { key: "department", label: "Department", all: "All Departments", value: (c) => c.department, text: (c) => c.department },
  { key: "section", label: "Section", all: "All Sections", value: (c) => c.sectionName, text: (c) => c.sectionName },
];
// Classes drawn at a time, so "All" does not read every class's marks at once. Downloads always take every one.
const PAGE = 10;

const reportQuery = (key: string) => ({
  queryKey: ["mid-marks-report", key],
  staleTime: 5 * 60_000,
  queryFn: () => getJson<{ report: SectionMidReportView }>(`/api/college/mid-marks-report?class=${encodeURIComponent(key)}`).then((d) => d.report),
});

export function SectionMidMarksReport({ emptyText }: { emptyText?: string }) {
  const list = useQuery({ queryKey: ["mid-marks-report", "classes"], queryFn: () => getJson<{ classes: MidReportClass[] }>("/api/college/mid-marks-report") });
  const classes = useMemo(() => list.data?.classes ?? [], [list.data]);
  const mids = [...new Set(classes.map((c) => c.midNumber))].sort((a, b) => b - a);
  const [mid, setMid] = useState<number | null>(null);
  const [picked, setPicked] = useState<Partial<Record<FilterKey, string>>>({});
  const midNow = mid ?? mids[0] ?? null;
  const inMid = classes.filter((c) => c.midNumber === midNow);
  // Nothing is read until Load is pressed once; after that every change of a filter applies on its own.
  const [loaded, setLoaded] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const filters: { key: FilterKey; label: string; all: string; current: string; options: [string, string][] }[] = [];
  let left = inMid;
  for (const f of FILTERS) {
    const options = new Map<string, string>();
    for (const c of [...left].sort((x, y) => f.text(x).localeCompare(f.text(y), "en", { numeric: true }))) if (f.value(c)) options.set(f.value(c), f.text(c));
    // A pick that no longer fits the filters before it goes back to All.
    const want = picked[f.key] ?? "";
    const current = options.has(want) ? want : "";
    if (current) left = left.filter((c) => f.value(c) === current);
    filters.push({ key: f.key, label: f.label, all: f.all, current, options: [...options] });
  }
  const reports = useQueries({ queries: (loaded ? left.slice(0, limit) : []).map((c) => reportQuery(c.key)) });
  const queryClient = useQueryClient();
  const { collegeInfo } = useCollegeInfo();
  const [busy, setBusy] = useState(false);

  async function exportAs(kind: "xlsx" | "pdf") {
    setBusy(true);
    try {
      const all: SectionMidReportView[] = [];
      for (let i = 0; i < left.length; i += 5) all.push(...await Promise.all(left.slice(i, i + 5).map((c) => queryClient.fetchQuery(reportQuery(c.key)))));
      if (kind === "xlsx") await downloadSectionMidXlsx(all, collegeInfo?.name ?? "");
      else await downloadSectionMidPdf(all, collegeInfo ?? undefined);
    } catch (e) {
      toast({ title: "Unable to download the Mid marks.", description: (e as Error).message, variant: "destructive" });
    } finally { setBusy(false); }
  }

  if (list.isLoading) return <p className="text-sm text-muted-foreground">Loading Mid marks...</p>;
  if (list.isError) return <p className="text-sm text-destructive">Unable to load Mid marks. {(list.error as Error).message}</p>;
  if (!classes.length) return <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">{emptyText ?? "No Mid marks have been frozen by the Exam Cell for your sections yet."}</CardContent></Card>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="inline-flex rounded-lg border bg-muted/40 p-0.5 text-sm" role="tablist" aria-label="Mid">
          {mids.map((m) => (
            <button key={m} type="button" role="tab" aria-selected={midNow === m} onClick={() => { setMid(m); setLimit(PAGE); }}
              className={cn("rounded-md px-4 py-1.5 font-medium", midNow === m ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>Mid-{m}</button>
          ))}
        </div>
        {filters.map((f) => (
          <div key={f.key} className={f.key === "department" ? "min-w-[14rem] flex-1" : "min-w-[7rem]"}>
            <label htmlFor={`mm-${f.key}`} className="mb-1 block text-xs font-medium text-muted-foreground">{f.label}</label>
            <select id={`mm-${f.key}`} className={selectClass} value={f.current} onChange={(e) => { setPicked((p) => ({ ...p, [f.key]: e.target.value })); setLimit(PAGE); }}>
              <option value="">{f.all}</option>
              {f.options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
            </select>
          </div>
        ))}
        {!loaded && <Button size="sm" onClick={() => setLoaded(true)}><Search className="mr-1.5 h-3.5 w-3.5" />Load Marks</Button>}
        {loaded && (
          <>
            <Button variant="outline" size="sm" disabled={!left.length || busy} onClick={() => void exportAs("pdf")}><FileDown className="mr-1.5 h-3.5 w-3.5" />PDF</Button>
            <Button variant="outline" size="sm" disabled={!left.length || busy} onClick={() => void exportAs("xlsx")}><Download className="mr-1.5 h-3.5 w-3.5" />Excel</Button>
          </>
        )}
      </div>

      {!loaded ? (
        <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">Choose the filters, then press Load Marks.</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">{left.length} class{left.length === 1 ? "" : "es"}. PDF and Excel include all of them.</p>
          {reports.map((q, i) => <ClassMarks key={left[i].key} report={q.data} loading={q.isLoading} error={q.error} />)}
          {left.length > limit && <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + PAGE)}>Show More ({left.length - limit} left)</Button>}
        </>
      )}
    </div>
  );
}

function ClassMarks({ report: r, loading, error }: { report?: SectionMidReportView; loading: boolean; error: Error | null }) {
  const spans = subjectColumnSpans(r?.subjects ?? [], (s) => s);
  return (
    <Card>
      <CardContent className="p-0">
        {loading ? <p className="p-6 text-sm text-muted-foreground">Loading marks...</p>
          : error ? <p className="p-6 text-sm text-destructive">{error.message}</p>
          : r && (
            <>
              <div className="border-b px-4 py-3">
                <p className="font-semibold">Mid-{r.midNumber} Examination Marks</p>
                <p className="text-sm text-muted-foreground">{classLine(r)}</p>
                {r.pending.length > 0 && <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">Not frozen yet, so not shown: {r.pending.map((p) => `${p.code} (${p.status})`).join(", ")}</p>}
              </div>
              <div className="max-h-[70vh] overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 z-10 bg-muted text-xs">
                    <tr>
                      <th rowSpan={2} className="px-2 py-2 text-left font-semibold">SL No</th>
                      <th rowSpan={2} className="px-2 py-2 text-left font-semibold">Regd. No</th>
                      <th rowSpan={2} className="px-2 py-2 text-left font-semibold">Name of the Student</th>
                      {spans.map((b) => (
                        <th key={b.label} colSpan={b.count} scope="colgroup" className="border-x border-b px-2 py-2 text-center text-sm font-semibold">{b.label}</th>
                      ))}
                    </tr>
                    <tr>
                      {r.subjects.map((s) => (
                        <th key={s.subjectId} className="px-2 py-2 text-center font-semibold" title={`${s.name} - ${s.facultyName}`}>
                          {s.code}<span className="block font-normal text-muted-foreground">Max {s.max}</span>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {r.students.map((s) => (
                      <tr key={s.studentId} className="hover:bg-muted/30">
                        <td className="px-2 py-1.5 tabular-nums">{s.sl}</td>
                        <td className="px-2 py-1.5 tabular-nums">{s.rollNumber || "-"}</td>
                        <td className="px-2 py-1.5">{s.name}</td>
                        {r.subjects.map((x) => {
                          const v = s.marks[x.subjectId];
                          return <td key={x.subjectId} className={cn("px-2 py-1.5 text-center tabular-nums", v === "AB" && "font-semibold text-destructive")}>{v ?? "-"}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="border-t px-4 py-2 text-xs text-muted-foreground">
                AB = absent. {r.subjects.map((s) => `${s.code}: ${s.name}`).join(" · ")}
              </div>
            </>
          )}
      </CardContent>
    </Card>
  );
}
