"use client";

import { useQuery } from "@tanstack/react-query";
import { Ban, CalendarOff, CheckCircle2, Clock, HelpCircle, RefreshCw, ShieldCheck, XCircle, type LucideIcon } from "lucide-react";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { getJson, hhmm12 } from "@/components/dashboard/DashboardParts";
import { useTodayHoliday } from "@/components/timetable/TodayHolidayBanner";
import { useAuthStore } from "@/store/authStore";
import { cn, dmy } from "@/lib/utils";
import { STUDENT_ATTENDANCE_MARK_LABELS } from "@/types";
import type { TodayAttendance, TodayAttendanceRow, TodayPeriodStatus } from "@/lib/studentAttendance/todayStatus";

interface Payload {
  student: { name: string } | null;
  message?: string;
  date?: string;
  now?: string;
  day?: string | null;
  hasSection?: boolean;
  hasTiming?: boolean;
  className?: string;
  attendance?: TodayAttendance;
}

const STATUS: Record<TodayPeriodStatus, { label: string; variant: BadgeProps["variant"]; className?: string; icon: LucideIcon }> = {
  PRESENT: { label: STUDENT_ATTENDANCE_MARK_LABELS.PRESENT, variant: "approved", icon: CheckCircle2 },
  ABSENT: { label: STUDENT_ATTENDANCE_MARK_LABELS.ABSENT, variant: "rejected", icon: XCircle },
  ON_DUTY: { label: STUDENT_ATTENDANCE_MARK_LABELS.ON_DUTY, variant: "in_progress", icon: ShieldCheck },
  NOT_MARKED: { label: "Not Marked Yet", variant: "pending", icon: HelpCircle },
  UPCOMING: { label: "Upcoming", variant: "outline", className: "text-muted-foreground", icon: Clock },
};

/** The student's own marks today, period by period. One request when opened; Refresh asks again (the server shares marks for a minute). */
export function StudentTodayAttendance() {
  const uid = useAuthStore((s) => s.user?.uid ?? "");
  const holiday = useTodayHoliday();
  const { data, isPending, isError, error, isFetching, refetch } = useQuery({
    queryKey: ["student-today-attendance", uid],
    queryFn: () => getJson<Payload>("/api/college/student/me/today?view=attendance"),
    enabled: !!uid,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  if (isPending) {
    return (
      <div className="space-y-4" aria-busy="true" aria-label="Loading today's attendance">
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[0, 1, 2, 3].map((i) => <div key={i} className="h-20 animate-shimmer rounded-xl border bg-muted" />)}
        </div>
        <div className="h-80 animate-shimmer rounded-xl border bg-muted" />
      </div>
    );
  }
  if (isError) {
    return (
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-sm text-destructive">{error.message === "Unable to load" ? "Unable to load today's attendance. Check your connection and try again." : error.message}</p>
        <Button variant="outline" onClick={() => void refetch()} disabled={isFetching}>Try Again</Button>
      </Card>
    );
  }

  const rows = data.attendance?.rows ?? [];
  const summary = data.attendance?.summary;
  const isHoliday = holiday?.holiday === true;
  // A class taken on a holiday is still shown; the periods nobody will take are not.
  const shown = isHoliday ? rows.filter((r) => r.status !== "NOT_MARKED" && r.status !== "UPCOMING") : rows;
  const empty = data.student === null ? data.message
    : isHoliday ? `Today is a holiday${holiday.reason ? `: ${holiday.reason}` : ""}.`
    : data.day === null ? "Today is Sunday. No classes are scheduled."
    : !data.hasSection ? "You are not in a section yet. Contact your College Office."
    : !data.hasTiming ? "The class timings of your year are not set yet. Contact your College Office."
    : "No periods are on your timetable today.";

  return (
    <div className="space-y-4" aria-busy={isFetching}>
      {summary && shown.length > 0 && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Tile label="Attended" value={`${summary.attended} / ${summary.held}`} hint="of the periods marked so far" />
          <Tile label="Absent" value={summary.absent} hint={summary.absent === 1 ? "period" : "periods"} />
          <Tile label="Permission" value={summary.permission} hint="counted as attended" />
          <Tile label="Not Marked Yet" value={isHoliday ? 0 : summary.notMarked} hint={isHoliday ? "holiday" : `${summary.upcoming} upcoming`} />
        </div>
      )}

      <Card className="overflow-hidden">
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <div className="min-w-0">
            <h2 className="text-lg font-semibold tracking-tight">Today Attendance</h2>
            <p className="text-xs text-muted-foreground">
              {[data.date && dmy(data.date), data.className, data.now && `as of ${hhmm12(data.now)}`].filter(Boolean).join(" · ")}
            </p>
          </div>
          <Button variant="outline" size="icon" className="size-10 shrink-0" aria-label="Refresh today's attendance" onClick={() => void refetch()} disabled={isFetching}>
            <RefreshCw className={cn("size-4", isFetching && "animate-spin")} />
          </Button>
        </div>
        {shown.length === 0 ? (
          <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
            {data.student === null ? <Ban className="size-5" /> : <CalendarOff className="size-5" />}
            <p>{empty}</p>
          </div>
        ) : (
          <ul className="divide-y">{shown.map((r) => <PeriodRow key={r.key} row={r} />)}</ul>
        )}
      </Card>
      {shown.some((r) => r.programme) && (
        <p className="text-xs text-muted-foreground">Honors and Minor periods are not part of the Attended, Absent and Permission counts.</p>
      )}
    </div>
  );
}

function Tile({ label, value, hint }: { label: string; value: string | number; hint: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{hint}</p>
    </Card>
  );
}

function PeriodRow({ row }: { row: TodayAttendanceRow }) {
  const s = STATUS[row.status];
  const Icon = s.icon;
  const time = row.startTime && row.endTime ? `${hhmm12(row.startTime)} - ${hhmm12(row.endTime)}` : "";
  const details = [time, row.faculty, row.room && `Room ${row.room}`, row.labBatch, row.programme && "Honors / Minor"].filter(Boolean).join(" · ");
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <span className="grid size-10 shrink-0 place-items-center rounded-md border bg-muted text-sm font-semibold tabular-nums" aria-label={`Period ${row.periodNumber}`}>
        P{row.periodNumber}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium" title={row.subjectName}>
          {row.code}
          {row.subjectName && row.subjectName !== row.code && <span className="font-normal text-muted-foreground"> · {row.subjectName}</span>}
        </p>
        {details && <p className="break-words text-xs text-muted-foreground">{details}</p>}
      </div>
      <div className="flex max-w-[45%] shrink-0 flex-col items-end gap-1 text-right">
        <Badge variant={s.variant} className={cn("gap-1 whitespace-nowrap", s.className)}><Icon className="size-4" aria-hidden />{s.label}</Badge>
        {row.note && <span className="text-xs text-muted-foreground">{row.note}</span>}
      </div>
    </li>
  );
}
