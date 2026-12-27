"use client";

import { NotCheckedInClassesCard } from "@/components/attendance/NotCheckedInClassesCard";
import Link from "next/link";
import { Suspense, useState, type ReactNode } from "react";
import { useQuery, useQueries } from "@tanstack/react-query";
import { RESEARCH_MODULES } from "@/lib/research/modules";
import {
  ArrowRight, BookOpen, CalendarClock, CalendarDays, CheckCircle2, ClipboardCheck, Clock, FileText,
  GraduationCap, LogIn, Receipt, ShieldCheck, UserCheck,
} from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useAuthStore } from "@/store/authStore";
import { useDashboardDate } from "@/hooks/useDashboardDate";
import { BannerDatePicker, PastDayNote } from "@/components/dashboard/DashboardDateBar";
import { FacultyPastDayCard } from "@/components/dashboard/FacultyPastDayCard";
import { useReadOnlyAccess } from "@/hooks/useReadOnlyAccess";
import { EarlyCheckOutButton } from "@/components/attendance/EarlyCheckOutButton";
import { MarkAttendanceDialog } from "@/components/attendance/MarkAttendanceDialog";
import { useNavVisibility } from "@/hooks/useNavVisibility";
import { useMidPapers } from "@/hooks/useMidPapers";
import { isPathHidden } from "@/components/layout/navConfig";
import { ROLE_DASHBOARD_PATHS, ROLE_LABELS } from "@/types/core";
import { Badge } from "@/components/ui/badge";
import { formatDate } from "@/lib/utils";
import { isLeavePeriodUnfinished } from "@/lib/leave/revocation";
import { approverOf, awaitingApprovalText, decideByText } from "@/lib/leave/approvalWaiting";
import { LEAVE_REQUEST_STATUS_LABELS, LEAVE_TYPE_LABELS, type LeaveRequest, type LeaveRequestStatus } from "@/types/leave";
import { dmy } from "@/lib/utils";
import { groupMissedPeriods, type MissedPeriodLike } from "@/lib/studentAttendance/lateMark";
import { useTodayHoliday } from "@/components/timetable/TodayHolidayBanner";
import { weeklyPeriodCount } from "@/lib/timetable/weeklyPeriodCount";
import { SEAT_BLURB } from "@/components/dashboard/MyDashboardOverview";
import { NeedsAttentionCard, type AttentionItem } from "@/components/dashboard/NeedsAttentionCard";
import { deadlineLabel } from "@/lib/midBank/deadline";
import { ServerDownNotice } from "@/components/shared/ServerDownNotice";
import type { MidBankListItem } from "@/lib/midBank/clientTypes";

// The faculty member's home: today first. Who they are and whether they've checked in; today's classes with what is
// still to mark; only the things waiting on them; real numbers (attendance this month, leave, teaching load); what is
// coming up; and one-tap actions. Every part reads data the app already has, hides itself when it has nothing to show
// or when Navigation Visibility hides its page, and never blocks the rest when one source fails.

const getJson = async <T,>(url: string): Promise<T> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as T;
};

const RESEARCH_MODULES_LIST = Object.values(RESEARCH_MODULES);

const LEAVE_STATUS_VARIANT: Record<LeaveRequestStatus, "pending" | "approved" | "rejected" | "modified"> = {
  PENDING_ACCEPTANCE: "pending",
  PENDING_HOD: "pending",
  PENDING_PRINCIPAL: "pending",
  PENDING_VICE_PRINCIPAL: "pending",
  PENDING_MANAGEMENT: "pending",
  APPROVED: "approved",
  REJECTED: "rejected",
  CANCELLED: "modified",
  REVOKED: "rejected",
  EXPIRED: "modified",
};

