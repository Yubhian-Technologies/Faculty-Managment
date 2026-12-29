"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Download, FileDown } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { LoadButton } from "@/components/shared/LoadButton";
import { classFilters, type ClassLevel, type ClassPicks } from "@/lib/midMarks/reportFilters";
import { getJson } from "@/components/dashboard/DashboardParts";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import { subjectColumnSpans } from "@/lib/subjects/subjectOrder";
import type { MidReportClass } from "@/lib/midMarks/sectionReportServer";
import { classLine, downloadSectionMidPdf, downloadSectionMidXlsx, type SectionMidReportView } from "./sectionMidMarksExport";

// A section's FROZEN Mid marks, a column per subject (api/college/mid-marks-report): HOD (their departments), class
// in-charge (their sections), Principal / VP / Exam Cell. Excel and PDF in the college's template (SL NO,
// Registration Number, Name of the Student, SUBJ1 ...).

const FILTERS: { level: ClassLevel; label: string }[] = [
  { level: "mid", label: "Mid Exam" },
  { level: "department", label: "Department" },
  { level: "course", label: "Course" },
  { level: "year", label: "Year" },
  { level: "semester", label: "Semester" },
  { level: "section", label: "Section" },
];

export function SectionMidMarksReport({ emptyText }: { emptyText?: string }) {
  const list = useQuery({ queryKey: ["mid-marks-report", "classes"], queryFn: () => getJson<{ classes: MidReportClass[] }>("/api/college/mid-marks-report") });
  const classes = useMemo(() => list.data?.classes ?? [], [list.data]);
  const [picks, setPicks] = useState<ClassPicks>({});
  const { options, selected, classKey } = classFilters(classes, picks);
  // Marks are fetched on Load, not on every filter change; the first class shows on open.
  const [loaded, setLoaded] = useState("");
  const loadedKey = classes.some((c) => c.key === loaded) ? loaded : classFilters(classes, {}).classKey;
  const report = useQuery({
    queryKey: ["mid-marks-report", loadedKey], enabled: !!loadedKey,
    queryFn: () => getJson<{ report: SectionMidReportView }>(`/api/college/mid-marks-report?class=${encodeURIComponent(loadedKey)}`).then((d) => d.report),
  });
  const dirty = classKey !== loadedKey;
  function load() {
    if (dirty) setLoaded(classKey);
    else void report.refetch();
  }
  const { collegeInfo } = useCollegeInfo();
  const [busy, setBusy] = useState(false);
  const r = report.data;
  const spans = subjectColumnSpans(r?.subjects ?? [], (s) => s);

  async function exportAs(kind: "xlsx" | "pdf") {
    if (!r) return;
    setBusy(true);
    try {
      if (kind === "xlsx") await downloadSectionMidXlsx(r, collegeInfo?.name ?? "");
      else await downloadSectionMidPdf(r, collegeInfo ?? undefined);
    } catch (e) {
      toast({ title: "Unable to download the Mid marks.", description: (e as Error).message, variant: "destructive" });
    } finally { setBusy(false); }
  }

  if (list.isLoading) {
    return (
      <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6" aria-busy="true" aria-label="Loading filters">
        {FILTERS.map((f) => <div key={f.level} className="h-16 animate-pulse rounded-md border bg-muted/30" />)}
      </div>
    );
  }
  if (list.isError) return <p className="text-sm text-destructive">Unable to load Mid marks. {(list.error as Error).message}</p>;
  if (!classes.length) return <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">{emptyText ?? "No Mid marks have been frozen by the Exam Cell for your sections yet."}</CardContent></Card>;

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {FILTERS.map(({ level, label }) => (
          <div key={level} className="space-y-1.5">
            <Label htmlFor={`mm-${level}`}>{label}</Label>
            <Select value={selected[level] || "none"} onValueChange={(v) => setPicks({ ...selected, [level]: v === "none" ? "" : v })}>
              <SelectTrigger id={`mm-${level}`}><SelectValue /></SelectTrigger>
              <SelectContent>
                {/* A Select item cannot have an empty value: an unset year / semester is its only option. */}
                {options[level].map((o) => <SelectItem key={o.value || "none"} value={o.value || "none"}>{o.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <LoadButton dirty={dirty} onClick={load} loading={report.isFetching} />
        <Button variant="outline" size="sm" className="ml-auto" disabled={!r || busy} onClick={() => void exportAs("pdf")}><FileDown className="mr-1.5 h-3.5 w-3.5" />PDF</Button>
        <Button variant="outline" size="sm" disabled={!r || busy} onClick={() => void exportAs("xlsx")}><Download className="mr-1.5 h-3.5 w-3.5" />Excel</Button>
      </div>

      <Card>
        <CardContent className="p-0">
          {report.isLoading ? <p className="p-6 text-sm text-muted-foreground">Loading marks...</p>
            : report.isError ? <p className="p-6 text-sm text-destructive">{(report.error as Error).message}</p>
            : r && (
              <>
                <div className="border-b px-4 py-3">
                  <p className="font-semibold">Mid-{r.midNumber} Examination Marks</p>
                  <p className="text-sm text-muted-foreground">{classLine(r)} · {r.students.length} students</p>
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
    </div>
  );
}
