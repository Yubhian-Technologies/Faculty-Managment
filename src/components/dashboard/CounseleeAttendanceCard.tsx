"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Users } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { ServerDownNotice } from "@/components/shared/ServerDownNotice";
import type { AttendanceWatch } from "@/lib/mentoring/attendanceWatch";
import type { MenteeSummary } from "@/types/mentoring";

// "My Counselees": the counsellor's daily check on the faculty dashboard - who is absent today and who is below 75%.
// Shown only to someone who has counselees; each row opens that student's counselling page.

const load = async (): Promise<AttendanceWatch> => {
  const r = await fetch("/api/college/mentoring/attendance-watch");
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as AttendanceWatch;
};

export function CounseleeAttendanceCard({ uid, basePath }: { uid: string; basePath: string }) {
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ["counselee-attendance", uid], queryFn: load, enabled: !!uid, staleTime: 2 * 60_000, retry: 0 });

  // Nothing is drawn while loading: most faculty without counselees must not see a card flash and vanish.
  if (isLoading || (data && data.counselees === 0)) return null;

  return (
    <Card className="rounded-2xl">
      <CardContent className="p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-2 font-semibold"><Users className="h-4 w-4 text-primary" />My Counselees{data ? ` (${data.counselees})` : ""}</h2>
          <Link href={basePath} className="text-xs font-medium text-primary hover:underline">View All →</Link>
        </div>
        {isError || !data ? <ServerDownNotice what="your counselees' attendance" compact onRetry={() => void refetch()} /> : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <StudentList title="Absent Today" count={data.absent.length}
              empty={data.markedToday === 0 ? "No attendance is marked for your counselees yet today." : "No counselee is marked absent today."}>
              {data.absent.map((s) => (
                <Row key={s.id} student={s} href={`${basePath}/${s.id}`}
                  value={s.absentPeriods.length === s.markedPeriods ? "All periods" : `P${s.absentPeriods.join(", ")}`}
                  note={`${s.absentPeriods.length} of ${s.markedPeriods} marked`} />
              ))}
            </StudentList>
            <StudentList title={`Below ${data.threshold}% Attendance`} count={data.low.length} empty={`No counselee is below ${data.threshold}% this semester.`}>
              {data.low.map((s) => (
                <Row key={s.id} student={s} href={`${basePath}/${s.id}`} value={`${s.percent}%`} note={`${s.attended} / ${s.held} periods`} />
              ))}
            </StudentList>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function StudentList({ title, count, empty, children }: { title: string; count: number; empty: string; children: ReactNode }) {
  return (
    <section className="min-w-0 rounded-xl border" aria-label={title}>
      <h3 className="flex items-center justify-between gap-2 border-b px-3 py-2 text-sm font-medium">
        {title}
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums ${count ? "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300" : "bg-muted text-muted-foreground"}`}>{count}</span>
      </h3>
      {count === 0 ? <p className="px-3 py-6 text-center text-sm text-muted-foreground">{empty}</p> : <ul className="max-h-80 divide-y overflow-y-auto">{children}</ul>}
    </section>
  );
}

function Row({ student: s, href, value, note }: { student: MenteeSummary; href: string; value: string; note: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{s.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{s.rollNumber} · {s.department}{s.section ? ` - ${s.section}` : ""}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-sm font-semibold tabular-nums text-red-700 dark:text-red-400">{value}</span>
          <span className="block text-xs text-muted-foreground">{note}</span>
        </span>
      </Link>
    </li>
  );
}
