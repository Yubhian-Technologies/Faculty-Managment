"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, ChevronRight } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { ServerDownNotice } from "@/components/shared/ServerDownNotice";
import { ClassStudentAttendanceDialog, type ClassStudentTarget } from "@/components/attendance/ClassStudentAttendanceDialog";
import type { ClassWatch, WatchedClass } from "@/lib/studentAttendance/classWatch";

// "My Classes Below 75%": before going to a class, the faculty member sees who is short in THAT subject. One button per
// class (today's first); the list under it follows the picked one; a student opens their attendance in all subjects. Shown only to someone who has classes.

const load = async (): Promise<ClassWatch> => {
  const r = await fetch("/api/college/student-attendance/class-watch");
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as ClassWatch;
};

const nowHHMM = () => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date());
/** The class running now or coming next today; else the first listed. */
const nextClass = (classes: WatchedClass[]) => {
  const now = nowHHMM();
  return classes.find((c) => c.todayPeriods.length > 0 && c.endTime > now) ?? classes[0];
};
const periodsText = (c: WatchedClass) => (c.todayPeriods.length ? `Today P${c.todayPeriods.join(", ")}` : "Not today");

export function ClassShortageCard({ uid }: { uid: string }) {
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["class-shortage", uid], queryFn: load, enabled: !!uid, staleTime: 2 * 60_000, retry: 0 });
  const [picked, setPicked] = useState("");
  const [student, setStudent] = useState<ClassStudentTarget | null>(null);

  // Nothing while loading, and nothing for someone with no classes.
  if (isLoading || (data && data.classes.length === 0)) return null;
  const threshold = data?.threshold ?? 75;
  const current = data ? data.classes.find((c) => c.key === picked) ?? nextClass(data.classes) : undefined;

  return (
    <Card className="rounded-2xl">
      <CardContent className="p-5">
        <h2 className="flex items-center gap-2 font-semibold"><BookOpen className="h-4 w-4 text-primary" />My Classes Below {threshold}%</h2>
        <p className="mb-3 mt-1 text-xs text-muted-foreground">Click a student to view their attendance in other subjects.</p>
        {isError || !data || !current ? <ServerDownNotice what="your classes' attendance" compact onRetry={() => void refetch()} /> : (
          <>
            <div className="flex gap-2 overflow-x-auto pb-2" role="group" aria-label="Class">
              {data.classes.map((c) => (
                <button key={c.key} type="button" aria-pressed={c.key === current.key} onClick={() => setPicked(c.key)}
                  className={`shrink-0 rounded-xl border px-3 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${c.key === current.key ? "border-primary bg-primary/5" : "hover:bg-muted/60"}`}>
                  <span className="flex items-center justify-between gap-3 text-sm font-medium">
                    {c.subjectShort}
                    <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${c.low.length ? "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300" : "bg-muted text-muted-foreground"}`}>{c.hasSemester ? c.low.length : "-"}</span>
                  </span>
                  <span className="block text-xs text-muted-foreground">{c.classLabel}{c.labBatch ? ` · ${c.labBatch}` : ""}</span>
                  <span className={`block text-xs ${c.todayPeriods.length ? "font-medium text-primary" : "text-muted-foreground"}`}>{periodsText(c)}</span>
                </button>
              ))}
            </div>
            <section className="mt-2 rounded-xl border" aria-label={`${current.subjectName}, ${current.classLabel}`}>
              <h3 className="flex flex-wrap items-center justify-between gap-2 border-b px-3 py-2 text-sm font-medium">
                <span className="min-w-0 truncate">{current.subjectName}</span>
                <span className="text-xs font-normal text-muted-foreground">{current.low.length} of {current.students} students</span>
              </h3>
              {current.low.length === 0 ? (
                <p className="px-3 py-6 text-center text-sm text-muted-foreground">
                  {current.hasSemester ? `No student is below ${threshold}% in this subject this semester.` : "Semester dates are not set for this class."}
                </p>
              ) : (
                <ul className="max-h-80 divide-y overflow-y-auto">
                  {current.low.map((s) => (
                    <li key={s.id}>
                      <button type="button" onClick={() => setStudent({ sectionId: current.sectionId, subjectId: current.subjectId, studentId: s.id, name: s.name, rollNumber: s.rollNumber })}
                        aria-label={`Attendance of ${s.name} in all subjects`}
                        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{s.name}</span>
                          <span className="block truncate text-xs text-muted-foreground">{s.rollNumber}</span>
                          {s.mobileNo !== undefined && <span className="block text-xs text-muted-foreground">Mobile No: {s.mobileNo || "Not recorded"}</span>}
                          <span className="block text-xs text-muted-foreground">Counsellor: {s.counsellorName || "Not assigned"}</span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className="block text-sm font-semibold tabular-nums text-red-700 dark:text-red-400">{s.percent}%</span>
                          <span className="block text-xs text-muted-foreground">{s.attended} / {s.held} periods</span>
                        </span>
                        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        )}
      </CardContent>
      <ClassStudentAttendanceDialog target={student} onClose={() => setStudent(null)} />
    </Card>
  );
}
