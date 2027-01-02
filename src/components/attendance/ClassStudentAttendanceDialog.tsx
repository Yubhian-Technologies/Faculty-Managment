"use client";

import { useQuery } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ServerDownNotice } from "@/components/shared/ServerDownNotice";
import type { ClassStudentAttendance } from "@/lib/studentAttendance/classStudent";
import { calcPercent } from "@/lib/studentAttendance/percentage";
import { DEFAULT_SHORTAGE_THRESHOLD } from "@/lib/studentAttendance/shortage";
import { groupByCategory } from "@/lib/studentAttendance/subjectCategory";
import { cn, dmy } from "@/lib/utils";

// One student of the faculty's class: the subject it was opened from on top, then the other subjects added up and one by
// one - "absent from everything" or "absent from my class". Only the name stays put; the rest scrolls as one.

export interface ClassStudentTarget { sectionId: string; subjectId: string; studentId: string; name: string; rollNumber: string }

type Subject = ClassStudentAttendance["subjects"][number];

const low = (p: number | null) => p != null && p < DEFAULT_SHORTAGE_THRESHOLD;
const tone = (p: number | null) => (p == null ? "text-muted-foreground" : low(p) ? "text-destructive" : "text-green-700");

async function load(t: ClassStudentTarget): Promise<ClassStudentAttendance> {
  const r = await fetch(`/api/college/student-attendance/class-student?${new URLSearchParams({ sectionId: t.sectionId, subjectId: t.subjectId, studentId: t.studentId })}`);
  const body = (await r.json().catch(() => ({}))) as ClassStudentAttendance & { error?: string };
  if (!r.ok) throw Object.assign(new Error(body.error ?? ""), { status: r.status });
  return body;
}

function Percent({ value, className }: { value: number | null; className?: string }) {
  return (
    <span className={cn("shrink-0 font-semibold tabular-nums", tone(value), className)}>
      {value == null ? "-" : `${value}%`}
      {low(value) && <span className="sr-only"> (below {DEFAULT_SHORTAGE_THRESHOLD}%)</span>}
    </span>
  );
}

/** The share attended, with a notch at the shortage line. Decoration for the figure beside it. */
function Bar({ percent }: { percent: number | null }) {
  return (
    <div aria-hidden className="relative h-2 overflow-hidden rounded-full bg-foreground/10">
      <div className={cn("h-full rounded-full", low(percent) ? "bg-destructive" : "bg-green-600")} style={{ width: `${Math.min(percent ?? 0, 100)}%` }} />
      <span className="absolute inset-y-0 w-0.5 bg-background" style={{ left: `${DEFAULT_SHORTAGE_THRESHOLD}%` }} />
    </div>
  );
}

function ThisSubject({ subject }: { subject: Subject | undefined }) {
  return (
    <section aria-label="This subject" className="space-y-3 rounded-xl bg-primary/10 p-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium text-primary">This Subject</p>
          <p className="text-base font-medium">{subject?.name || subject?.code || "No classes posted"}</p>
          <p className="text-xs tabular-nums text-muted-foreground">{subject?.attended ?? 0} of {subject?.held ?? 0} periods attended</p>
        </div>
        <Percent value={subject?.percent ?? null} className="text-2xl" />
      </div>
      <Bar percent={subject?.percent ?? null} />
    </section>
  );
}

function Total({ label, attended, held }: { label: string; attended: number; held: number }) {
  return (
    <div className="min-w-0 rounded-xl bg-muted p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <Percent value={calcPercent(attended, held)} className="text-2xl" />
      <p className="text-xs tabular-nums text-muted-foreground">{attended} of {held} periods</p>
    </div>
  );
}

function SubjectRow({ subject }: { subject: Subject }) {
  return (
    <li className="space-y-2 py-3">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium">{subject.name || subject.code}</p>
          <p className="text-xs tabular-nums text-muted-foreground">{[subject.code, `${subject.attended} of ${subject.held} periods`].filter(Boolean).join(" · ")}</p>
        </div>
        <Percent value={subject.percent} className="text-sm" />
      </div>
      <Bar percent={subject.percent} />
    </li>
  );
}

function Report({ data }: { data: ClassStudentAttendance }) {
  const others = data.subjects.filter((s) => s.subjectId !== data.subjectId);
  const sum = others.reduce((a, s) => ({ held: a.held + s.held, attended: a.attended + s.attended }), { held: 0, attended: 0 });
  const groups = groupByCategory(others);
  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <ThisSubject subject={data.subjects.find((s) => s.subjectId === data.subjectId)} />
        <div className="grid grid-cols-2 gap-3">
          <Total label="Other Subjects" attended={sum.attended} held={sum.held} />
          <Total label="Overall" attended={data.total.attended} held={data.total.held} />
        </div>
      </div>

      {others.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted-foreground">No attendance is posted in other subjects for these dates.</p>
      ) : groups.map((group) => (
        <section key={group.key}>
          <h3 className="text-xs font-medium text-muted-foreground">{group.heading}</h3>
          <ul className="divide-y">
            {group.rows.map((s) => <SubjectRow key={s.subjectId} subject={s} />)}
          </ul>
        </section>
      ))}
    </div>
  );
}

function Loading() {
  return (
    <div aria-busy="true" aria-label="Loading attendance" className="space-y-3">
      <div className="h-28 animate-shimmer rounded-xl bg-muted" />
      <div className="grid grid-cols-2 gap-3">
        <div className="h-24 animate-shimmer rounded-xl bg-muted" />
        <div className="h-24 animate-shimmer rounded-xl bg-muted" />
      </div>
      {[0, 1, 2].map((i) => <div key={i} className="h-12 animate-shimmer rounded-md bg-muted" />)}
    </div>
  );
}

export function ClassStudentAttendanceDialog({ target, onClose }: { target: ClassStudentTarget | null; onClose: () => void }) {
  const { data, error, isError, refetch } = useQuery({
    queryKey: ["class-student-attendance", target?.sectionId, target?.subjectId, target?.studentId],
    queryFn: () => load(target!),
    enabled: !!target, staleTime: 2 * 60_000, retry: 0,
  });
  const denied = (error as { status?: number } | null)?.status === 403;
  const scope = data?.scope;
  const period = [scope?.label, scope?.from && scope.to ? `${dmy(scope.from)} to ${dmy(scope.to)}` : ""].filter(Boolean).join(", ");

  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="mx-0 flex max-h-[85vh] w-[calc(100%-2rem)] flex-col gap-0 overflow-hidden rounded-xl p-0 sm:max-w-xl">
        <DialogHeader className="space-y-1 border-b px-4 pb-4 pr-12 pt-4 text-left sm:px-6 sm:pr-12">
          <DialogTitle className="text-lg leading-snug">{target?.name || "Student"}</DialogTitle>
          <DialogDescription className="text-xs">
            {target?.rollNumber}
            {period && <span className="block">{period}</span>}
          </DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {denied ? <p className="text-sm text-muted-foreground">{(error as Error).message}</p>
            : isError ? <ServerDownNotice what="this student's attendance" compact onRetry={() => void refetch()} />
              : data ? <Report data={data} />
                : <Loading />}
        </div>
      </DialogContent>
    </Dialog>
  );
}
