"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { TimetableSheetPreview } from "@/components/timetable/TimetableSheetPreview";
import { useAuth } from "@/hooks/useAuth";
import { useCollegeInfo } from "@/hooks/useCollegeInfo";
import { useFacultyDisplayNames } from "@/hooks/useFacultyDisplayNames";
import { fetchDepartments } from "@/lib/client/departmentsFetch";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { buildFacultyTimetablePdfHtml, romanYear } from "@/lib/timetable/facultyTimetablePdf";
import { filterFacultyTimetableSlots } from "@/lib/timetable/facultyTimetableSlots";
import { dmy, formatDMY } from "@/lib/utils";
import type { Course, CourseYearTiming, DayOfWeek, Department, TeachingAssignment, TimetableSlot } from "@/types";
import { semLabel } from "@/lib/academic/format";
import { isAfterCollegePeriod } from "@/lib/timetable/afterCollegePeriods";

// "My Timetable": the semesters that have not started yet, as soon as the HOD has placed their periods - one sheet per
// course-year semester, view only, labelled with its Class-Work Start. `GET teaching-assignments?upcoming=1` returns the
// caller's slots of a semester whose class work has not begun (each stamped `upcomingFrom`); nothing here is counted anywhere.

const DAYS: DayOfWeek[] = ["MON", "TUE", "WED", "THU", "FRI", "SAT"];
type Slot = TimetableSlot & { id: string; upcomingFrom?: string };

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error ?? "Unable to load the upcoming timetable.");
  return d as T;
}

interface Group { key: string; courseId: string; year: number; semester: number; from: string; slots: Slot[] }

export function UpcomingSemesterTimetables({ emptyText }: { emptyText?: string } = {}) {
  const { user } = useAuth();
  const { nameFor } = useFacultyDisplayNames();
  const { collegeInfo } = useCollegeInfo();

  const q = useQuery({
    queryKey: ["upcoming-semester-timetables"],
    queryFn: async () => {
      const data = await getJson<{ assignments: (TeachingAssignment & { id: string })[]; timetableSlots: Slot[] }>("/api/college/teaching-assignments?myAssignments=true&upcoming=1");
      const courseIds = Array.from(new Set(data.timetableSlots.map((s) => s.courseId).filter(Boolean))).slice(0, 30);
      const [timings, c, d] = await Promise.all([
        courseIds.length ? getJson<{ timings: CourseYearTiming[] }>(`/api/college/course-year-timings?courseId=${courseIds.join(",")}`).catch(() => ({ timings: [] as CourseYearTiming[] })) : Promise.resolve({ timings: [] as CourseYearTiming[] }),
        fetch("/api/college/courses"),
        fetchDepartments(),
      ]);
      const courses = c.ok ? ((await c.json()) as { courses?: Course[] }).courses ?? [] : [];
      const departments = d.ok ? ((await d.json()) as { departments?: Department[] }).departments ?? [] : [];
      return { ...data, timings: timings.timings ?? [], courses, departments };
    },
    staleTime: 60_000,
  });

  const groups = useMemo<Group[]>(() => {
    const byKey = new Map<string, Group>();
    for (const s of filterFacultyTimetableSlots(q.data?.timetableSlots ?? [])) {
      const key = `${s.courseId}|${s.year}|${s.semester}`;
      const g = byKey.get(key) ?? { key, courseId: s.courseId, year: s.year, semester: Number(s.semester), from: s.upcomingFrom ?? "", slots: [] };
      g.slots.push(s);
      byKey.set(key, g);
    }
    return Array.from(byKey.values()).sort((a, b) => a.from.localeCompare(b.from) || a.semester - b.semester);
  }, [q.data]);

  if (q.isLoading || q.isError || !q.data) return null;
  // Nothing placed for a coming semester: no empty card, unless the page has an Upcoming tab that needs to say so.
  if (groups.length === 0) return emptyText ? <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{emptyText}</p> : null;

  const data = q.data;
  const name = nameFor("individualTimetable", { uid: user?.uid }, user?.name ?? "");
  const assignmentById = new Map(data.assignments.map((a) => [a.id, a as TeachingAssignment]));
  const courseName = (id: string) => data.courses.find((c) => c.id === id)?.name ?? "";

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base"><CalendarClock className="h-4 w-4" aria-hidden /> Upcoming Timetable</CardTitle>
        <p className="text-xs text-muted-foreground">Your periods for semesters that have not started yet. They count once the semester&apos;s class work begins.</p>
      </CardHeader>
      <CardContent className="space-y-6">
        {groups.map((g) => {
          const timing = data.timings.find((t) => t.courseId === g.courseId && t.year === g.year);
          const periodList = timing ? (timing.periods && timing.periods.length > 0 ? timing.periods : defaultPeriodTimings(timing)) : [];
          const breaks = new Set<number>();
          if (timing?.lunchBreak?.afterPeriod != null) breaks.add(timing.lunchBreak.afterPeriod);
          for (const b of timing?.shortBreaks ?? []) breaks.add(b.afterPeriod);
          const maxPeriod = g.slots.reduce((m, s) => (isAfterCollegePeriod(s.periodNumber) ? m : Math.max(m, s.periodNumber)), periodList.length);
          const start = new Date(`${g.from}T00:00:00`);
          const html = buildFacultyTimetablePdfHtml({
            facultyName: name,
            departmentName: user?.department,
            semesterLabel: String(g.semester),
            weekStart: start,
            weekEnd: start,
            days: DAYS,
            periods: Array.from({ length: maxPeriod }, (_, i) => i + 1),
            slots: g.slots,
            assignmentById,
            periodTimeFor: (_c, _y, period) => periodList.find((p) => p.period === period),
            breakAfter: () => breaks,
            courseCodeById: new Map(data.courses.map((c) => [c.id, c.code || c.name])),
            departments: data.departments,
            formatDMY,
            college: collegeInfo ?? undefined,
            title: `Time Table : ${romanYear(g.year)} Year Semester ${semLabel(g.semester, g.year)} (Upcoming)`,
          });
          return (
            <div key={g.key} className="space-y-2">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="font-medium">{courseName(g.courseId)} · {romanYear(g.year)} Year · Semester {semLabel(g.semester, g.year)}</span>
                <Badge variant="outline" className="text-xs">Classes start {dmy(g.from)}</Badge>
              </div>
              <TimetableSheetPreview html={html} title={`Upcoming Timetable - Semester ${semLabel(g.semester, g.year)}`} />
            </div>
          );
        })}
      </CardContent>
    </Card>
  );
}