function tsMillis(v: unknown): number {
  if (!v) return 0;
  if (v instanceof Date) return v.getTime();
  const o = v as { toMillis?: () => number; _seconds?: number; seconds?: number };
  if (typeof o.toMillis === "function") return o.toMillis();
  const sec = o._seconds ?? o.seconds;
  return typeof sec === "number" ? sec * 1000 : 0;
}
const istNow = () => new Date(Date.now() + 330 * 60_000);
const istToday = () => istNow().toISOString().slice(0, 10);
const minutesOf = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
const hhmm12 = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`;
};
const dayText = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });

interface Period {
  assignmentId: string; periodNumber: number; startTime: string; endTime: string; subjectName: string; sectionName: string;
  courseName?: string; year?: number; classroom: string | null; sessionStatus: string | null; phase?: "UPCOMING" | "OPEN" | "ENDED"; isOpen: boolean;
  unavailableMessage?: string | null;
  labBatch?: string | null;
}
// An elective / Honors / Minor batch is one list for the whole group (the Elective Classes card on Mark Attendance).
interface ElectiveToday {
  groupId: string; batch: string; subjectName: string; periodNumber: number; startTime: string; endTime: string;
  phase: "UPCOMING" | "OPEN" | "ENDED"; isOpen: boolean; submitted: boolean; blocked?: string | null;
}
interface MissedPeriod extends MissedPeriodLike {
  sectionName: string;
}
interface AttendanceRecord { date: unknown; status: string; checkIn?: string | null; checkOut?: string | null; permittedCheckInTime?: string | null; lateAfter?: string | null }
interface AttendanceMonth { summary: { present?: number; absent?: number; halfDay?: number; onLeave?: number; totalWorkingDays?: number } | null; records: AttendanceRecord[] }
interface Balance { code: string; label: string; remaining?: number; unlimited?: boolean }
interface CeaAssignment { subjectName: string; section: string; units: { unit: number; status: string | null }[] }
interface Duty { id: string; date: string; from: string; to: string; room: string; status: string; category: string }
interface MidTimetable { midNumber: number; courseName: string; slots: { date: string; subjectName: string }[] }
interface WeekSlot { id: string; day: string; periodNumber: number }
interface TeachingAssignment { subjectId: string; hoursPerWeek?: number; isPast?: boolean; accessLevel?: string; sectionName?: string }

function recordDate(d: unknown): string | null {
  if (typeof d === "string") return d.slice(0, 10);
  const o = d as { _seconds?: number; seconds?: number } | null;
  const s = o?._seconds ?? o?.seconds;
  return typeof s === "number" ? new Date(s * 1000 + 330 * 60_000).toISOString().slice(0, 10) : null;
}

/** One section's data, shared across visits (60 s); a failure just hides that section. */
function useHomeQuery<T>(uid: string, key: string, url: string, enabled: boolean, staleTime = 60_000) {
  return useQuery({ queryKey: ["faculty-home", key, uid], queryFn: () => getJson<T>(url), enabled: !!uid && enabled, staleTime, retry: 0 });
}

// Missed Classes (late-mark) change only when a period closes or one is marked late (MissedClassesCard drops this copy
// then), and each request rebuilds up to 30 days of the person's timetable - the costliest route (2.15M reads on
// 23/12/2026). Same 5 minutes as Mark Attendance > Missed Classes.
const LATE_MARK_STALE_MS = 5 * 60_000;

// The date box at the top reads the URL (`?date=`), so the page renders under a Suspense boundary.
export function FacultyHome({ extraAttention }: { extraAttention?: ReactNode }) {
  return <Suspense fallback={null}><FacultyHomeBody extraAttention={extraAttention} /></Suspense>;
}

function FacultyHomeBody({ extraAttention }: { extraAttention?: ReactNode }) {
  const midPapers = useMidPapers();
  const user = useAuthStore((s) => s.user);
  const holidayToday = useTodayHoliday();
  // RESIGNED / RETIRED: read only - no check-out here either.
  const readOnly = useReadOnlyAccess();
  const [checkOutOpen, setCheckOutOpen] = useState(false);
  const [earlyReason, setEarlyReason] = useState<string | undefined>(undefined);
  const { hiddenModules, hiddenItems } = useNavVisibility();
  const hidden = (href: string) => !!user?.role && isPathHidden(href, user.role, hiddenModules, hiddenItems);
  const uid = user?.uid ?? "";
  const today = istToday();
  // The day shown (the date box): a past day replaces Today's Classes with that day's classes and attendance; the
  // header (check-in / out), what is waiting and every number stay on today.
  const dd = useDashboardDate();
  const now = istNow();
  const [y, m] = [now.getUTCFullYear(), now.getUTCMonth() + 1];
  const monday = (() => { const d = new Date(`${today}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return d.toISOString().slice(0, 10); })();

  const show = {
    classes: !hidden("/panel/mark-attendance"), attendance: !hidden("/panel/attendance"), leave: !hidden("/panel/leave"),
    teaching: !hidden("/panel/teaching"), mid: !hidden("/panel/mid-bank"), cie: !hidden("/panel/cea"), adjustments: !hidden("/leave/adjustments"),
  };

  const periods = useHomeQuery<{ periods?: Period[]; electivePeriods?: ElectiveToday[]; noClassReason?: string }>(uid, "periods", "/api/college/student-attendance/today-periods", show.classes);
  const lateMark = useHomeQuery<{ days?: number; periods?: MissedPeriod[] }>(uid, "late-mark", "/api/college/student-attendance/late-mark", show.classes, LATE_MARK_STALE_MS);
  const myAtt = useHomeQuery<AttendanceMonth>(uid, "attendance", `/api/college/attendance?year=${y}&month=${m}`, show.attendance);
  const todayStatus = useHomeQuery<{ isSunday?: boolean; isHoliday?: boolean; holidayName?: string | null; isOnLeave?: boolean }>(
    uid,
    "today-status",
    "/api/college/attendance/today-status",
    show.attendance,
  );
  const balances = useHomeQuery<{ leaveTypes?: Balance[] }>(uid, "leave", "/api/leave/balances", show.leave);
  const myLeave = useHomeQuery<{ requests?: LeaveRequest[] }>(uid, "my-leave", "/api/leave/applications", show.leave);
  const adjustments = useHomeQuery<{ items?: unknown[] }>(uid, "adjustments", "/api/leave/adjustment-requests", show.adjustments);
  const assignReq = useHomeQuery<{ requests?: { status?: string; incomingForMe?: boolean }[] }>(uid, "assign-req", "/api/college/faculty-assignment-requests",
    user?.role === "PANEL_MEMBER" && !hidden("/panel/assignment-requests")); // faculty only: an HOD / Principal in "My Work" has no Incharge duties here
  // Student permission requests waiting on this person (a mentor / class in-charge / approver); empty for anyone who isn't one.
  const studentPerms = useHomeQuery<{ requests?: unknown[] }>(uid, "student-perms", "/api/college/student-permissions?view=inbox&limit=100", !hidden("/panel/student-permissions"));
  const mid = useHomeQuery<{ items?: MidBankListItem[] }>(uid, "mid", "/api/college/mid-question-banks", show.mid);
  const cie = useHomeQuery<{ assignments?: CeaAssignment[] }>(uid, "cie", "/api/college/cea/marks", show.cie);
  // Faculty > Mid Marks (only where the Exam Cell turned the page on; elsewhere the call answers 404 and shows nothing).
  const midMarks = useHomeQuery<{ classes?: { subjectName: string; sectionName: string; midNumber: number; status: string; state: { canEdit: boolean; lastDate: string | null } }[] }>(uid, "mid-marks", "/api/college/mid-marks-sheets", true);
  const duties = useHomeQuery<{ duties?: Duty[] }>(uid, "duties", "/api/college/invigilation/my", true);
  const mids = useHomeQuery<{ timetables?: MidTimetable[] }>(uid, "mids", "/api/college/mid-timetables/published", true);
  const teaching = useHomeQuery<{ assignments?: TeachingAssignment[]; timetableSlots?: WeekSlot[]; electiveSlots?: WeekSlot[] }>(uid, "teaching", `/api/college/teaching-assignments?week=${monday}`, show.teaching);

  // R&D records R&D / the coordinator rejected: each module's own list (the person's OWN records by default).
  const rejectedQueries = useQueries({
    queries: RESEARCH_MODULES_LIST.map((mod) => ({
      queryKey: ["faculty-home", "rd-rejected", mod.slug, uid],
      queryFn: () => getJson<Record<string, unknown>>(`/api/college/${mod.apiPath}`),
      enabled: !!uid && !readOnly,
      staleTime: 60_000,
      retry: 0,
    })),
  });
  const rejectedRecords = RESEARCH_MODULES_LIST.flatMap((mod, i) => {
    const list = (rejectedQueries[i]?.data?.[mod.responseKey] ?? []) as { id?: string; status?: string; ownerUid?: string; uid?: string }[];
    return Array.isArray(list) ? list.filter((r) => r.status === "REJECTED" && (!(r.ownerUid ?? r.uid) || (r.ownerUid ?? r.uid) === uid)).map(() => mod) : [];
  });

  const electiveToday: Period[] = (periods.data?.electivePeriods ?? []).map((e) => ({
    assignmentId: `elective_${e.groupId}_${e.batch}`, periodNumber: e.periodNumber, startTime: e.startTime, endTime: e.endTime,
    subjectName: e.subjectName, sectionName: e.batch && e.batch !== "1" ? `Elective / Honors / Minor, Batch ${e.batch}` : "Elective / Honors / Minor",
    classroom: null, sessionStatus: e.submitted ? "SUBMITTED" : null, phase: e.phase, isOpen: e.isOpen, unavailableMessage: e.blocked ?? null,
  }));
  const todays = [...(periods.data?.periods ?? []), ...electiveToday].sort((a, b) => a.startTime.localeCompare(b.startTime));
  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
  const todayRec = (myAtt.data?.records ?? []).find((r) => recordDate(r.date) === today);

  // Things waiting on the faculty member - only what is actually pending.
  const attention: AttentionItem[] = [];
  const notMarked = todays.filter((p) => p.isOpen && p.sessionStatus !== "SUBMITTED" && !p.unavailableMessage && nowMin >= minutesOf(p.endTime));
  if (notMarked.length) attention.push({ key: "att", tone: "red", href: "/panel/mark-attendance", action: "Mark now",
    text: <>Attendance not marked today for {notMarked.map((p) => `P${p.periodNumber} ${p.sectionName}`).join(", ")}</> });
  const todayNotMarkedKeys = new Set(notMarked.map((p) => `${p.assignmentId}_${today}_${p.periodNumber}`));
  const missedGroups = groupMissedPeriods(lateMark.data?.periods ?? []).filter(
    (g) => !g.blocked && !g.periods.every((p) => todayNotMarkedKeys.has(`${p.assignmentId}_${p.date}_${p.periodNumber}`)),
  );
  if (missedGroups.length) {
    attention.push({
      key: "att-missed",
      tone: "red",
      href: "/panel/mark-attendance",
      action: "Mark Late",
      title: "Missed Classes (Not Marked)",
      count: missedGroups.length,
      sub: missedGroups.slice(0, 2).map((g) => `${dmy(g.date)} P${g.periodNumbers.join(",")} ${g.sectionName}`).join(" · "),
    });
  }
  const midTodo = (mid.data?.items ?? []).filter((i) => !i.deadline.locked && (i.myBank ? i.myBank.status !== "COMPLETE" : i.uncovered.length > 0))
    .sort((a, b) => a.deadline.deadline.localeCompare(b.deadline.deadline));
  for (const i of midTodo.slice(0, 2)) attention.push({ key: `mid-${i.key}`, tone: "amber", href: "/panel/mid-bank", action: i.myBank ? "Continue" : "Start",
    text: <>Mid {i.deadline.midNumber} paper - {i.subject.name} ({i.branch}){i.myBank ? ` · ${i.myBank.completeCount}/${i.myBank.totalCount} done` : ""} · {deadlineLabel(i.deadline.deadline)}</> });
  // Mid marks open for entry and not yet submitted.
  const midMarksTodo = (midMarks.data?.classes ?? []).filter((c) => c.state.canEdit && c.status !== "SUBMITTED");
  if (midMarksTodo.length) {
    const last = midMarksTodo.map((c) => c.state.lastDate).filter((d): d is string => !!d).sort()[0];
    attention.push({ key: "mid-marks", tone: "amber", href: "/panel/mid-marks", action: "Enter",
      text: <>Mid marks to enter: {midMarksTodo.slice(0, 3).map((c) => `Mid-${c.midNumber} ${c.subjectName} ${c.sectionName}`).join(", ")}{midMarksTodo.length > 3 ? ` +${midMarksTodo.length - 3} more` : ""}{last ? ` · last date ${last.split("-").reverse().join("/")}` : ""}</> });
  }
  const cieDraft =(cie.data?.assignments ?? []).flatMap((a) => a.units.filter((u) => u.status === "DRAFT").map((u) => `${a.subjectName} ${a.section} Unit ${u.unit}`));
  if (cieDraft.length) attention.push({ key: "cie", tone: "amber", href: "/panel/cea", action: "Submit",
    text: <>CIE marks not submitted: {cieDraft.slice(0, 3).join(", ")}{cieDraft.length > 3 ? ` +${cieDraft.length - 3} more` : ""}</> });
  const adj = adjustments.data?.items?.length ?? 0;
  if (adj) attention.push({ key: "adj", tone: "blue", href: "/leave/adjustments", action: "Review", title: "Work Adjustments", count: adj, sub: `Class adjustment / swap request${adj === 1 ? "" : "s"} waiting on you` });
  const permsWaiting = studentPerms.data?.requests?.length ?? 0;
  if (permsWaiting) attention.push({ key: "perms", tone: "amber", href: "/panel/student-permissions", action: "Review", title: "Student Permissions", count: permsWaiting,
    sub: `On-duty request${permsWaiting === 1 ? "" : "s"} waiting for your approval` });
  // A Timetable Incharge: subject allocation requests addressed to their department (the API returns incoming requests
  // only for someone who is an Incharge, so anyone else has none and sees nothing here).
  const allocWaiting = (assignReq.data?.requests ?? []).filter((r) => r.incomingForMe === true && r.status === "PENDING").length;
  if (allocWaiting) attention.push({ key: "alloc", tone: "blue", href: "/panel/assignment-requests", action: "Review", title: "Faculty Allocation Requests", count: allocWaiting, sub: "Requests waiting on you" });
  // A rejected R&D record: one tile per module, opening that module's tab on My Profile where it can be edited and resubmitted.
  const rejectedByModule = new Map<string, { label: string; n: number }>();
  for (const mod of rejectedRecords) {
    const cur = rejectedByModule.get(mod.slug);
    rejectedByModule.set(mod.slug, { label: mod.label, n: (cur?.n ?? 0) + 1 });
  }
  for (const [slug, { label, n }] of rejectedByModule) {
    attention.push({ key: `rd-${slug}`, tone: "red", href: `/panel/profile/research?tab=${slug === "citation-metrics" ? "citations" : slug}`, action: "Edit and resubmit",
      title: `${label} Rejected`, count: n, sub: `Record${n === 1 ? "" : "s"} rejected - edit and submit again` });
  }
  const nextDuties = (duties.data?.duties ?? []).filter((d) => d.date >= today && !["CANCELLED", "REASSIGNED"].includes(d.status));
  const unack = nextDuties.filter((d) => d.status === "PUBLISHED");
  if (unack.length) attention.push({ key: "duty", tone: "blue", href: "/panel/invigilation", action: "Acknowledge",
    text: <>Invigilation duty {dayText(unack[0].date)} {unack[0].from}{unack[0].room ? ` · Room ${unack[0].room}` : ""}{unack.length > 1 ? ` (+${unack.length - 1} more)` : ""}</> });
  const recentLeaves = (myLeave.data?.requests ?? []).filter((r) => !r.isLateAttendancePenalty);
  const sevenDaysAgoMs = now.getTime() - 330 * 60_000 - 7 * 24 * 3600e3; // `now` is IST-shifted
  // Their own leave still to be decided (a substitute accepting is not an approval).
  for (const r of recentLeaves.filter((l) => approverOf(l.status)).slice(0, 2)) {
    attention.push({ key: `leave-${r.id}`, tone: "amber", href: "/panel/leave", action: "View",
      text: <>Leave from {decideByText(r.fromDate)}: {awaitingApprovalText(r.status, r.fromDate, r.unitRoute, r.approverStages)}</> });
  }
  for (const r of recentLeaves.filter((l) => l.status === "REVOKED" && (isLeavePeriodUnfinished(l.toDate, today) || tsMillis(l.revokedAt ?? l.updatedAt) >= sevenDaysAgoMs)).slice(0, 2)) {
    const typeLabel = r.isOtherRequest && !r.leaveTypeCode ? "Other Leave" : LEAVE_TYPE_LABELS[r.leaveTypeCode!] ?? r.leaveTypeCode ?? "Leave";
    attention.push({
      key: `leave-revoked-${r.id}`,
      tone: "red",
      href: "/panel/leave/history/all",
      action: "View leave history",
      title: `${typeLabel} Revoked`,
      sub: `${formatDate(r.fromDate)} - ${formatDate(r.toDate)}${r.revokedByName ? ` · by ${r.revokedByName}` : ""}${r.revokeReason ? ` — ${r.revokeReason}` : ""}`,
    });
  }

  // Coming up: Mid exams of the subjects they teach, invigilation, holiday tomorrow.
  const upcoming: { key: string; when: string; text: string }[] = [];
  const midDates = (mids.data?.timetables ?? []).flatMap((t) => t.slots.filter((s) => s.date >= today).map((s) => ({ date: s.date, mid: t.midNumber })));
  if (midDates.length) {
    const first = midDates.sort((a, b) => a.date.localeCompare(b.date))[0];
    upcoming.push({ key: "mid", when: first.date, text: `Mid ${first.mid} examinations begin` });
  }
  for (const d of nextDuties.slice(0, 2)) upcoming.push({ key: `d-${d.id}`, when: d.date, text: `Invigilation ${d.from}-${d.to}${d.room ? `, Room ${d.room}` : ""}` });

  const sum = myAtt.data?.summary;
  // Days present this month: the month's summary, else counted from the day records (half days as half).
  const presentDays = sum?.present ?? (myAtt.data?.records ?? []).reduce((n, r) => n + (r.status === "PRESENT" ? 1 : r.status === "HALF_DAY" ? 0.5 : 0), 0);
  const lateCount = (myAtt.data?.records ?? []).filter((r) => r.status === "PRESENT" && r.checkIn && !r.permittedCheckInTime && minutesOf(r.checkIn) > minutesOf(r.lateAfter || "09:05")).length;
  const current = (teaching.data?.assignments ?? []).filter((a) => !a.isPast && a.accessLevel !== "secondary");
  // The load is what the timetable holds (a 2-period lab is 2); the subjects' own hours only when the week has no timetable.
  const periodsInWeek = weeklyPeriodCount([...(teaching.data?.timetableSlots ?? []), ...(teaching.data?.electiveSlots ?? [])]);
  const hours = periodsInWeek || current.reduce((n, a) => n + (a.hoursPerWeek ?? 0), 0);
  const subjects = new Set(current.map((a) => a.subjectId)).size;
  const seatRoles = user ? (user.roles ?? user.seatRoles ?? []).filter((r) => r !== user.role) : [];
  const hour = now.getUTCHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const done = todays.filter((p) => p.sessionStatus === "SUBMITTED").length;

  const actions = [
    { href: "/panel/mark-attendance", label: "Mark Attendance", icon: ClipboardCheck },
    { href: "/panel/leave", label: "Apply Leave", icon: CalendarDays },
    { href: "/panel/teaching", label: "My Timetable", icon: BookOpen },
    { href: "/panel/mid-bank", label: midPapers ? "Mid Question Papers" : "Mid Question Bank", icon: FileText },
    { href: "/panel/cea", label: "CIE Marks", icon: GraduationCap },
    { href: "/payslips", label: "My Payslips", icon: Receipt },
  ].filter((a) => !hidden(a.href));

  return (
    <div className="space-y-5">
      {/* Header: greeting, date, check-in */}
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl bg-gradient-to-br from-primary to-blue-700 p-5 text-primary-foreground shadow-sm sm:p-6">
        <div className="min-w-0">
        <p className="text-sm opacity-80">{now.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}</p>
        <h1 className="mt-1 text-2xl font-bold sm:text-3xl">{greeting}, {user?.name ?? "Faculty"}</h1>
        <p className="text-sm opacity-80">{user?.department ? `${user.department} Department` : "Faculty"}</p>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {show.attendance && (todayRec?.checkIn ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-sm"><CheckCircle2 className="h-4 w-4" />Checked in {hhmm12(todayRec.checkIn)}{todayRec.checkOut ? ` · out ${hhmm12(todayRec.checkOut)}` : ""}</span>
          ) : todayStatus.data?.isHoliday || todayStatus.data?.isSunday || holidayToday?.holiday ? (
            <>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-sm">
              <CalendarDays className="h-4 w-4" />
              {todayStatus.data?.holidayName
                ? `Holiday (${todayStatus.data.holidayName})`
                : holidayToday?.reason
                  ? `Holiday (${holidayToday.reason})`
                  : todayStatus.data?.isSunday
                    ? "Holiday (Sunday)"
                    : "Holiday"}
            </span>
            {/* Coming in on a day off is optional: the Attendance page asks for the reason (an Extra Day Worked). */}
            {!readOnly && <Button asChild size="sm" variant="secondary"><Link href="/panel/attendance"><LogIn className="mr-1.5 h-4 w-4" />Check In (Holiday Work)</Link></Button>}
            </>
          ) : todayStatus.data?.isOnLeave ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-sm"><CalendarDays className="h-4 w-4" />On Approved Leave</span>
          ) : myAtt.isSuccess ? (
            <Button asChild size="sm" variant="secondary"><Link href="/panel/attendance"><LogIn className="mr-1.5 h-4 w-4" />Check In</Link></Button>
          ) : null)}
          {/* The same Check Out as Attendance: classes left / to mark and the early reason are asked first, then the face / phone check. */}
          {show.attendance && !readOnly && todayRec?.checkIn && !todayRec.checkOut && (
            <EarlyCheckOutButton variant="secondary" size="sm" onProceed={(r) => { setEarlyReason(r); setCheckOutOpen(true); }} />
          )}
          {show.classes && periods.isSuccess && (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-sm"><Clock className="h-4 w-4" />
              {todays.length ? `${todays.length} class${todays.length === 1 ? "" : "es"} today · ${done} marked` : periods.data?.noClassReason ? `No classes today - ${periods.data.noClassReason}` : "No classes today"}
            </span>
          )}
        </div>
        </div>
        {/* The day shown: today by default (check-in / out, Mark Attendance and what is waiting are always today's). */}
        {(show.classes || show.attendance) && (
          <div className="w-full rounded-xl border border-white/20 bg-white/10 px-4 py-3 sm:w-auto sm:min-w-[320px]">
            <BannerDatePicker day={dd} />
            {!dd.isToday && <div className="mt-3 border-t border-white/15 pt-3"><p className="text-sm font-semibold">Classes and attendance of {dd.label} are below.</p><PastDayNote day={dd} /></div>}
          </div>
        )}
      </div>

      {checkOutOpen && (
        <MarkAttendanceDialog
          mode="check-out"
          earlyReason={earlyReason}
          open={checkOutOpen}
          onOpenChange={setCheckOutOpen}
          onSuccess={() => { void myAtt.refetch(); }}
        />
      )}

      {extraAttention}

      <NotCheckedInClassesCard />

      {/* Needs your attention: full width, only what is waiting (Work Adjustments, and - for a Timetable Incharge - Assignment Requests) */}
      <NeedsAttentionCard items={attention} />

      {/* Explicit list of classes where attendance is not marked (Today + recent missed days) */}
      {show.classes && (notMarked.length > 0 || missedGroups.length > 0) && (
        <Card className="rounded-2xl border-red-200 dark:border-red-900">
          <CardContent className="p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-semibold text-red-700 dark:text-red-400">
                <ClipboardCheck className="h-4 w-4" />
                Classes With Attendance Not Marked ({notMarked.length + missedGroups.length})
              </h2>
              <Link href="/panel/mark-attendance" className="text-xs font-medium text-primary hover:underline">
                Open Mark Attendance →
              </Link>
            </div>
            <div className="divide-y text-sm">
              {notMarked.map((p) => (
                <div key={`today-${p.assignmentId}-${p.periodNumber}`} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="font-medium">
                      Today · P{p.periodNumber} · {p.subjectName}
                      {p.labBatch ? <span className="ml-1.5 text-xs text-muted-foreground">(Batch {p.labBatch})</span> : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Section {p.sectionName} · {hhmm12(p.startTime)} – {hhmm12(p.endTime)}
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline">
                    <Link href="/panel/mark-attendance">Mark Now</Link>
                  </Button>
                </div>
              ))}
              {missedGroups.map((g, idx) => (
                <div key={`missed-${g.assignmentId}-${g.date}-${g.periodNumbers.join("-")}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {dmy(g.date)} · {g.periodNumbers.length > 1 ? `Periods ${g.periodNumbers.join(", ")}` : `Period ${g.periodNumbers[0]}`} · {g.subjectName}
                      {g.labBatch ? <span className="ml-1.5 text-xs text-muted-foreground">(Batch {g.labBatch})</span> : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      Section {g.sectionName} · {hhmm12(g.startTime)} – {hhmm12(g.endTime)}
                    </p>
                  </div>
                  <Button asChild size="sm" variant="outline">
                    <Link href="/panel/mark-attendance">Mark Late</Link>
                  </Button>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-5">
        {/* A past day (the date box): its classes and the person's attendance that day, view only. */}
        {!dd.isToday && (show.classes || show.attendance) && (
          <FacultyPastDayCard uid={uid} date={dd.date} label={dd.label} showClasses={show.classes} showAttendance={show.attendance} />
        )}
        {/* Today's classes */}
        {show.classes && dd.isToday && (
          <Card className="rounded-2xl lg:col-span-5"><CardContent className="p-5">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-semibold"><CalendarClock className="h-4 w-4 text-primary" />Today&apos;s Classes</h2>
              <Link href="/panel/mark-attendance" className="text-xs text-primary hover:underline">Mark Attendance</Link>
            </div>
            {periods.isLoading ? <div className="h-32 animate-pulse rounded-lg bg-muted" /> : periods.isError ? (
              // A failed load must never read as "No classes today".
              <ServerDownNotice what="today's classes" compact onRetry={() => void periods.refetch()} />
            ) : todays.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{periods.data?.noClassReason ? `No classes today - ${periods.data.noClassReason}.` : "No classes on your timetable today."}</p>
            ) : (
              <ol className="relative space-y-2 border-l-2 border-muted pl-4">
                {todays.map((p) => {
                  const live = nowMin >= minutesOf(p.startTime) && nowMin < minutesOf(p.endTime);
                  const marked = p.sessionStatus === "SUBMITTED";
                  const over = nowMin >= minutesOf(p.endTime);
                  const state = marked ? { t: "Marked", c: "bg-emerald-100 text-emerald-800" } : live ? { t: "Now", c: "bg-blue-100 text-blue-800" }
                    : over ? { t: p.isOpen ? "Not marked" : "Closed", c: p.isOpen ? "bg-red-100 text-red-800" : "bg-muted text-muted-foreground" } : { t: "Later", c: "bg-muted text-muted-foreground" };
                  return (
                    <li key={`${p.assignmentId}_${p.periodNumber}`} className={`relative rounded-lg border p-3 ${live ? "border-primary bg-primary/5" : ""}`}>
                      <span className={`absolute -left-[1.4rem] top-4 h-3 w-3 rounded-full border-2 border-background ${marked ? "bg-emerald-500" : live ? "bg-primary" : "bg-muted-foreground/40"}`} />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs text-muted-foreground">{hhmm12(p.startTime)} - {hhmm12(p.endTime)} · P{p.periodNumber}{p.classroom ? ` · ${p.classroom}` : ""}</p>
                          <p className="truncate font-medium">{p.subjectName}</p>
                          <p className="text-xs text-muted-foreground">{p.assignmentId.startsWith("elective_") ? p.sectionName : `Section ${p.sectionName}`}</p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${state.c}`}>{state.t}</span>
                          {!marked && p.isOpen && !p.unavailableMessage && (
                            <Button asChild size="sm" variant={live ? "default" : "outline"}><Link href="/panel/mark-attendance">Mark</Link></Button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </CardContent></Card>
        )}

      </div>

      {/* Numbers */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {show.attendance && (
          <Stat href="/panel/attendance" icon={<UserCheck className="h-5 w-5" />} tone="bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" label="My Attendance This Month"
            value={myAtt.data ? `${presentDays}${sum?.totalWorkingDays ? ` / ${sum.totalWorkingDays}` : ""} days present` : myAtt.isLoading ? "..." : "-"}
            sub={myAtt.data ? `${lateCount} late${sum?.onLeave ? ` · ${sum.onLeave} on leave` : ""}` : undefined} />
        )}
        {show.leave && (
          <Stat href="/panel/leave" icon={<CalendarDays className="h-5 w-5" />} tone="bg-rose-50 text-rose-700 dark:bg-rose-950/40 dark:text-rose-300" label="Leave Balance"
            value={balances.data?.leaveTypes?.length ? balances.data.leaveTypes.filter((b) => !b.unlimited).map((b) => `${b.code} ${b.remaining ?? 0}`).join(" · ") || "-" : balances.isLoading ? "..." : "Not set"}
            sub={recentLeaves[0] ? `Latest: ${LEAVE_REQUEST_STATUS_LABELS[recentLeaves[0].status]}` : undefined}
            />
        )}
        {show.teaching && (
          <Stat href="/panel/teaching" icon={<BookOpen className="h-5 w-5" />} tone="bg-violet-50 text-violet-700 dark:bg-violet-950/40 dark:text-violet-300" label="Teaching Load"
            value={teaching.data ? `${hours} hrs / week` : teaching.isLoading ? "..." : "-"} sub={teaching.data ? `${subjects} subject${subjects === 1 ? "" : "s"} · ${current.length} class${current.length === 1 ? "" : "es"}` : undefined} />
        )}
        {show.classes && (
          <Stat
            href="/panel/mark-attendance"
            icon={<ClipboardCheck className="h-5 w-5" />}
            tone="bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300"
            label="Classes Today"
            value={
              periods.data
                ? todays.length === 0 && (periods.data.noClassReason || holidayToday?.holiday || holidayToday?.classesOff)
                  ? "Holiday"
                  : `${done} / ${todays.length} marked`
                : periods.isLoading
                  ? "..."
                  : "-"
            }
            sub={
              todays.length === 0 && (periods.data?.noClassReason || holidayToday?.holiday || holidayToday?.classesOff)
                ? (periods.data?.noClassReason ?? holidayToday?.reason ?? "Holiday")
                : notMarked.length
                  ? `${notMarked.length} not marked`
                  : undefined
            }
          />
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Coming up */}
        {upcoming.length > 0 && (
          <Card className="rounded-2xl"><CardContent className="p-5">
            <h2 className="mb-3 flex items-center gap-2 font-semibold"><CalendarDays className="h-4 w-4 text-primary" />Coming Up</h2>
            <ul className="space-y-2">
              {upcoming.sort((a, b) => a.when.localeCompare(b.when)).map((u) => (
                <li key={u.key} className="flex items-center gap-3 text-sm">
                  <span className="w-24 shrink-0 rounded-md bg-muted px-2 py-1 text-center text-xs font-medium">{dayText(u.when)}</span>
                  <span>{u.text}</span>
                </li>
              ))}
            </ul>
          </CardContent></Card>
        )}

        {/* Quick actions */}
        {actions.length > 0 && (
          <Card className={`rounded-2xl ${upcoming.length ? "" : "lg:col-span-2"}`}><CardContent className="p-5">
            <h2 className="mb-3 font-semibold">Quick Actions</h2>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {actions.map((a) => (
                <Link key={a.href} href={a.href} className="flex flex-col items-center gap-1.5 rounded-xl border p-3 text-center text-xs font-medium transition-colors hover:border-primary/50 hover:bg-primary/5">
                  <a.icon className="h-5 w-5 text-primary" />{a.label}
                </Link>
              ))}
            </div>
          </CardContent></Card>
        )}
      </div>

      {/* Recent Leave Requests & Status (Approved / Pending / Rejected / Cancelled / Revoked) */}
      {show.leave && recentLeaves.length > 0 && (
        <Card className="rounded-2xl"><CardContent className="p-5">
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 font-semibold"><CalendarDays className="h-4 w-4 text-primary" />My Leave Status</h2>
            <Link href="/panel/leave/history/all" className="text-xs text-primary hover:underline">View all</Link>
          </div>
          <div className="divide-y">
            {recentLeaves.slice(0, 5).map((r) => {
              const typeLabel = r.isOtherRequest && !r.leaveTypeCode ? "Other Leave" : LEAVE_TYPE_LABELS[r.leaveTypeCode!] ?? r.leaveTypeCode ?? "Leave";
              const note =
                r.status === "REVOKED"
                  ? `Revoked${r.revokedByName ? ` by ${r.revokedByName}` : ""}${r.revokeReason ? `: ${r.revokeReason}` : ""}`
                  : r.status === "CANCELLED"
                    ? `Cancelled${r.cancelReason ? `: ${r.cancelReason}` : ""}`
                    : r.status === "REJECTED"
                      ? (r.principalAction?.remarks || r.hodAction?.remarks || r.managementAction?.remarks || "")
                      : awaitingApprovalText(r.status, r.fromDate, r.unitRoute, r.approverStages) ?? "";
              return (
                <div key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0">
                  <div className="min-w-0">
                    <p className="text-sm font-medium">
                      {typeLabel} <span className="font-normal text-muted-foreground">&middot; {r.totalDays} day{r.totalDays === 1 ? "" : "s"}</span>
                    </p>
                    <p className="text-xs text-muted-foreground">{formatDate(r.fromDate)} - {formatDate(r.toDate)}</p>
                    {note && (
                      <p className={`text-xs mt-0.5 ${r.status === "REVOKED" || r.status === "REJECTED" ? "text-red-700 dark:text-red-400" : "text-muted-foreground"}`}>
                        {note}
                      </p>
                    )}
                  </div>
                  <Badge variant={LEAVE_STATUS_VARIANT[r.status]} className="shrink-0">
                    {LEAVE_REQUEST_STATUS_LABELS[r.status]}
                  </Badge>
                </div>
              );
            })}
          </div>
        </CardContent></Card>
      )}

      {/* Roles held (seats) */}
      {seatRoles.length > 0 && (
        <Card className="rounded-2xl"><CardContent className="p-5">
          <h2 className="mb-3 flex items-center gap-2 font-semibold"><ShieldCheck className="h-4 w-4 text-primary" />Your Roles</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {seatRoles.map((role) => (
              <Link key={role} href={ROLE_DASHBOARD_PATHS[role] ?? "/"} className="group rounded-lg border p-3 transition-colors hover:border-primary/50">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{ROLE_LABELS[role]}</p>
                  <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary" />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">{SEAT_BLURB[role] ?? "Open this role's dashboard"}</p>
              </Link>
            ))}
          </div>
        </CardContent></Card>
      )}
    </div>
  );
}

function Stat({ href, icon, tone, label, value, sub }: { href: string; icon: ReactNode; tone: string; label: string; value: string; sub?: string }) {
  return (
    <Link href={href}>
      <Card className="h-full rounded-2xl transition-colors hover:border-primary/50"><CardContent className="flex items-start gap-3 p-4">
        <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone}`}>{icon}</span>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="truncate text-base font-bold">{value}</p>
          {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
        </div>
      </CardContent></Card>
    </Link>
  );
}



