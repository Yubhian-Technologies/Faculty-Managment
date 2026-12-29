"use client";

import { useState } from "react";
import { ClipboardCheck } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import { ROMAN, programmeShort } from "@/lib/college/academicCalendar";
import { semesterLabel } from "@/lib/college/semesterDates";
import { getJson, selectClass } from "./CalendarEditor";
import { useCalendarData } from "./useCalendarData";
import { semLabel } from "@/lib/academic/format";

// Semester Changeover > Readiness: is each section of a year ready for a semester - teaching assignments made and the
// timetable published for it. Read-only counts (api/college/semester-changeover/dates?...&semester=N).

type ReadinessRow = { sectionId: string; section: string; department: string; assignments: number; periods: number };

export function SemesterReadiness() {
  const [catalogId, setCatalogId] = useState("");
  const [year, setYear] = useState(0);
  const [semester, setSemester] = useState(0);
  const [checked, setChecked] = useState<{ key: string; rows: ReadinessRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const { programmes } = useCalendarData("", 0);
  const programme = programmes?.find((p) => p.catalogId === catalogId);
  const key = `${catalogId}|${year}|${semester}`;
  const rows = checked?.key === key ? checked.rows : null; // a different selection hides an older answer

  async function check() {
    setBusy(true);
    try {
      const d = await getJson<{ readiness: ReadinessRow[] }>(`/api/college/semester-changeover/dates?catalogId=${encodeURIComponent(catalogId)}&year=${year}&semester=${semester}`);
      setChecked({ key, rows: d.readiness });
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><ClipboardCheck className="h-4 w-4" />Semester Readiness</CardTitle>
        <CardDescription>Each section&apos;s teaching assignments and published timetable for a semester, so the changeover can be checked before it starts.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[14rem] flex-1 space-y-1 sm:max-w-sm"><Label className="text-xs">Programme</Label>
            <select className={selectClass} value={catalogId} onChange={(e) => { setCatalogId(e.target.value); setYear(0); setSemester(0); }}>
              <option value="">{programmes === null ? "Loading..." : "Select a programme"}</option>
              {(programmes ?? []).map((p) => <option key={p.catalogId} value={p.catalogId}>{programmeShort(p.name)}</option>)}
            </select>
          </div>
          <div className="w-32 space-y-1"><Label className="text-xs">Year</Label>
            <select className={selectClass} value={year || ""} disabled={!programme} onChange={(e) => { const y = Number(e.target.value); setYear(y); setSemester(y ? 2 * y - 1 : 0); }}>
              <option value="">Select</option>
              {(programme?.years ?? []).map((y) => <option key={y} value={y}>{ROMAN[y] ?? y} Year</option>)}
            </select>
          </div>
          <div className="w-48 space-y-1"><Label className="text-xs">Semester</Label>
            <select className={selectClass} value={semester || ""} disabled={!year} onChange={(e) => setSemester(Number(e.target.value))}>
              {year > 0 && [2 * year - 1, 2 * year].map((s) => <option key={s} value={s}>Semester {semLabel(s, year)}</option>)}
            </select>
          </div>
          <Button variant="outline" loading={busy} disabled={!catalogId || !year || !semester} onClick={() => void check()}>Check Readiness</Button>
        </div>
        {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">No sections in this year.</p>}
        {rows && rows.length > 0 && (
          <div className="overflow-x-auto rounded-md border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr><th className="px-3 py-2 font-medium">Department</th><th className="px-3 py-2 font-medium">Section</th><th className="px-3 py-2 font-medium">Teaching Assignments</th><th className="px-3 py-2 font-medium">Timetable Periods</th><th className="px-3 py-2 font-medium">Status</th></tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r) => {
                  const ready = r.assignments > 0 && r.periods > 0;
                  return (
                    <tr key={r.sectionId}>
                      <td className="px-3 py-2">{r.department}</td><td className="px-3 py-2 font-medium">{r.section}</td>
                      <td className="px-3 py-2 tabular-nums">{r.assignments}</td><td className="px-3 py-2 tabular-nums">{r.periods}</td>
                      <td className={cn("px-3 py-2 text-xs font-medium", ready ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300")}>
                        {ready ? "Ready" : r.assignments === 0 ? "No Subjects Assigned" : "Timetable Not Published"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
