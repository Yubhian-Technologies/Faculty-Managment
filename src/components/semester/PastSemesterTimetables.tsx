"use client";

import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { FileDown, History } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { TimetableSheetPreview } from "@/components/timetable/TimetableSheetPreview";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { toast } from "@/hooks/useToast";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { renderHtmlToPdf } from "@/lib/pdf/htmlToPdf";
import { buildFacultyTimetablePdfHtml, romanYear } from "@/lib/timetable/facultyTimetablePdf";
import { filterFacultyTimetableSlots } from "@/lib/timetable/facultyTimetableSlots";
import { dmy, formatDMY } from "@/lib/utils";
import type { Course, DayOfWeek, Department, PeriodTiming, TeachingAssignment, TimetableSlot } from "@/types";
import { semLabel } from "@/lib/academic/format";
import { isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";

// A faculty member's past semesters (api/college/semester-archives/faculty): each semester whose class work has
// ended, with the timetable and teaching assignments as they stood - view only, never counted anywhere. The sheet is
// the same as today's timetable (buildFacultyTimetablePdfHtml), titled with that semester and "(Past)".

const DAYS: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];

interface PastSemester {
  id: string; courseId: string; courseName: string; year: number; semester: number; academicYear: string;
  start: string; classWorkStart: string; classWorkEnd: string; end: string;
  timing: { periods: PeriodTiming[]; breaksAfter: number[] };
  assignments: (TeachingAssignment & { id: string; sectionName?: string; labBatch?: string })[];
  slots: (TimetableSlot & { id: string; sectionName?: string })[];
}
interface Payload { faculty: { id: string; name: string; department: string }; semesters: PastSemester[] }

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error ?? "Unable to load past semesters.");
  return d as T;
}

const label = (s: PastSemester) => `${s.courseName ? `${s.courseName} · ` : ""}${romanYear(s.year)} Year · Semester ${semLabel(s.semester, s.year)} · ${s.academicYear}`;
const isTeaching = (a: TeachingAssignment) => !a.isNonTeachingLoad && !a.excludeFromResume && (a as { subjectType?: string }).subjectType !== "NON_TEACHING";

