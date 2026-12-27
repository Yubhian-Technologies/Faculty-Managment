"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { CalendarClock } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { ServerDownNotice } from "@/components/shared/ServerDownNotice";
import { effectiveStatus } from "@/lib/attendance/pendingDay";
import { ATTENDANCE_STATUS_LABELS, type AttendanceStatus } from "@/types/attendance";
import type { MyDayClass } from "@/app/api/college/student-attendance/my-day/route";

// A past day on the Faculty dashboard (the date box): the person's own attendance that day and their classes, each
// with whether its attendance was posted. View only - marking stays on Mark Attendance / Late Marking.

const getJson = async <T,>(url: string): Promise<T> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as T;
};
const hhmm12 = (hhmm: string) => {
  if (!hhmm) return "";
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};
type DayRecord = { date: unknown; status: string; checkIn?: string | null; checkOut?: string | null; remarks?: string | null; leaveTypeLabel?: string | null; regularization?: unknown; forgotCheckOut?: { status?: string } | null };

function recordDay(d: unknown): string | null {
  if (typeof d === "string") return d.slice(0, 10);
  const o = d as { _seconds?: number; seconds?: number } | null;
  const s = o?._seconds ?? o?.seconds;
  return typeof s === "number" ? new Date(s * 1000 + 330 * 60_000).toISOString().slice(0, 10) : null;
}

/** The day's own attendance in a few words: times when checked in, else the status (holidays with their name). */
export function dayAttendanceText(rec: DayRecord | undefined): string {
  if (!rec) return "Nothing recorded";
  const status = effectiveStatus(rec);
  const label = ATTENDANCE_STATUS_LABELS[status as AttendanceStatus] ?? status;
  if (rec.checkIn) return `In ${hhmm12(rec.checkIn)}${rec.checkOut ? ` · out ${hhmm12(rec.checkOut)}` : ""}${status === "PRESENT" ? "" : ` · ${label}`}`;
  if (status === "ON_LEAVE" && rec.leaveTypeLabel) return `${label} (${rec.leaveTypeLabel})`;
  if ((status === "HOLIDAY" || status === "WEEKEND") && rec.remarks) return `${label} (${rec.remarks})`;
  return label;
}

export function FacultyPastDayCard({ uid, date, label, showClasses, showAttendance }: {
  uid: string; date: string; label: string; showClasses: boolean; showAttendance: boolean;
}) {
  const [y, m] = date.split("-").map(Number);
  const classes = useQuery({
    queryKey: ["faculty-home", "my-day", uid, date], enabled: !!uid && showClasses, staleTime: 10 * 60_000, retry: 0,
    queryFn: () => getJson<{ classes?: MyDayClass[]; noClassReason?: string }>(`/api/college/student-attendance/my-day?date=${date}`),
  });
  // The month's records (the same call My Attendance makes); the home page's own copy is used when it is this month.
  const month = useQuery({
    queryKey: ["faculty-home", "attendance-month", uid, y, m], enabled: !!uid && showAttendance, staleTime: 10 * 60_000, retry: 0,
    queryFn: () => getJson<{ records?: DayRecord[] }>(`/api/college/attendance?year=${y}&month=${m}`),
  });
  const rec = (month.data?.records ?? []).find((r) => recordDay(r.date) === date);
  const list = classes.data?.classes ?? [];
  const posted = list.filter((c) => c.posted).length;

  return (
    <Card className="rounded-2xl lg:col-span-5"><CardContent className="p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 font-semibold"><CalendarClock className="h-4 w-4 text-primary" />Classes on {label}</h2>
        {showClasses && <Link href="/panel/mark-attendance" className="text-xs text-primary hover:underline">Mark Attendance</Link>}
      </div>
      {showAttendance && (
        <p className="mb-3 rounded-lg bg-muted/50 px-3 py-2 text-sm">
          <span className="text-muted-foreground">My Attendance: </span>
          <span className="font-medium">{month.isLoading ? "..." : month.isError ? "Unable to load" : dayAttendanceText(rec)}</span>
        </p>
      )}
      {showClasses && (classes.isLoading ? <div className="h-24 animate-pulse rounded-lg bg-muted" /> : classes.isError ? (
        <ServerDownNotice what="the day's classes" compact onRetry={() => void classes.refetch()} />
      ) : list.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{classes.data?.noClassReason ? `No classes on ${label} - ${classes.data.noClassReason}.` : `No classes on your timetable on ${label}.`}</p>
      ) : (
        <>
          <p className="mb-2 text-xs text-muted-foreground">{posted} of {list.length} posted</p>
          <ul className="divide-y text-sm">
            {list.map((c) => (
              <li key={c.key} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate font-medium">P{c.periodNumber} · {c.subjectName}</p>
                  <p className="text-xs text-muted-foreground">{c.sectionName}{c.startTime ? ` · ${hhmm12(c.startTime)} - ${hhmm12(c.endTime)}` : ""}{c.classroom ? ` · ${c.classroom}` : ""}</p>
                </div>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.posted ? "bg-emerald-100 text-emerald-800" : "bg-red-100 text-red-800"}`}>
                  {c.posted ? (c.postedBy ? `Posted by ${c.postedBy}` : "Posted") : "Not Posted"}
                </span>
              </li>
            ))}
          </ul>
        </>
      ))}
    </CardContent></Card>
  );
}
