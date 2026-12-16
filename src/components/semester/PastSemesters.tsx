"use client";

import { useEffect, useMemo, useState } from "react";
import { History } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { semesterLabel } from "@/lib/college/semesterDates";
import type { ArchivedAssignment, ArchivedSlot, SemesterArchive } from "@/lib/college/semesterArchive";
import { semLabel } from "@/lib/academic/format";

// Past Semesters: the frozen copy of each finished semester (api/college/semester-archives) - teaching load per
// faculty member, and per section the teaching assignments and timetable as they stood. Read-only.

interface ListRow { id: string; courseName: string; year: number; semester: number; academicYear: string; start: string; end: string; sections: number; faculty: number }
interface SectionCopy { id: string; sectionName: string; department: string; assignments: ArchivedAssignment[]; slots: ArchivedSlot[] }
const selectClass = "h-9 w-full rounded-md border bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";
const DAYS = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];
const DAY_LABEL: Record<string, string> = { MON: "Monday", TUE: "Tuesday", WED: "Wednesday", THU: "Thursday", FRI: "Friday", SAT: "Saturday" };

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  const d = (await r.json().catch(() => ({}))) as T & { error?: string };
  if (!r.ok) throw new Error(d.error ?? "Unable to load. Try again.");
  return d;
}

export function PastSemesters() {
  const [list, setList] = useState<ListRow[] | null>(null);
  const [id, setId] = useState("");
  const [detail, setDetail] = useState<{ archive: SemesterArchive; sections: SectionCopy[] } | null>(null);
  const [sectionId, setSectionId] = useState("");

  useEffect(() => {
    getJson<{ archives: ListRow[] }>("/api/college/semester-archives")
      .then((d) => setList(d.archives))
      .catch((e: Error) => { setList([]); toast({ variant: "destructive", title: e.message }); });
  }, []);

  useEffect(() => {
    if (!id) return;
    let live = true;
    getJson<{ archive: SemesterArchive; sections: SectionCopy[] }>(`/api/college/semester-archives?id=${encodeURIComponent(id)}`)
      .then((d) => { if (live) { setDetail(d); setSectionId(d.sections[0]?.id ?? ""); } })
      .catch((e: Error) => { if (live) toast({ variant: "destructive", title: e.message }); });
    return () => { live = false; };
  }, [id]);

  const shown = detail?.archive.id === id ? detail : null;
  const section = shown?.sections.find((s) => s.id === sectionId) ?? null;
  const periods = useMemo(() => [...new Set((section?.slots ?? []).map((s) => s.periodNumber))].sort((a, b) => a - b), [section]);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><History className="h-4 w-4" />Past Semesters</CardTitle>
        <CardDescription>Each finished semester as it stood at its Semester End: the timetable, teaching assignments and teaching load. Read-only; kept for as long as needed.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {list && list.length === 0 && <p className="text-sm text-muted-foreground">No semester has been archived yet. A semester is archived the night after its Semester End.</p>}
        {list && list.length > 0 && (
          <div className="max-w-xl space-y-1"><Label className="text-xs">Semester</Label>
            <select className={selectClass} value={id} onChange={(e) => setId(e.target.value)}>
              <option value="">Select a semester</option>
              {list.map((r) => (
                <option key={r.id} value={r.id}>{r.academicYear || dmy(r.start)} - {r.courseName} Year {r.year}, Semester {semLabel(r.semester, r.year)} ({semesterLabel(r.semester)})</option>
              ))}
            </select>
          </div>
        )}

        {shown && (
          <>
            <p className="text-sm text-muted-foreground">
              Semester {dmy(shown.archive.start)} to {dmy(shown.archive.end)}; class work {dmy(shown.archive.classWorkStart)} to {dmy(shown.archive.classWorkEnd)}.
            </p>

            <div className="space-y-2">
              <p className="text-sm font-medium">Teaching Load</p>
              {shown.archive.facultyLoad.length === 0 ? <p className="text-sm text-muted-foreground">No teaching assignments were recorded for this semester.</p> : (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Faculty</th><th className="px-3 py-2 font-medium">Subjects</th><th className="px-3 py-2 font-medium">Hours per Week</th></tr></thead>
                    <tbody className="divide-y">
                      {shown.archive.facultyLoad.map((f) => (
                        <tr key={f.facultyId}><td className="px-3 py-2">{f.facultyName}</td><td className="px-3 py-2 tabular-nums">{f.subjects}</td><td className="px-3 py-2 tabular-nums">{f.hours}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {shown.sections.length > 0 && (
              <div className="space-y-3">
                <div className="max-w-xs space-y-1"><Label className="text-xs">Section</Label>
                  <select className={selectClass} value={sectionId} onChange={(e) => setSectionId(e.target.value)}>
                    {shown.sections.map((s) => <option key={s.id} value={s.id}>{s.department} - {s.sectionName}</option>)}
                  </select>
                </div>
                {section && (
                  <>
                    <div className="overflow-x-auto rounded-md border">
                      <table className="w-full text-sm">
                        <thead className="bg-muted/50 text-left text-xs text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Subject</th><th className="px-3 py-2 font-medium">Faculty</th><th className="px-3 py-2 font-medium">Hours per Week</th></tr></thead>
                        <tbody className="divide-y">
                          {section.assignments.length === 0 && <tr><td colSpan={3} className="px-3 py-3 text-muted-foreground">No teaching assignments.</td></tr>}
                          {section.assignments.map((a) => (
                            <tr key={a.id}><td className="px-3 py-2">{a.subjectName}{a.subjectCode ? ` (${a.subjectCode})` : ""}{a.labBatch ? ` - ${a.labBatch}` : ""}</td><td className="px-3 py-2">{a.facultyName}</td><td className="px-3 py-2 tabular-nums">{a.hoursPerWeek}</td></tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {section.slots.length > 0 && (
                      <div className="overflow-x-auto rounded-md border">
                        <table className="w-full text-xs">
                          <thead className="bg-muted/50 text-left text-muted-foreground"><tr><th className="px-2 py-2 font-medium">Day</th>{periods.map((p) => <th key={p} className="px-2 py-2 font-medium">Period {p}</th>)}</tr></thead>
                          <tbody className="divide-y">
                            {DAYS.filter((d) => section.slots.some((s) => s.day === d)).map((d) => (
                              <tr key={d}>
                                <td className="px-2 py-2 font-medium">{DAY_LABEL[d]}</td>
                                {periods.map((p) => (
                                  <td key={p} className="px-2 py-2 align-top">
                                    {section.slots.filter((s) => s.day === d && s.periodNumber === p).map((s, i) => (
                                      <div key={i}>{s.subjectName}<div className="text-muted-foreground">{s.facultyName}{s.labBatch ? ` (${s.labBatch})` : ""}</div></div>
                                    ))}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