export function PastSemesterTimetables({ facultyId, displayName, emptyText }: { facultyId?: string; displayName?: string; emptyText?: string }) {
  const q = useQuery({
    queryKey: ["past-semester-timetables", facultyId ?? "me"],
    queryFn: () => getJson<Payload>(`/api/college/semester-archives/faculty${facultyId ? `?facultyId=${encodeURIComponent(facultyId)}` : ""}`),
  });
  const refs = useQuery({
    queryKey: ["past-semester-refs"],
    queryFn: async () => {
      const [c, d] = await Promise.all([fetch("/api/college/courses"), fetchDepartments()]);
      const courses = c.ok ? ((await c.json()) as { courses?: Course[] }).courses ?? [] : [];
      const departments = d.ok ? ((await d.json()) as { departments?: Department[] }).departments ?? [] : [];
      return { courses, departments };
    },
    staleTime: 5 * 60_000,
  });
  const { collegeInfo } = useCollegeInfo();
  const [picked, setPicked] = useState("");
  const [busy, setBusy] = useState(false);
  const semesters = useMemo(() => q.data?.semesters ?? [], [q.data]);
  const sem = semesters.find((s) => s.id === picked) ?? semesters[0];
  const name = displayName || q.data?.faculty.name || "";

  const html = useMemo(() => {
    if (!sem) return "";
    const slots = filterFacultyTimetableSlots(sem.slots);
    const timeOf = new Map(sem.timing.periods.map((p) => [p.period, p]));
    const maxPeriod = slots.reduce((m, s) => (isAfterCollegePeriod(s.periodNumber) ? m : Math.max(m, s.periodNumber)), sem.timing.periods.length);
    const breaks = new Set(sem.timing.breaksAfter);
    return buildFacultyTimetablePdfHtml({
      facultyName: name,
      departmentName: q.data?.faculty.department,
      semesterLabel: String(sem.semester),
      weekStart: new Date(`${sem.classWorkStart}T00:00:00`),
      weekEnd: new Date(`${sem.classWorkEnd}T00:00:00`),
      days: DAYS,
      periods: Array.from({ length: maxPeriod }, (_, i) => i + 1),
      slots,
      assignmentById: new Map(sem.assignments.map((a) => [a.id, a])),
      periodTimeFor: (_c, _y, period) => timeOf.get(period),
      breakAfter: () => breaks,
      courseCodeById: new Map((refs.data?.courses ?? []).map((c) => [c.id, c.code || c.name])),
      departments: refs.data?.departments ?? [],
      formatDMY,
      college: collegeInfo ?? undefined,
      title: `Time Table : ${sem.academicYear} ${romanYear(sem.year)} Year Semester ${semLabel(sem.semester, sem.year)} (Past)`,
    });
  }, [sem, name, q.data, refs.data, collegeInfo]);

  async function downloadPdf() {
    if (!sem || !html) return;
    setBusy(true);
    try {
      const safe = (name || "Faculty").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "");
      await renderHtmlToPdf(html, `Past-Timetable-${safe}-Sem${sem.semester}-${sem.academicYear}.pdf`);
      toast({ title: "Timetable downloaded." });
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to download the timetable.", description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  const teaching = (sem?.assignments ?? []).filter(isTeaching);
  const hours = teaching.reduce((n, a) => n + (Number(a.hoursPerWeek) || 0), 0);

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4" />Past Semesters</CardTitle>
        <p className="text-sm text-muted-foreground">Timetables and teaching load of semesters whose class work has ended, as they stood. View only - not counted in the current workload.</p>
      </CardHeader>
      <CardContent className="space-y-4">
        {q.isLoading ? <p className="text-sm text-muted-foreground">Loading past semesters...</p>
          : q.isError ? <p className="text-sm text-destructive">{(q.error as Error).message}</p>
          : !sem ? <p className="text-sm text-muted-foreground">{emptyText ?? "No past semesters yet. A semester appears here the day after its class work ends."}</p>
          : (
            <>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[18rem] flex-1">
                  <label htmlFor="past-sem" className="mb-1 block text-xs font-medium text-muted-foreground">Semester</label>
                  <select id="past-sem" className="h-9 w-full rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30" value={sem.id} onChange={(e) => setPicked(e.target.value)}>
                    {semesters.map((s) => <option key={s.id} value={s.id}>{label(s)}</option>)}
                  </select>
                </div>
                <Button variant="outline" size="sm" className="h-9" disabled={busy || !html} onClick={() => void downloadPdf()}>
                  <FileDown className="mr-1.5 h-3.5 w-3.5" />{busy ? "Generating PDF..." : "PDF"}
                </Button>
              </div>
              <div className="flex flex-wrap gap-2 text-xs">
                <Badge variant="outline">Class work {dmy(sem.classWorkStart)} to {dmy(sem.classWorkEnd)}</Badge>
                <Badge variant="outline">Semester ended {dmy(sem.end)}</Badge>
                <Badge variant="secondary">{teaching.length} subject{teaching.length === 1 ? "" : "s"} · {hours} hours a week</Badge>
              </div>
              {teaching.length > 0 && (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
                      <tr><th className="px-3 py-2 font-medium">Section</th><th className="px-3 py-2 font-medium">Subject</th><th className="px-3 py-2 text-right font-medium">Hours a Week</th></tr>
                    </thead>
                    <tbody className="divide-y">
                      {teaching.map((a) => (
                        <tr key={a.id}>
                          <td className="px-3 py-2">{a.sectionName ?? ""}{a.labBatch ? ` (${a.labBatch})` : ""}</td>
                          <td className="px-3 py-2">{a.subjectName}{a.subjectCode ? <span className="text-muted-foreground"> · {a.subjectCode}</span> : null}</td>
                          <td className="px-3 py-2 text-right tabular-nums">{a.hoursPerWeek ?? "-"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {sem.slots.length > 0
                ? <TimetableSheetPreview html={html} title="Past Time Table" />
                : <p className="text-sm text-muted-foreground">No periods were placed on the timetable in this semester.</p>}
            </>
          )}
      </CardContent>
    </Card>
  );
}
