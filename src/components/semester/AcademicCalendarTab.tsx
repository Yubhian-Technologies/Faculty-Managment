"use client";

import { useState } from "react";
import { CalendarDays, Pencil, Plus, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { ROMAN, resolveSemester } from "@/lib/college/academicCalendar";
import { academicSessionLabel, currentAcademicStartYear, recentAcademicSessions } from "@/lib/college/academicSession";
import { CalendarEditor, selectClass } from "./CalendarEditor";
import { useCalendarData } from "./useCalendarData";

// Semester Changeover > Academic Calendar: one calendar per programme + year of study + academic year, shared by the
// departments that follow it (ticked at the end of the form). Principal / College Admin edit; others view.

export function AcademicCalendarTab({ canEdit }: { canEdit: boolean }) {
  const [catalogId, setCatalogId] = useState("");
  const [year, setYear] = useState(0);
  const [academicYear, setAcademicYear] = useState(academicSessionLabel(currentAcademicStartYear()));
  const [editing, setEditing] = useState<string | null>(null); // "new" | calendar id
  const { programmes, calendars, departments, reload } = useCalendarData(catalogId, year);
  const programme = programmes?.find((p) => p.catalogId === catalogId);
  const sessions = recentAcademicSessions();
  const mine = (calendars ?? []).filter((c) => c.academicYear === academicYear && c.year === year);
  const open = editing === "new" ? null : mine.find((c) => c.id === editing) ?? null;

  async function remove(id: string) {
    const res = await fetch(`/api/college/semester-changeover/calendar?id=${encodeURIComponent(id)}`, { method: "DELETE" });
    const d = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) { toast({ variant: "destructive", title: d.error ?? "Unable to delete the calendar." }); return; }
    toast({ variant: "success", title: "Calendar deleted. Semester dates already saved are unchanged." });
    setEditing(null); reload();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base"><CalendarDays className="h-4 w-4" />Academic Calendar</CardTitle>
        <CardDescription>Enter the printed calendar of a year of study once for an academic year, then tick the departments that follow it. A department that needs different dates gets its own on Semester Configuration.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-3">
          <div className="min-w-[14rem] flex-1 space-y-1 sm:max-w-sm"><Label className="text-xs">Programme</Label>
            <select className={selectClass} value={catalogId} onChange={(e) => { setCatalogId(e.target.value); setYear(0); setEditing(null); }}>
              <option value="">{programmes === null ? "Loading..." : "Select a programme"}</option>
              {(programmes ?? []).map((p) => <option key={p.catalogId} value={p.catalogId}>{p.name}</option>)}
            </select>
          </div>
          <div className="w-32 space-y-1"><Label className="text-xs">Year</Label>
            <select className={selectClass} value={year || ""} disabled={!programme} onChange={(e) => { setYear(Number(e.target.value)); setEditing(null); }}>
              <option value="">Select</option>
              {(programme?.years ?? []).map((y) => <option key={y} value={y}>{ROMAN[y] ?? y} Year</option>)}
            </select>
          </div>
          <div className="w-36 space-y-1"><Label className="text-xs">Academic Year</Label>
            <select className={selectClass} value={academicYear} onChange={(e) => { setAcademicYear(e.target.value); setEditing(null); }}>
              {[...new Set([academicYear, ...sessions])].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>

        {programme && year > 0 && calendars === null && <p className="text-sm text-muted-foreground">Loading...</p>}
        {programme && year > 0 && calendars && departments && !editing && (
          <div className="space-y-3">
            {mine.length === 0 && <p className="text-sm text-muted-foreground">No calendar for {ROMAN[year]} {programme.name}, {academicYear} yet.</p>}
            {mine.map((c) => {
              const ok = c.semesters.every((s) => resolveSemester(s).ok);
              return (
                <div key={c.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                  <div className="text-sm">
                    <p className="font-medium">{ROMAN[c.year]} {c.programme}, {c.academicYear}{c.batch ? ` (${c.batch} batch)` : ""}</p>
                    <p className="text-xs text-muted-foreground">
                      {c.courseIds.length} department{c.courseIds.length === 1 ? "" : "s"}: {c.courseIds.map((id) => departments.find((d) => d.courseId === id)?.department ?? "").filter(Boolean).join(", ") || "none ticked"}
                      {c.issuedOn ? ` · dated ${dmy(c.issuedOn)}` : ""}{ok ? "" : " · semester dates not chosen yet"}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setEditing(c.id)}><Pencil className="mr-1 h-3.5 w-3.5" />{canEdit ? "Edit" : "View"}</Button>
                    {canEdit && <Button size="sm" variant="ghost" aria-label="Delete calendar" onClick={() => { if (window.confirm("Delete this calendar? Semester dates already saved stay as they are.")) void remove(c.id); }}><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                </div>
              );
            })}
            {canEdit && <Button onClick={() => setEditing("new")}><Plus className="mr-1 h-4 w-4" />New Calendar</Button>}
          </div>
        )}
        {programme && year > 0 && calendars && departments && editing && (
          <CalendarEditor key={`${editing}-${open?.rev ?? 0}`} programme={programme} year={year} academicYear={academicYear} initial={open} mode="year"
            departments={departments} siblings={mine} canEdit={canEdit} onSaved={() => { setEditing(null); reload(); }} onCancel={() => setEditing(null)} />
        )}
      </CardContent>
    </Card>
  );
}
