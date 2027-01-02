"use client";

import { MissedClassesCard } from "@/components/attendance/MissedClassesCard";
import { periodsTouch } from "@/lib/timetable/periodAdjacency";
import { ElectiveAttendanceMarker } from "@/components/openElectives/ElectiveAttendanceMarker";
import { ProgrammeAttendance } from "@/components/programmes/ProgrammeAttendance";
import type { ElectivePeriod } from "@/lib/openElectives/groupPeriods";
import { sortStudentsForList } from "@/lib/students/listOrder";
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { LateMarkReason, type LatePeriod } from "@/components/attendance/LateMarkReason";
import type { Missed } from "@/components/attendance/MissedClassesCard";
import { CalendarClock, Info, Lock, Pencil, RefreshCw, Clock, CloudOff, CloudUpload, Check, X, ArrowLeft } from "lucide-react";
import { OnDutyTag } from "@/components/attendance/OnDutyDetailsDialog";
import { PageHeader } from "@/components/shared/PageHeader";
import { ServerDownNotice } from "@/components/shared/ServerDownNotice";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { discardQueued, enqueueSubmission, getQueue, trySyncQueue, type QueuedSubmission } from "@/lib/attendance/offlineSubmitQueue";
import { istMinutesNow, istToday, loadDay, saveDay } from "@/lib/attendance/offlineDayCache";
import { keepPageForOffline } from "@/lib/attendance/offlinePage";
import { AddToHomeScreen } from "@/components/attendance/AddToHomeScreen";
import { useAuthStore } from "@/store/authStore";
import { sameContinuousClass } from "@/lib/studentAttendance/continuousClass";
import { checkedMeaningFor, defaultFillFor, markSwitchClass, type AttendanceMode } from "@/lib/studentAttendance/markMode";
import { lockTagOf, type LockTag } from "@/lib/studentAttendance/lockTag";
import type { StudentAttendanceMark, StudentAttendanceSession } from "@/types";
import { Input } from "@/components/ui/input";

const PERIOD_POLL_MS = 60_000;
const BOUNDARY_WINDOW_MS = 5 * 60_000;
const WAKE_EARLY_MS = 2 * 60_000;

interface TodayPeriod {
  /** A Campus Recruitment Training period (lib/crt). */
  crt?: boolean;
  /** CRT in an empty period: the topic taught is entered when submitting. */
  assignmentId: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  closeTime?: string;
  unavailableMessage?: string | null;
  /** Asked of a colleague, not answered yet: why this period can't be opened. */
  waitingMessage?: string | null;
  department: string;
  courseId: string;
  courseName: string;
  year: number;
  sectionId: string;
  sectionName: string;
  subjectId: string;
  subjectName: string;
  classroom: string | null;
  sessionId: string;
  session: StudentAttendanceSession | null;
  sessionStatus: string | null;
  sharedSubmittedBy?: string | null;
  isOpen: boolean;
  phase?: "UPCOMING" | "OPEN" | "ENDED";
  labBatch: string | null;
  allocated?: boolean;
  /** Taken over from a colleague through "Adjust / Swap a Class". */
  adjustedFrom?: { facultyName: string; subjectName: string; onLeave?: boolean } | null;
  /** Leave substitute covering the absent faculty's own class (a lab, or a section they don't teach): attendance only. */
  attendanceOnly?: boolean;
  // The period's student list, kept on the phone for marking with no internet (today-periods?withRosters=1).
  roster?: { studentId: string; rollNumber: string; name: string; status: "ON_DUTY" | null; locked?: "GATE_PASS" | "UNIT" | "EVENT"; lockedStatus?: "PRESENT" | "ABSENT"; lockLabel?: string; detained?: true }[] | null;
}

interface LabAllocationSummary {
  assignmentId: string;
  subjectName: string;
  subjectCode: string;
  courseName: string;
  year: number;
  sectionName: string;
  ranges: { from: string; to: string }[];
}

interface TodayPeriodsResponse {
  date: string;
  periods: TodayPeriod[];
  allocations?: LabAllocationSummary[];
  /** studentId -> HH:MM an approved gate pass lets them leave (a period they leave DURING shows it). */
  gateLeaves?: Record<string, string>;
  /** Check-In for Classes (per college): whether marking is open today. */
  checkIn?: { required: boolean; checkedIn?: boolean; checkOut?: string | null; blocked?: string; code?: string };
}

/** Where this person checks in (their own attendance page). */
function selfAttendancePath(role: string | undefined): string {
  if (role === "HOD") return "/hod/attendance";
  if (role === "PRINCIPAL" || role === "VICE_PRINCIPAL") return "/principal/attendance";
  if (role === "COLLEGE_STAFF") return "/college-staff/attendance";
  return "/panel/attendance";
}

export interface TodayPeriodGroup {
  groupId: string;
  periods: TodayPeriod[];
  periodNumbers: number[];
  startTime: string;
  endTime: string;
  closeTime?: string;
  department: string;
  courseId: string;
  courseName: string;
  year: number;
  sectionId: string;
  sectionName: string;
  subjectId: string;
  subjectName: string;
  classroom: string | null;
  isOpen: boolean;
  phase: "UPCOMING" | "OPEN" | "ENDED";
  labBatch: string | null;
  allocated?: boolean;
  adjustedFrom?: { facultyName: string; subjectName: string; onLeave?: boolean } | null;
  attendanceOnly?: boolean;
  unavailableMessage?: string | null;
  /** Asked of a colleague, not answered yet: why this period can't be opened. */
  waitingMessage?: string | null;
}

function todayStr(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const value = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)!.value;
  return `${value("year")}-${value("month")}-${value("day")}`;
}

function formatDateDDMMYYYY(dateStr: string) {
  const [y, m, d] = dateStr.split("-");
  return `${d}/${m}/${y}`;
}

function ordinalYear(year: number) {
  const suffix = year === 1 ? "st" : year === 2 ? "nd" : year === 3 ? "rd" : "th";
  return `${year}${suffix} Year`;
}

function formatTime12h(hhmm: string) {
  if (!hhmm) return "time not set";
  const [h, m] = hhmm.split(":").map(Number);
  const period = h >= 12 ? "PM" : "AM";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function phaseOf(p: TodayPeriod): "UPCOMING" | "OPEN" | "ENDED" {
  return p.phase ?? (p.isOpen ? "OPEN" : "ENDED");
}

function toMinutes(hhmm: string): number {
  if (!hhmm) return Number.MAX_SAFE_INTEGER;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function istMsSinceMidnight(): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const v = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)!.value;
  return (Number(v("hour")) * 3600 + Number(v("minute")) * 60 + Number(v("second"))) * 1000;
}

function hhmmToMs(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return (h * 3600 + m * 60) * 1000;
}

function boundariesOf(todayPeriods: TodayPeriod[]): number[] {
  return todayPeriods
    .filter((p) => p.startTime)
    .flatMap((p) => [hhmmToMs(p.startTime), hhmmToMs(p.closeTime || p.endTime)]);
}

function nextPollDelayMs(todayPeriods: TodayPeriod[]): number | null {
  const boundaries = boundariesOf(todayPeriods);
  if (boundaries.length === 0) return null;
  const nowMs = istMsSinceMidnight();
  const nearAnyBoundary = boundaries.some((b) => Math.abs(b - nowMs) <= BOUNDARY_WINDOW_MS);
  if (nearAnyBoundary) return PERIOD_POLL_MS;
  const future = boundaries.filter((b) => b > nowMs);
  if (future.length === 0) return null;
  const nextBoundary = Math.min(...future);
  return Math.max(PERIOD_POLL_MS, nextBoundary - nowMs - WAKE_EARLY_MS);
}

// A period that already has its attendance (submitted earlier, or by a colleague who shares the class): shown on the
// sheet with the rest of its block, but never edited or sent again.
export function isPeriodSubmitted(p: Pick<TodayPeriod, "session" | "sessionStatus" | "sharedSubmittedBy">, opened?: StudentAttendanceSession): boolean {
  return opened?.status === "SUBMITTED" || p.session?.status === "SUBMITTED" || p.sessionStatus === "SUBMITTED" || !!p.sharedSubmittedBy;
}

// Groups consecutive periods of the same class (lib/studentAttendance/continuousClass.ts, the rule the server's
// posting window uses); each period still saves under its own assignment.
export function groupTodayPeriods(periods: TodayPeriod[]): TodayPeriodGroup[] {
  if (!periods || periods.length === 0) return [];

  const sorted = [...periods].sort((a, b) => {
    const timeDiff = toMinutes(a.startTime) - toMinutes(b.startTime);
    if (timeDiff !== 0) return timeDiff;
    return a.periodNumber - b.periodNumber;
  });

  const groups: TodayPeriodGroup[] = [];

  for (const p of sorted) {
    // The group this period continues: the same class (assignment, section, lab batch) whose last period is the one
    // just before it. Searched among ALL groups, not only the row above - another class at the same times (a second
    // section, another year's timings) sits between a lab's periods in time order and used to split the lab apart.
    const lastGroup = groups.find((g) => {
      const last = g.periods[g.periods.length - 1];
      return p.periodNumber === last.periodNumber + 1
        && sameContinuousClass(last, p)
        && !!last.attendanceOnly === !!p.attendanceOnly
        // A period waiting on a colleague stays off the sheet of the periods that can be marked.
        && !!last.waitingMessage === !!p.waitingMessage
        // Only back-to-back in TIME too: a Lunch or Short Break between two periods keeps them two classes.
        && periodsTouch(last.endTime, p.startTime);
    });
    const isContinuous = !!lastGroup;

    if (isContinuous && lastGroup) {
      lastGroup.periods.push(p);
      lastGroup.periodNumbers.push(p.periodNumber);
      lastGroup.endTime = p.endTime;
      lastGroup.closeTime = p.closeTime || p.endTime;
    } else {
      groups.push({
        groupId: `${p.assignmentId}_${p.labBatch || "all"}_p${p.periodNumber}`,
        periods: [p],
        periodNumbers: [p.periodNumber],
        startTime: p.startTime,
        endTime: p.endTime,
        closeTime: p.closeTime || p.endTime,
        department: p.department,
        courseId: p.courseId,
        courseName: p.courseName,
        year: p.year,
        sectionId: p.sectionId,
        sectionName: p.sectionName,
        subjectId: p.subjectId,
        subjectName: p.subjectName,
        classroom: p.classroom,
        isOpen: p.isOpen,
        phase: phaseOf(p),
        labBatch: p.labBatch,
        allocated: p.allocated,
        adjustedFrom: p.adjustedFrom ?? null,
        attendanceOnly: !!p.attendanceOnly,
        unavailableMessage: p.unavailableMessage,
        waitingMessage: p.waitingMessage,
      });
    }
  }

  for (const g of groups) {
    g.isOpen = g.periods.some((p: TodayPeriod) => p.isOpen);
    if (g.periods.some((p: TodayPeriod) => phaseOf(p) === "OPEN")) g.phase = "OPEN";
    else if (g.periods.every((p: TodayPeriod) => phaseOf(p) === "ENDED")) g.phase = "ENDED";
    else g.phase = "UPCOMING";
  }

  return groups;
}

function updatedAtIso(s: StudentAttendanceSession | null): string | undefined {
  const u = (s as unknown as { updatedAt?: unknown })?.updatedAt;
  if (!u) return undefined;
  if (typeof u === "string") return u;
  if (typeof u === "object" && u !== null) {
    const o = u as { _seconds?: number; seconds?: number; toDate?: () => Date; toISOString?: () => string };
    if (typeof o.toDate === "function") return o.toDate().toISOString();
    if (typeof o._seconds === "number") return new Date(o._seconds * 1000).toISOString();
    if (typeof o.seconds === "number") return new Date(o.seconds * 1000).toISOString();
    if (typeof (o as unknown as Date).toISOString === "function") return (o as unknown as Date).toISOString();
  }
  try { return new Date(u as string).toISOString(); } catch { return undefined; }
}

// A saved period (no internet): open from its start until the end of the day by the phone's clock - the server
// still decides when it syncs (same day only, flagged "Marked offline").
function offlinePhase(p: TodayPeriod): Pick<TodayPeriod, "isOpen" | "phase"> {
  if (p.unavailableMessage || p.session?.status === "SUBMITTED") return { isOpen: false, phase: p.phase ?? "ENDED" };
  const [h, m] = p.startTime.split(":").map(Number);
  const started = istMinutesNow() >= h * 60 + m;
  return { isOpen: started, phase: started ? "OPEN" : "UPCOMING" };
}

// A period opened from the saved day: its attendance doesn't exist on the server yet - the queue creates it on sync.
function offlineSessionFor(p: TodayPeriod, date: string): StudentAttendanceSession {
  const entries = (p.roster ?? []).map((r) => ({ studentId: r.studentId, rollNumber: r.rollNumber, name: r.name, status: r.locked ? (r.lockedStatus ?? "ABSENT" as const) : r.status, ...(r.locked ? { locked: r.locked, ...(r.lockLabel ? { lockLabel: r.lockLabel } : {}) } : {}), ...(r.detained ? { detained: true as const } : {}) }));
  return {
    id: p.sessionId, assignmentId: p.assignmentId, date, periodNumber: p.periodNumber, sectionName: p.sectionName, subjectName: p.subjectName,
    status: "DRAFT", entries, totalStudents: entries.length, presentCount: 0, classNotes: "",
  } as unknown as StudentAttendanceSession;
}

// One screen for today's classes and, with ?late=, for one missed class (Mark Class Late): the same attendance sheet.
export default function MarkAttendanceRoute() {
  return (
    <Suspense fallback={<div className="h-64 rounded-lg border bg-muted/30 animate-pulse" />}>
      <MarkAttendanceSwitch />
    </Suspense>
  );
}

function MarkAttendanceSwitch() {
  const lateKey = useSearchParams().get("late");
  // Keyed: a missed class never shares marks or students with today's page.
  return <MarkAttendancePage key={lateKey ?? "today"} lateKey={lateKey} />;
}

function MarkAttendancePage({ lateKey }: { lateKey: string | null }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [periods, setPeriods] = useState<TodayPeriod[]>([]);
  const periodsRef = useRef<TodayPeriod[]>([]);
  useEffect(() => { periodsRef.current = periods; }, [periods]);
  const [noClassReason, setNoClassReason] = useState<string | null>(null);
  // Today's elective batches (one list across sections), each with its own period window.
  const [electivePeriods, setElectivePeriods] = useState<ElectivePeriod[]>([]);
  const [checkInGate, setCheckInGate] = useState<TodayPeriodsResponse["checkIn"] | null>(null);
  const [gateLeaves, setGateLeaves] = useState<Record<string, string>>({});
  const [dateStr, setDateStr] = useState<string>(todayStr());
  const [viewDate, setViewDate] = useState<string | null>(null);
  const viewDateRef = useRef<string | null>(null);
  const [allocations, setAllocations] = useState<LabAllocationSummary[]>([]);
  const [isLoadingPeriods, setIsLoadingPeriods] = useState(true);
  // True when the periods could not be loaded (server or database unreachable) and this device holds no saved copy
  // of the day: shown as "Server Not Responding", never as "No class assigned for today".
  const [periodsLoadFailed, setPeriodsLoadFailed] = useState(false);

  // Grouped active period state
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const expandedGroupIdRef = useRef<string | null>(null);
  useEffect(() => { expandedGroupIdRef.current = expandedGroupId; }, [expandedGroupId]);

  const [groupSessions, setGroupSessions] = useState<Record<number, StudentAttendanceSession>>({});
  const [studentRoster, setStudentRoster] = useState<{ studentId: string; name: string; rollNumber: string; detained?: boolean }[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoadingStudents, setIsLoadingStudents] = useState(false);

  // Cells a Day Scholar gate pass has locked ABSENT ("studentId:periodNumber"): shown as a tag, never a switch, and kept
  // out of every bulk action. The server refuses a change to them anyway; this just stops the page offering one.
  // A Unit Permission locks it too (Absent until the unit marks the student Present).
  const lockedCells = useMemo(() => {
    const out = new Map<string, LockTag>();
    for (const [pn, sess] of Object.entries(groupSessions)) for (const e of sess.entries) if (e.locked) out.set(`${e.studentId}:${pn}`, lockTagOf(e));
    return out;
  }, [groupSessions]);

  // Periods of the open sheet that already have their attendance: read only, even while the rest is being marked.
  const submittedPeriods = useMemo(() => {
    const out = new Set<number>();
    for (const [pn, sess] of Object.entries(groupSessions)) if (sess.status === "SUBMITTED") out.add(Number(pn));
    return out;
  }, [groupSessions]);

  // Draft state: studentId -> periodNumber -> status
  const [draft, setDraft] = useState<Record<string, Record<number, StudentAttendanceMark | null>>>({});
  const [mode, setMode] = useState<AttendanceMode | null>(null);
  const [classNotes, setClassNotes] = useState("");
  // Unit Covered: the subject's syllabus units (none = no syllabus yet, so nothing is asked) and the ones picked.
  const [syllabusUnits, setSyllabusUnits] = useState<{ no: number; title: string }[]>([]);
  const [unitsPicked, setUnitsPicked] = useState<number[]>([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showSubmitted, setShowSubmitted] = useState(false);

  // Saved on this device and waiting to sync (read only); items the server refused (`lastError`) are listed apart
  // and stay editable, so the faculty can complete them online.
  const pendingIdsOf = (q: QueuedSubmission[]) => new Set(q.filter((x) => !x.lastError).map((x) => x.sessionId));
  const [queuedIds, setQueuedIds] = useState<Set<string>>(() => pendingIdsOf(getQueue()));
  const [refused, setRefused] = useState<QueuedSubmission[]>(() => getQueue().filter((x) => x.lastError));
  const refreshQueue = useCallback(() => {
    const q = getQueue();
    setQueuedIds(pendingIdsOf(q));
    setRefused(q.filter((x) => x.lastError));
  }, []);
  // Showing the day saved on this device (no internet): when it was saved.
  const [savedDayAt, setSavedDayAt] = useState<string | null>(null);
  // Today was never saved: the earlier date (same weekday) whose classes are shown.
  const [savedFromDate, setSavedFromDate] = useState<string | null>(null);
  // Periods opened from the saved day this visit (not on the server yet).
  const offlineNewIds = useRef<Set<string>>(new Set());
  const [isSyncingQueue, setIsSyncingQueue] = useState(false);

  const syncPendingSubmissions = useCallback(async () => {
    if (getQueue().length === 0) return;
    setIsSyncingQueue(true);
    try {
      const outcomes = await trySyncQueue();
      refreshQueue();
      const synced = outcomes.filter((o) => o.result === "synced").length;
      if (synced > 0) {
        toast({ variant: "success", title: `${synced} saved attendance record${synced === 1 ? "" : "s"} submitted` });
        await fetchTodayPeriods();
      }
      for (const o of outcomes) {
        if (o.result === "conflict") {
          toast({ variant: "destructive", title: "A locally saved submission couldn't sync", description: `${o.error} - contact your Department Office.` });
        } else if (o.result === "rejected" && !o.repeat) {
          toast({ variant: "destructive", title: "Saved attendance not submitted", description: `${o.error} It is kept on this device - open the period to complete it.` });
        }
      }
    } finally {
      setIsSyncingQueue(false);
    }
  }, [refreshQueue]);

  // With internet: keep a copy of this page on the phone so it opens with no internet later (public/sw.js).
  // (Only at its own address: the service worker serves just that page offline; supporting staff open it from /college-staff.)
  useEffect(() => { if (window.location.pathname === "/panel/mark-attendance") void keepPageForOffline("/panel/mark-attendance"); }, []);

  useEffect(() => {
    const handler = () => void syncPendingSubmissions();
    window.addEventListener("online", handler);
    return () => window.removeEventListener("online", handler);
  }, [syncPendingSubmissions]);

  async function fetchTodayPeriods(): Promise<TodayPeriod[]> {
    // The late page holds the one missed class it opened, never today's list.
    if (lateKey) return periodsRef.current;
    try {
      // Today (not a past allocated date): also each period's student list, kept on the phone for no-internet marking.
      const query = viewDateRef.current ? `?date=${encodeURIComponent(viewDateRef.current)}` : "?withRosters=1";
      const res = await fetch(`/api/college/student-attendance/today-periods${query}`);
      if (!res.ok) throw new Error("Unable to load periods");
      const json = (await res.json()) as TodayPeriodsResponse & { noClassReason?: string; electivePeriods?: ElectivePeriod[] };
      setNoClassReason(json.noClassReason ?? null);
      setElectivePeriods(viewDateRef.current ? [] : json.electivePeriods ?? []);
      setCheckInGate(viewDateRef.current ? null : json.checkIn ?? null);
      setGateLeaves(viewDateRef.current ? {} : json.gateLeaves ?? {});
      const fetched = json.periods ?? [];
      setPeriodsLoadFailed(false);
      setPeriods(fetched);
      setDateStr(json.date ?? todayStr());
      setAllocations(json.allocations ?? []);
      setSavedDayAt(null);
      setSavedFromDate(null);
      const uid = useAuthStore.getState().user?.uid;
      if (!viewDateRef.current && uid && json.date) saveDay(uid, json.date, fetched);
      return fetched;
    } catch {
      // No internet: today's saved day, if this device has one - open by the phone's clock.
      const uid = useAuthStore.getState().user?.uid;
      const saved = !viewDateRef.current && uid ? loadDay<TodayPeriod>(uid, istToday()) : null;
      if (saved) {
        const local = saved.periods.map((p) => ({ ...p, ...offlinePhase(p) }));
        setPeriodsLoadFailed(false);
        setPeriods(local);
        setDateStr(saved.date);
        setSavedDayAt(saved.savedAt);
        setSavedFromDate(saved.fromDate ?? null);
        return local;
      }
      setPeriodsLoadFailed(true);
      setPeriods([]);
      return [];
    } finally {
      setIsLoadingPeriods(false);
    }
  }

  useEffect(() => {
    if (lateKey) return;
    let cancelled = false;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    function scheduleFrom(todayPeriods: TodayPeriod[]) {
      if (cancelled) return;
      if (timeoutId) clearTimeout(timeoutId);
      if (viewDateRef.current) return;
      const delay = nextPollDelayMs(todayPeriods);
      if (delay === null) return;
      timeoutId = setTimeout(() => { void tick(); }, delay);
    }

    async function tick() {
      if (cancelled) return;
      if (document.visibilityState === "visible") {
        scheduleFrom(await fetchTodayPeriods());
      } else {
        scheduleFrom(periodsRef.current);
      }
    }

    void (async () => {
      const fresh = await fetchTodayPeriods();
      await syncPendingSubmissions();
      scheduleFrom(fresh);
    })();

    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      void (async () => { scheduleFrom(await fetchTodayPeriods()); })();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      if (timeoutId) clearTimeout(timeoutId);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [syncPendingSubmissions, lateKey]);

  const groups = useMemo(() => {
    const out = groupTodayPeriods(periods);
    if (!lateKey || out.length < 2) return out;
    // A missed class is submitted as one sheet, however it was grouped in the Missed Classes list.
    const all = out.flatMap((g) => g.periods);
    return [{ ...out[0], periods: all, periodNumbers: all.map((p) => p.periodNumber), endTime: all[all.length - 1].endTime, closeTime: all[all.length - 1].endTime }];
  }, [periods, lateKey]);
  const isGroupSubmitted = (g: TodayPeriodGroup) =>
    g.periods.every((p: TodayPeriod) => isPeriodSubmitted(p));
  const visibleGroups = useMemo(() => groups.filter((g) => !isGroupSubmitted(g)), [groups]);
  const submittedGroups = useMemo(() => groups.filter((g) => isGroupSubmitted(g)), [groups]);

  function overlayQueuedForSession(session: StudentAttendanceSession): Record<string, StudentAttendanceMark | null> {
    const queued = getQueue().find((q: QueuedSubmission) => q.sessionId === session.id);
    if (queued) {
      const result: Record<string, StudentAttendanceMark | null> = {};
      for (const e of session.entries) result[e.studentId] = null;
      for (const e of queued.entries) result[e.studentId] = e.status as StudentAttendanceMark | null;
      return result;
    }
    return Object.fromEntries(session.entries.map((e) => [e.studentId, e.status]));
  }

  async function changeViewDate(next: string | null) {
    const today = todayStr();
    const target = next && next !== today ? next : null;
    if (target && !allocations.some((a) => a.ranges.some((r) => target >= r.from && target <= r.to))) {
      toast({ variant: "destructive", title: "Not allocated", description: "That date is not inside any date range allocated to you." });
      return;
    }
    viewDateRef.current = target;
    setViewDate(target);
    setExpandedGroupId(null);
    setGroupSessions({});
    setIsLoadingPeriods(true);
    await fetchTodayPeriods();
  }

  async function handleOpenGroup(g: TodayPeriodGroup) {
    const canViewSubmitted = g.periods.every((p: TodayPeriod) => p.session?.status === "SUBMITTED" && !!p.session.entries?.length);
    if (!g.isOpen && !canViewSubmitted) return;
    setExpandedGroupId(g.groupId);
    setIsLoadingStudents(true);
    setLoadError(null);
    // Forget the class opened before this one. If this class is refused (e.g. "divide into lab batches"), the page
    // would otherwise keep showing the PREVIOUS class's students under this class's periods.
    setStudentRoster([]);
    setGroupSessions({});
    setDraft({});

    try {
      const fetchedSessions: Record<number, StudentAttendanceSession> = {};
      let notes = "";
      // The server's own reason for a refused period (e.g. two labs at once with no lab batches, or the class time
      // is over) - shown instead of a bare "unable to load", so the faculty knows what to do.
      let refusal = "";

      await Promise.all(
        g.periods.map(async (p: TodayPeriod) => {
          if (p.session && p.session.entries?.length) {
            fetchedSessions[p.periodNumber] = p.session as StudentAttendanceSession;
            if (p.session.classNotes) notes = p.session.classNotes;
            return;
          }
          let res: Response | null = null;
          try {
            res = await fetch("/api/college/student-attendance", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ assignmentId: p.assignmentId, date: dateStr, periodNumber: p.periodNumber }),
            });
          } catch {
            res = null;
          }
          // No internet: open it from the student list saved on this device.
          if (!res) {
            if (p.roster?.length) {
              fetchedSessions[p.periodNumber] = offlineSessionFor(p, dateStr);
              offlineNewIds.current.add(p.sessionId);
            }
            return;
          }
          const json = (await res.json().catch(() => ({}))) as { session?: StudentAttendanceSession; error?: string };
          if (res.ok && json.session) {
            fetchedSessions[p.periodNumber] = json.session;
            if (json.session.classNotes) notes = json.session.classNotes;
          } else if (!refusal && json.error) {
            refusal = json.error;
          }
        })
      );

      if (Object.keys(fetchedSessions).length === 0) {
        setLoadError(refusal || "Unable to load attendance sessions. Refresh and try again.");
        return;
      }
      // Some periods of the block opened, some didn't: say which (and why) instead of showing them as markable.
      const missing = g.periods.filter((p: TodayPeriod) => !fetchedSessions[p.periodNumber]).map((p: TodayPeriod) => p.periodNumber);
      if (missing.length > 0) {
        toast({ variant: "destructive", title: `Period ${missing.join(", ")} could not be opened`, description: refusal || "Open the class again to mark it." });
      }

      setGroupSessions(fetchedSessions);
      setClassNotes(notes);
      setUnitsPicked((Object.values(fetchedSessions).find((x) => x.unitsCovered?.length)?.unitsCovered ?? []).map((u) => u.no));

      const firstSession = Object.values(fetchedSessions)[0];
      // Sorted here as well as on the server: a sheet opened before the Regd. No order fix keeps its stored order.
      const roster = firstSession
        ? sortStudentsForList(firstSession.entries.map((e) => ({ studentId: e.studentId, name: e.name, rollNumber: e.rollNumber, detained: e.detained === true })))
        : [];
      setStudentRoster(roster);

      const initialMode: AttendanceMode = "ABSENTEES";
      setMode(initialMode);

      const initialDraft: Record<string, Record<number, StudentAttendanceMark | null>> = {};

      for (const st of roster) {
        initialDraft[st.studentId] = {};
        for (const p of g.periods) {
          const sess = fetchedSessions[p.periodNumber];
          const savedMarks = sess ? overlayQueuedForSession(sess) : {};
          const existing = savedMarks[st.studentId];
          const sessEntry = sess?.entries.find((e) => e.studentId === st.studentId);

          if (sessEntry?.status === "ON_DUTY") {
            initialDraft[st.studentId][p.periodNumber] = "ON_DUTY";
          } else if (sessEntry?.locked) {
            initialDraft[st.studentId][p.periodNumber] = sessEntry.status === "PRESENT" ? "PRESENT" : "ABSENT"; // a gate pass / unit permission: not changeable
          } else if (existing != null) {
            initialDraft[st.studentId][p.periodNumber] = existing;
          } else {
            initialDraft[st.studentId][p.periodNumber] = defaultFillFor(initialMode);
          }
        }
      }

      setDraft(initialDraft);
    } catch {
      setLoadError("Unable to load students");
    } finally {
      setIsLoadingStudents(false);
    }
  }

  // The reason was given and the class list opened: show it exactly as a class of today.
  function openLateClass(date: string, opened: LatePeriod[]) {
    const mapped: TodayPeriod[] = opened.map(({ missed, session }) => ({
      assignmentId: missed.assignmentId, periodNumber: missed.periodNumber, startTime: missed.startTime, endTime: missed.endTime,
      department: missed.department, courseId: "", courseName: "", year: missed.year, sectionId: missed.sectionId,
      sectionName: missed.sectionName, subjectId: missed.subjectId ?? "", subjectName: missed.subjectName, classroom: null,
      sessionId: session.id, session, sessionStatus: session.status, isOpen: true, phase: "OPEN", labBatch: missed.labBatch ?? null,
      attendanceOnly: !!session.attendanceOnly,
    }));
    periodsRef.current = mapped;
    setPeriods(mapped);
    setDateStr(date);
    const g = groupTodayPeriods(mapped)[0];
    void handleOpenGroup({ ...g, periods: mapped, periodNumbers: mapped.map((p) => p.periodNumber), endTime: mapped[mapped.length - 1].endTime });
  }

  function handleModeToggle(next: AttendanceMode, checked: boolean) {
    const expandedGroup = groups.find((g: TodayPeriodGroup) => g.groupId === expandedGroupId);
    if (!expandedGroup) return;

    if (checked) {
      setMode(next);
      setDraft((prev) => {
        const nextDraft: Record<string, Record<number, StudentAttendanceMark | null>> = {};
        for (const st of studentRoster) {
          nextDraft[st.studentId] = {};
          for (const p of expandedGroup.periods) {
            const sess = groupSessions[p.periodNumber];
            const sessEntry = sess?.entries.find((e) => e.studentId === st.studentId);
            if (sessEntry?.status === "ON_DUTY" || prev[st.studentId]?.[p.periodNumber] === "ON_DUTY") {
              nextDraft[st.studentId][p.periodNumber] = "ON_DUTY";
            } else if (sessEntry?.locked) {
              nextDraft[st.studentId][p.periodNumber] = sessEntry.status === "PRESENT" ? "PRESENT" : "ABSENT";
            } else if (isPeriodSubmitted(p, sess)) {
              nextDraft[st.studentId][p.periodNumber] = prev[st.studentId]?.[p.periodNumber] ?? null;
            } else {
              nextDraft[st.studentId][p.periodNumber] = defaultFillFor(next);
            }
          }
        }
        return nextDraft;
      });
    } else {
      setMode((prev) => (prev === next ? null : prev));
    }
  }

  function handleCellToggle(studentId: string, periodNumber: number, checked: boolean) {
    if (!mode) return;
    const meaning = checkedMeaningFor(mode);
    const opposite: StudentAttendanceMark = meaning === "PRESENT" ? "ABSENT" : "PRESENT";

    setDraft((prev) => {
      const studentMarks = prev[studentId] ? { ...prev[studentId] } : {};
      if (studentMarks[periodNumber] === "ON_DUTY" || submittedPeriods.has(periodNumber) || lockedCells.has(`${studentId}:${periodNumber}`)) return prev;
      studentMarks[periodNumber] = checked ? meaning : opposite;
      return { ...prev, [studentId]: studentMarks };
    });
  }

  function handleColumnBulkSet(periodNumber: number, targetStatus: StudentAttendanceMark) {
    setDraft((prev) => {
      const nextDraft = { ...prev };
      for (const st of studentRoster) {
        const currentVal = nextDraft[st.studentId]?.[periodNumber];
        if (currentVal !== "ON_DUTY" && !submittedPeriods.has(periodNumber) && !lockedCells.has(`${st.studentId}:${periodNumber}`)) {
          nextDraft[st.studentId] = {
            ...(nextDraft[st.studentId] || {}),
            [periodNumber]: targetStatus,
          };
        }
      }
      return nextDraft;
    });
  }

  function handleRowBulkSet(studentId: string, targetStatus: StudentAttendanceMark) {
    const expandedGroup = groups.find((g: TodayPeriodGroup) => g.groupId === expandedGroupId);
    if (!expandedGroup) return;

    setDraft((prev) => {
      const studentMarks = prev[studentId] ? { ...prev[studentId] } : {};
      for (const p of expandedGroup.periods) {
        if (studentMarks[p.periodNumber] !== "ON_DUTY" && !submittedPeriods.has(p.periodNumber) && !lockedCells.has(`${studentId}:${p.periodNumber}`)) {
          studentMarks[p.periodNumber] = targetStatus;
        }
      }
      return { ...prev, [studentId]: studentMarks };
    });
  }

  const expandedGroup = useMemo(
    () => groups.find((g: TodayPeriodGroup) => g.groupId === expandedGroupId) ?? null,
    [groups, expandedGroupId]
  );

  const isQueuedPending = useMemo(
    () => expandedGroup?.periods.some((p: TodayPeriod) => queuedIds.has(p.sessionId)) ?? false,
    [expandedGroup, queuedIds]
  );

  const isAllGroupSubmitted = useMemo(
    () => expandedGroup?.periods.every((p: TodayPeriod) => groupSessions[p.periodNumber]?.status === "SUBMITTED" || p.session?.status === "SUBMITTED") ?? false,
    [expandedGroup, groupSessions]
  );

  const isReadOnly = isAllGroupSubmitted || isQueuedPending;
  const isExpandedOpen = expandedGroup?.isOpen ?? false;

  // The subject's units for the open class (read only; a subject with no syllabus, or no internet, shows no unit box).
  const unitSubjectId = expandedGroup && !expandedGroup.attendanceOnly ? expandedGroup.subjectId : "";
  useEffect(() => {
    setSyllabusUnits([]);
    if (!unitSubjectId) return;
    let live = true;
    fetch(`/api/college/student-attendance/units?subjectId=${encodeURIComponent(unitSubjectId)}`)
      .then((r) => (r.ok ? r.json() : { units: [] }))
      .then((j: { units?: { no: number; title: string }[] }) => { if (live) setSyllabusUnits(Array.isArray(j.units) ? j.units : []); })
      .catch(() => { /* offline or unavailable: the unit box is simply not shown */ });
    return () => { live = false; };
  }, [unitSubjectId]);
  // The per-student "all periods" buttons only make sense when this page holds more than one period.
  const showRowBulk = !isReadOnly && isExpandedOpen && !!mode && (expandedGroup?.periodNumbers.length ?? 0) > 1;

  const totalPossibleMarks = (expandedGroup?.periodNumbers.length ?? 0) * studentRoster.length;

  const markedCount = useMemo(() => {
    if (!expandedGroup) return 0;
    let count = 0;
    for (const st of studentRoster) {
      for (const pNum of expandedGroup.periodNumbers) {
        if (draft[st.studentId]?.[pNum] != null) count++;
      }
    }
    return count;
  }, [expandedGroup, studentRoster, draft]);

  const allMarked = totalPossibleMarks > 0 && markedCount === totalPossibleMarks;
  // A leave substitute covering the absent faculty's own class (a lab, or a section they don't teach) marks attendance only.
  const attendanceOnly = !!expandedGroup?.attendanceOnly;
  // A CRT period has no topic to record (the server saves it as "CRT"), same as a Counselling period.
  const isCrtGroup = !!expandedGroup?.periods.some((p) => p.crt);
  const hasClassWorkRecord = classNotes.trim().length > 0 || attendanceOnly || isCrtGroup;
  // Asked only for a class that is still being marked (an already submitted period is never asked), and only when the
  // subject has units. Attendance-only and CRT periods are not asked.
  // Only today's class, marked now: a class of another date (an allocated lab day) is never asked.
  const needsUnit = syllabusUnits.length > 0 && !attendanceOnly && !isCrtGroup && !viewDate && !lateKey;
  const unitsOk = !needsUnit || unitsPicked.length > 0;
  const unitsCoveredBody = syllabusUnits.filter((u) => unitsPicked.includes(u.no));
  const canSubmit = allMarked && hasClassWorkRecord && unitsOk && isExpandedOpen && !isReadOnly;

  async function handleSubmit() {
    if (!expandedGroup || !canSubmit) return;
    setIsSubmitting(true);

    const isOffline = typeof navigator !== "undefined" && !navigator.onLine;
    // Late Marking is never saved on the device for later: the server checks it at the time it is sent.
    if (lateKey && isOffline) {
      setIsSubmitting(false);
      toast({ variant: "destructive", title: "Unable to submit the attendance.", description: "Check the connection and try again." });
      return;
    }
    const failedPeriods: string[] = [];
    const sent: number[] = [];
    // The phone's time at Submit - sent with anything saved for later, so the server accepts it the same day.
    const markedAt = new Date().toISOString();
    let queuedNew = false;
    const toSend = expandedGroup.periods.filter((p: TodayPeriod) => !isPeriodSubmitted(p, groupSessions[p.periodNumber]));

    for (const p of toSend) {
      const sess = groupSessions[p.periodNumber];
      // A period that could not be opened is never counted as submitted (it used to be skipped silently while the
      // message said every period was submitted).
      if (!sess) {
        if (p.session?.status !== "SUBMITTED") failedPeriods.push(`Period ${p.periodNumber}: not opened - open the class again to mark it`);
        continue;
      }

      const entries = studentRoster.map((st) => ({
        studentId: st.studentId,
        status: draft[st.studentId]?.[p.periodNumber] ?? defaultFillFor(mode || "ABSENTEES"),
      }));

      const expectedUpdatedAt = updatedAtIso(sess);
      const isNew = offlineNewIds.current.has(sess.id);

      if (isOffline || isNew) {
        if (isNew) queuedNew = true;
        enqueueSubmission({
          markedAt,
          isNew,
          sessionId: sess.id,
          assignmentId: sess.assignmentId,
          date: sess.date,
          periodNumber: p.periodNumber,
          subjectName: sess.subjectName,
          sectionName: sess.sectionName,
          entries,
          classNotes,
          ...(needsUnit ? { unitsCovered: unitsCoveredBody } : {}),
          expectedUpdatedAt,
        });
        refreshQueue();
      } else {
        try {
          const res = await fetch(`/api/college/student-attendance/${sess.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              entries, classNotes, ...(needsUnit ? { unitsCovered: unitsCoveredBody } : {}), submit: true, expectedUpdatedAt,
              // A Honors / Minor period has no saved draft, so its late reason travels with the submit.
              ...(lateKey && sess.lateMark ? { lateMark: { reason: sess.lateMark.reason } } : {}),
            }),
          });
          if (!res.ok) {
            const json = (await res.json().catch(() => ({}))) as { error?: string };
            failedPeriods.push(`Period ${p.periodNumber}: ${json.error ?? "Unable to submit"}`);
          } else {
            sent.push(p.periodNumber);
            // Submitted online: any copy of this period saved on the device earlier is done with.
            for (const q of getQueue()) if (q.sessionId === sess.id) discardQueued(q.queueId);
          }
        } catch (err) {
          if (err instanceof TypeError && !lateKey) {
            enqueueSubmission({
              markedAt,
              sessionId: sess.id,
              assignmentId: sess.assignmentId,
              date: sess.date,
              periodNumber: p.periodNumber,
              subjectName: sess.subjectName,
              sectionName: sess.sectionName,
              entries,
              classNotes,
              ...(needsUnit ? { unitsCovered: unitsCoveredBody } : {}),
              expectedUpdatedAt,
            });
            refreshQueue();
          } else {
            failedPeriods.push(`Period ${p.periodNumber}: Network error`);
          }
        }
      }
    }

    setIsSubmitting(false);

    refreshQueue();
    if (lateKey) {
      finishLate(sent, failedPeriods);
      return;
    }
    if (isOffline || (queuedNew && failedPeriods.length === 0 && !navigator.onLine)) {
      toast({ variant: "success", title: "Saved on this device", description: "No connection. It will be submitted automatically when you are back online." });
    } else if (queuedNew) {
      // Opened from the saved day and the phone says it's online: try to send it now; if the connection is not
      // really there yet, it stays saved on this device.
      await syncPendingSubmissions();
      if (getQueue().some((q) => !q.lastError)) {
        toast({ variant: "success", title: "Saved on this device", description: "It will be submitted automatically when the connection is back." });
      }
    } else if (failedPeriods.length === 0) {
      toast({ variant: "success", title: `Attendance submitted for ${toSend.length} period${toSend.length > 1 ? "s" : ""}` });
      setExpandedGroupId(null);
    } else {
      toast({ variant: "destructive", title: "Some periods failed to submit", description: failedPeriods.join(" | ") });
    }

    void fetchTodayPeriods();
  }

  function finishLate(sent: number[], failed: string[]) {
    if (failed.length > 0) {
      // What did go through is read only from now on; the rest can be sent again.
      setGroupSessions((prev) => Object.fromEntries(Object.entries(prev).map(([n, s]) => [n, sent.includes(Number(n)) ? { ...s, status: "SUBMITTED" as const } : s])));
      toast({ variant: "destructive", title: "Unable to submit some periods.", description: failed.join(" | ") });
      return;
    }
    const first = periods[0];
    const done = new Set(periods.map((p) => p.periodNumber));
    queryClient.setQueryData<{ days?: number; periods?: Missed[] }>(["late-mark-missed"], (old) =>
      old?.periods ? { ...old, periods: old.periods.filter((p) => !(p.assignmentId === first.assignmentId && p.date === dateStr && done.has(p.periodNumber))) } : old);
    void queryClient.invalidateQueries({ queryKey: ["late-mark-missed"] });
    // The home page keeps its own copy of the list for 5 minutes: drop it so the marked class is gone there too.
    void queryClient.invalidateQueries({ queryKey: ["faculty-home", "late-mark"] });
    toast({ variant: "success", title: "Attendance submitted.", description: "Marked late - your HOD has been told." });
    router.push("/panel/mark-attendance");
  }

  return (
    <div className="space-y-6">
      {lateKey ? (
        <>
          <PageHeader
            title="Mark Class Late"
            description="Record the attendance of a missed class. Your HOD is told, with your reason."
            actions={<Button variant="outline" asChild><Link href="/panel/mark-attendance"><ArrowLeft className="h-4 w-4 mr-2" />Back</Link></Button>}
          />
          <LateMarkReason lateKey={lateKey} opened={periods.length > 0} onOpened={openLateClass} />
        </>
      ) : (
        <>
      <PageHeader
        title="Mark Attendance"
        description="Today's scheduled classes as per the published timetable. Consecutive lab periods are grouped into a single session, with attendance recorded separately for each period."
      />

      {!viewDate && checkInGate?.required && checkInGate.blocked && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="flex items-center gap-1.5"><Lock className="h-4 w-4 shrink-0" />{checkInGate.blocked}</span>
          {checkInGate.code === "CHECK_IN_REQUIRED" && (
            <Button asChild size="sm" variant="outline">
              <Link href={selfAttendancePath(useAuthStore.getState().user?.role)}>Check In</Link>
            </Button>
          )}
        </div>
      )}

      {/* Late Marking is for faculty; supporting staff post their CRT period on the day. */}
      {!viewDate && useAuthStore.getState().user?.role !== "COLLEGE_STAFF" && <MissedClassesCard />}

      {/* Elective batch classes of today (students of several sections, one list) - marked here like any class. */}
      {!viewDate && <ElectiveAttendanceMarker periods={electivePeriods} onSaved={() => void fetchTodayPeriods()} />}
      {!viewDate && <ProgrammeAttendance view="faculty" />}

      <div className="flex items-center gap-2">
        <Button variant="outline" size="sm" onClick={() => void fetchTodayPeriods()} disabled={isLoadingPeriods}>
          <RefreshCw className="h-4 w-4" /> Refresh
        </Button>
        <span className="text-xs text-muted-foreground">Date: {formatDateDDMMYYYY(dateStr)} (IST)</span>
      </div>

      {allocations.length > 0 && (
        <Card className="border-violet-200 bg-violet-50">
          <CardContent className="space-y-3 py-4 text-sm text-violet-950">
            <p className="font-medium">Lab attendance allocated to you</p>
            <ul className="space-y-1 text-xs">
              {allocations.map((a) => (
                <li key={a.assignmentId}>
                  <strong>{a.subjectName}{a.subjectCode ? ` (${a.subjectCode})` : ""}</strong> · {a.courseName} {ordinalYear(a.year)} · Section {a.sectionName}
                  {" - "}
                  {a.ranges.map((r) => (r.from === r.to ? formatDateDDMMYYYY(r.from) : `${formatDateDDMMYYYY(r.from)} to ${formatDateDDMMYYYY(r.to)}`)).join(", ")}
                </li>
              ))}
            </ul>
            <div className="flex flex-wrap items-center gap-2">
              <Label htmlFor="alloc-date" className="text-xs">Mark for date</Label>
              <Input
                id="alloc-date"
                type="date"
                className="h-9 w-44 rounded-md border bg-background px-2 text-sm"
                value={viewDate ?? ""}
                max={todayStr()}
                onChange={(e) => void changeViewDate(e.target.value || null)}
              />
              {viewDate && (
                <Button size="sm" variant="outline" onClick={() => void changeViewDate(null)}>Back to today</Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {queuedIds.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <span className="flex items-center gap-1.5">
            <CloudOff className="h-4 w-4 shrink-0" />
            {`${queuedIds.size} attendance record${queuedIds.size === 1 ? "" : "s"} saved on this device — pending sync.`}
          </span>
          <Button size="sm" variant="outline" onClick={() => void syncPendingSubmissions()} loading={isSyncingQueue}>
            <CloudUpload className="h-3.5 w-3.5" /> Sync Now
          </Button>
        </div>
      )}

      <AddToHomeScreen />

      {savedDayAt && (
        <div className="flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
          <CloudOff className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            {savedFromDate
              ? <>No internet connection. Today&apos;s timetable could not be checked, so your classes from {formatDateDDMMYYYY(savedFromDate)} (same weekday) are shown. </>
              : <>No internet connection. Showing today&apos;s classes saved on this device at {new Date(savedDayAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}. </>}
            You can mark attendance; it is saved here and submitted automatically when you are back online (today only).
          </span>
        </div>
      )}

      {refused.length > 0 && (
        <div className="space-y-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <p className="font-medium">Saved attendance that could not be submitted</p>
          <ul className="space-y-1.5 text-xs">
            {refused.map((q) => (
              <li key={q.queueId} className="flex flex-wrap items-center justify-between gap-2">
                <span>{q.subjectName} · Section {q.sectionName} · Period {q.periodNumber ?? "-"}: {q.lastError} Open the period to complete it.</span>
                <Button size="sm" variant="outline" onClick={() => { discardQueued(q.queueId); refreshQueue(); }}>Discard</Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {isLoadingPeriods ? (
        <div className="h-40 rounded-lg border bg-muted/30 animate-pulse" />
      ) : periodsLoadFailed ? (
        <ServerDownNotice what="your classes" onRetry={() => { setIsLoadingPeriods(true); void fetchTodayPeriods(); }} />
      ) : visibleGroups.length === 0 ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            <CalendarClock className="mx-auto mb-3 h-8 w-8 text-muted-foreground/60" />
            {groups.length > 0
              ? (viewDate ? "All allocated lab periods for this date have already been marked." : "All classes for today have already been marked.")
              : (viewDate ? (noClassReason ? `No classes on this date - ${noClassReason}.` : "No allocated lab period falls on this date.") : noClassReason ? `No classes today - ${noClassReason}.` : "No class assigned for today.")}
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden">
          {/* Mobile view */}
          <div className="divide-y sm:hidden">
            {visibleGroups.map((g: TodayPeriodGroup) => {
              const isSubmitted = g.periods.every((p: TodayPeriod) => p.session?.status === "SUBMITTED");
              const isPending = g.periods.some((p: TodayPeriod) => queuedIds.has(p.sessionId));
              const periodLabel = g.periodNumbers.length > 1 ? `Periods ${g.periodNumbers.join(", ")}` : `P${g.periodNumbers[0]}`;
              const badge = isPending ? "bg-amber-100 text-amber-800 border-amber-200" : isSubmitted ? "bg-green-100 text-green-800 border-green-200" : g.phase === "OPEN" ? "bg-emerald-100 text-emerald-800 border-emerald-200" : g.phase === "UPCOMING" ? "bg-slate-100 text-slate-700 border-slate-200" : "bg-amber-100 text-amber-800 border-amber-200";
              const isExpanded = expandedGroupId === g.groupId;
              return (
                <div key={g.groupId} className={`p-4 space-y-2 ${isExpanded ? "bg-blue-50/60" : ""}`}>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">{periodLabel} · {formatTime12h(g.startTime)} – {formatTime12h(g.endTime)}</p>
                      <p className="text-muted-foreground">{g.subjectName} ({g.courseName} {ordinalYear(g.year)})</p>
                      <p className="text-muted-foreground">Section {g.sectionName}{g.labBatch ? ` · Batch ${g.labBatch}` : ""}</p>
                      {g.adjustedFrom && <p className="text-xs text-blue-700">{g.adjustedFrom.onLeave ? "Covering" : "Adjusted class -"} {g.adjustedFrom.facultyName}&apos;s period ({g.adjustedFrom.subjectName}){g.adjustedFrom.onLeave ? " - on leave; teach your subject" : ""}</p>}
                      {g.attendanceOnly && <p className="text-xs text-blue-700">Covering a colleague on leave - attendance only</p>}
                      {g.waitingMessage && <p className="text-xs text-amber-900">{g.waitingMessage}</p>}
                    </div>
                    <span className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge}`}>
                      {isPending ? "Pending Sync" : isSubmitted || g.phase === "ENDED" ? "Closed" : g.phase === "UPCOMING" ? "Upcoming" : "Open"}
                    </span>
                  </div>
                  {g.isOpen ? (
                    <Button size="sm" variant={isSubmitted || isPending ? "outline" : "default"} className="w-full" onClick={() => void handleOpenGroup(g)}>
                      {isSubmitted || isPending ? "View" : "Mark Attendance"}
                    </Button>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="h-3.5 w-3.5" /> {g.unavailableMessage ? "Not available" : g.phase === "UPCOMING" ? `Opens ${formatTime12h(g.startTime)}` : "Time over"}</span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Desktop Table View */}
          <div className="hidden overflow-x-auto sm:block">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-4 py-3">Period(s)</th>
                  <th className="px-4 py-3">Time Window</th>
                  <th className="px-4 py-3">Subject</th>
                  <th className="px-4 py-3">Section</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {visibleGroups.map((g: TodayPeriodGroup) => {
                  const isSubmitted = g.periods.every((p: TodayPeriod) => p.session?.status === "SUBMITTED");
                  const isPending = g.periods.some((p: TodayPeriod) => queuedIds.has(p.sessionId));
                  const periodLabel = g.periodNumbers.length > 1 ? `Periods ${g.periodNumbers.join(", ")}` : `P${g.periodNumbers[0]}`;
                  const badge = isPending ? "bg-amber-100 text-amber-800 border-amber-200" : isSubmitted ? "bg-green-100 text-green-800 border-green-200" : g.phase === "OPEN" ? "bg-emerald-100 text-emerald-800 border-emerald-200" : g.phase === "UPCOMING" ? "bg-slate-100 text-slate-700 border-slate-200" : "bg-amber-100 text-amber-800 border-amber-200";
                  const isExpanded = expandedGroupId === g.groupId;
                  return (
                    <tr key={g.groupId} className={isExpanded ? "bg-blue-50/60" : ""}>
                      <td className="px-4 py-3 font-medium">{periodLabel}</td>
                      <td className="px-4 py-3 whitespace-nowrap">{formatTime12h(g.startTime)} – {formatTime12h(g.endTime)}</td>
                      <td className="px-4 py-3">{g.subjectName} <span className="text-muted-foreground">({g.courseName} {ordinalYear(g.year)})</span>
                        {g.adjustedFrom && <span className="block text-xs text-blue-700">{g.adjustedFrom.onLeave ? "Covering" : "Adjusted class -"} {g.adjustedFrom.facultyName}&apos;s period ({g.adjustedFrom.subjectName})</span>}
                        {g.attendanceOnly && <span className="block text-xs text-blue-700">Covering a colleague on leave - attendance only</span>}
                        {g.waitingMessage && <span className="block text-xs text-amber-900">{g.waitingMessage}</span>}</td>
                      <td className="px-4 py-3">{g.sectionName}{g.labBatch ? ` (${g.labBatch})` : ""}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge}`}>
                          {isPending ? "Pending Sync" : isSubmitted || g.phase === "ENDED" ? "Closed" : g.phase === "UPCOMING" ? "Upcoming" : "Open"}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {g.isOpen ? (
                          <Button size="sm" variant={isSubmitted || isPending ? "outline" : "default"} onClick={() => void handleOpenGroup(g)}>
                            {isSubmitted || isPending ? "View" : "Mark Attendance"}
                          </Button>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Clock className="h-3.5 w-3.5" /> {g.unavailableMessage ? "Not available" : g.phase === "UPCOMING" ? `Opens ${formatTime12h(g.startTime)}` : "Time over"}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="bg-amber-50 px-4 py-2 text-xs text-amber-900 border-t">Attendance can be marked only during the class time. Continuous lab periods are marked together on one sheet.</div>
        </Card>
      )}

      {submittedGroups.length > 0 && (
        <div className="space-y-2">
          <Button type="button" variant="ghost" size="sm" className="text-muted-foreground" onClick={() => setShowSubmitted((v) => !v)}>
            {showSubmitted ? "Hide" : "View"} submitted today ({submittedGroups.length})
          </Button>
          {showSubmitted && (
            <Card className="overflow-hidden">
              <div className="divide-y">
                {submittedGroups.map((g: TodayPeriodGroup) => {
                  const periodLabel = g.periodNumbers.length > 1 ? `Periods ${g.periodNumbers.join(", ")}` : `P${g.periodNumbers[0]}`;
                  const sharedBy = g.periods.find((p) => p.sharedSubmittedBy)?.sharedSubmittedBy;
                  const canView = g.periods.every((p) => p.session?.status === "SUBMITTED" && !!p.session.entries?.length);
                  return (
                    <div key={g.groupId} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
                      <div>
                        <p className="font-medium">{periodLabel} · {g.subjectName} · Section {g.sectionName}{g.labBatch ? ` (${g.labBatch})` : ""}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatTime12h(g.startTime)} – {formatTime12h(g.endTime)}
                          {sharedBy ? ` · Marked by ${sharedBy}` : " · Submitted"}
                        </p>
                      </div>
                      {canView && (
                        <Button size="sm" variant="outline" onClick={() => void handleOpenGroup(g)}>View</Button>
                      )}
                    </div>
                  );
                })}
              </div>
            </Card>
          )}
        </div>
      )}

        </>
      )}

      {expandedGroupId && isLoadingStudents && <div className="h-64 rounded-lg border bg-muted/30 animate-pulse" />}

      {expandedGroupId && !isLoadingStudents && loadError && (
        <Card>
          <CardContent className="mx-auto max-w-2xl py-12 text-center text-sm text-muted-foreground">{loadError}</CardContent>
        </Card>
      )}

      {expandedGroupId && !isLoadingStudents && expandedGroup && studentRoster.length > 0 && (
        <>
          {!isExpandedOpen && !isReadOnly && (
            <Card className="border-amber-200 bg-amber-50">
              <CardContent className="py-4 text-sm text-amber-900">
                This period group is not open now ({formatTime12h(expandedGroup.startTime)} – {formatTime12h(expandedGroup.closeTime ?? expandedGroup.endTime)}). Attendance can be marked only during the class time - contact the Department Office for a correction.
              </CardContent>
            </Card>
          )}

          {expandedGroup.labBatch && (
            <Card className="border-blue-200 bg-blue-50">
              <CardContent className="py-3 text-sm text-blue-900">
                Split lab period ({expandedGroup.labBatch}) - roster is only this batch, not the whole section.
              </CardContent>
            </Card>
          )}

          <div className="flex flex-col gap-3 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <Info className="h-4 w-4 shrink-0" />
              <span>
                Total Students: <strong>{studentRoster.length}</strong>
                <span className="mx-2 text-blue-300">|</span>
                Periods: <strong>{expandedGroup.periodNumbers.join(", ")}</strong>
                <span className="mx-2 text-blue-300">|</span>
                Marks Recorded: <strong>{markedCount}</strong> / {totalPossibleMarks}
              </span>
            </div>
            {isQueuedPending ? (
              <span className="flex items-center gap-1.5 font-medium text-amber-700">
                <CloudOff className="h-4 w-4" /> Saved on this device; waiting to sync (read only)
              </span>
            ) : isReadOnly ? (
              <span className="flex items-center gap-1.5 font-medium text-emerald-700">
                <Lock className="h-4 w-4" /> Closed — attendance submitted{expandedGroup.periods.find((p) => p.sharedSubmittedBy)?.sharedSubmittedBy ? ` by ${expandedGroup.periods.find((p) => p.sharedSubmittedBy)!.sharedSubmittedBy}` : ""} (Read-only)
              </span>
            ) : isExpandedOpen ? (
              <span className="flex items-center gap-1.5 font-medium text-blue-700">
                <Pencil className="h-4 w-4" /> {lateKey ? "Marking late — mark per period" : "Open now — mark per period"}
              </span>
            ) : (
              <span className="flex items-center gap-1.5 font-medium text-amber-700"><Clock className="h-4 w-4" /> Closed — Contact Dept Office</span>
            )}
          </div>

          {isReadOnly && (
            <Card>
              <CardContent className="space-y-4 py-4 text-sm">
                {expandedGroup.periodNumbers.map((pNum: number) => (
                  <div key={pNum} className="space-y-2">
                    <p className="font-medium">Period {pNum}</p>
                    <div className="grid gap-3 sm:grid-cols-2">
                      {([["PRESENT", "Presentees", "text-blue-700 dark:text-blue-400"], ["ABSENT", "Absentees", "text-red-700 dark:text-red-400"]] as const).map(([mark, label, tone]) => {
                        const rows = studentRoster.filter((st) => draft[st.studentId]?.[pNum] === mark);
                        return (
                          <div key={mark} className="rounded-md border p-3">
                            <p className={`font-semibold ${tone}`}>{label}: {rows.length}</p>
                            <p className="mt-1 break-words font-mono text-sm sm:text-xs">{rows.map((st) => st.rollNumber || st.name).join(", ") || "None"}</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}

          <Card className="w-full overflow-hidden">
            {!isReadOnly && isExpandedOpen && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b px-3 py-2.5 sm:gap-4 sm:px-4 sm:py-3">
                <div className="flex flex-wrap items-center gap-4 sm:gap-6">
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <Switch checked={mode === "ABSENTEES"} onCheckedChange={(c) => handleModeToggle("ABSENTEES", c)} aria-label="Check absentees" />
                    Check Absentees
                  </label>
                  <label className="flex items-center gap-2 text-sm font-medium">
                    <Switch checked={mode === "PRESENTEES"} onCheckedChange={(c) => handleModeToggle("PRESENTEES", c)} aria-label="Check presentees" />
                    Check Presentees
                  </label>
                </div>
              </div>
            )}

            {!isReadOnly && isExpandedOpen && !mode && (
              <p className="border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">Select an option above to enable the roster controls.</p>
            )}

            {!isReadOnly && isExpandedOpen && mode && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
                <span>
                  {mode === "ABSENTEES" ? "Everyone starts Present. Toggle any period cell or row to mark Absent." : "Everyone starts Absent. Toggle any period cell or row to mark Present."}
                </span>
                <span className="inline-flex items-center gap-3 font-medium">
                  <span className="inline-flex items-center gap-1.5 text-blue-700 dark:text-blue-400">
                    <span className="h-2.5 w-2.5 rounded-full bg-blue-600" /> Blue = Present
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-red-700 dark:text-red-400">
                    <span className="h-2.5 w-2.5 rounded-full bg-red-600" /> Red = Absent
                  </span>
                </span>
              </div>
            )}

            {(() => {
              const isSinglePeriod = expandedGroup.periodNumbers.length === 1;
              return (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="bg-muted/50 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th className="w-[1%] whitespace-nowrap px-3 py-2.5 text-center sm:px-4 sm:py-3">S.No</th>
                        <th className="pl-2 pr-3 py-2.5 whitespace-nowrap sm:px-4 sm:py-3">Reg No.</th>
                        {expandedGroup.periodNumbers.map((pNum: number) => {
                          const periodObj = expandedGroup.periods.find((p: TodayPeriod) => p.periodNumber === pNum);
                          return (
                            <th key={pNum} className={`${isSinglePeriod ? "px-3 sm:w-1/2 sm:px-6" : "px-2.5 sm:px-3"} py-2.5 text-center border-l whitespace-nowrap sm:py-3`}>
                              <div>Period {pNum}</div>
                              {periodObj && <div className="text-[10px] lowercase font-normal text-muted-foreground">{formatTime12h(periodObj.startTime)} - {formatTime12h(periodObj.endTime)}</div>}
                            </th>
                          );
                        })}
                        {showRowBulk && <th className="w-24 px-2.5 py-2.5 text-center border-l whitespace-nowrap sm:w-auto sm:px-3 sm:py-3">All periods</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {studentRoster.map((st, idx) => (
                        <tr key={st.studentId} className="transition-colors hover:bg-primary/10">
                          <td className="w-[1%] whitespace-nowrap px-3 py-2.5 text-center text-xs text-muted-foreground tabular-nums sm:px-4 sm:text-sm">{idx + 1}</td>
                          {/* Regd. No only; a student who has none yet is shown by name so the row can be told apart. */}
                          <td className={`pl-2 pr-3 py-2.5 font-mono text-[19px] sm:text-xl font-semibold tracking-tight sm:px-4 ${st.rollNumber ? "whitespace-nowrap" : "min-w-[120px]"}`}>
                            <span>{st.rollNumber || st.name}</span>
                            {st.detained && <span className="mt-0.5 block w-fit rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-800 sm:mt-0 sm:ml-2 sm:inline" title="Detained - stays in this section until Class-Work End">Detained</span>}
                          </td>
                          {expandedGroup.periodNumbers.map((pNum: number) => {
                            const status = draft[st.studentId]?.[pNum] ?? null;
                            const meaning = checkedMeaningFor(mode);
                            const isChecked = status === meaning;
                            const isOnDuty = status === "ON_DUTY";
                            const lockTag = lockedCells.get(`${st.studentId}:${pNum}`);
                            const isGatePass = !!lockTag;
                            // The student leaves DURING this period on an approved gate pass (the pass itself starts later): a note, nothing locked.
                            const leaveAt = gateLeaves[st.studentId];
                            const periodTimes = expandedGroup.periods.find((p: TodayPeriod) => p.periodNumber === pNum);
                            const leavesDuring = !lockTag && !!leaveAt && !!periodTimes && toMinutes(periodTimes.startTime) < toMinutes(leaveAt) && toMinutes(leaveAt) < toMinutes(periodTimes.endTime);

                            return (
                              <td key={pNum} className={`${isSinglePeriod ? "px-3 sm:w-1/2 sm:px-6" : "px-2.5 sm:px-3"} py-2.5 text-center border-l whitespace-nowrap`}>
                                {isOnDuty ? (
                                  <OnDutyTag studentId={st.studentId} studentName={st.name} date={dateStr} periodNumber={pNum} />
                                ) : isReadOnly || submittedPeriods.has(pNum) ? (
                                  <span className={`text-xs font-semibold ${status === "ABSENT" ? "text-red-700 dark:text-red-400" : "text-blue-700 dark:text-blue-400"}`}>
                                    {status === "ABSENT" ? "Absent" : status === "PRESENT" ? "Present" : "-"}
                                  </span>
                                ) : (
                                  // A gate pass: the switch is left unmarked and disabled, with a "Gate Pass" label beside it.
                                  // (The server records the period as Absent and refuses any change to it.)
                                  <span className="inline-flex flex-col items-center gap-1">
                                    <Switch
                                      checked={isGatePass ? (lockTag?.aria.includes(", present") === true) === (meaning === "PRESENT") : isChecked}
                                      disabled={isReadOnly || !isExpandedOpen || !mode || isGatePass}
                                      onCheckedChange={(c) => handleCellToggle(st.studentId, pNum, c)}
                                      className={!isGatePass && mode ? markSwitchClass(status) : undefined}
                                      aria-label={isGatePass ? `${st.name} period ${pNum}: ${lockTag?.aria}` : `Mark ${st.name} period ${pNum} ${meaning === "PRESENT" ? "present" : "absent"}`}
                                    />
                                    {leavesDuring && <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium leading-tight text-slate-700" title="The student requested a gate pass and leaves during this period. Mark it as usual.">Gate Pass (leaves {formatTime12h(leaveAt)})</span>}
                                    {lockTag && <span className="rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium leading-tight text-slate-700" title={lockTag.title}>{lockTag.text}</span>}
                                  </span>
                                )}
                              </td>
                            );
                          })}
                          {showRowBulk && (
                            <td className="w-24 px-2.5 py-2.5 text-center border-l whitespace-nowrap sm:w-auto sm:px-3">
                              {(() => {
                                // One switch for every period of the card, following the status picked above
                                // (Check Absentees / Check Presentees); On Duty periods are kept as they are.
                                const open = expandedGroup.periodNumbers.filter((n: number) => draft[st.studentId]?.[n] !== "ON_DUTY" && !submittedPeriods.has(n) && !lockedCells.has(`${st.studentId}:${n}`));
                                if (open.length === 0) return <span className="text-xs text-muted-foreground">Permission</span>;
                                const meaning = checkedMeaningFor(mode);
                                const opposite: StudentAttendanceMark = meaning === "PRESENT" ? "ABSENT" : "PRESENT";
                                const bulkStatus = open.every((n: number) => draft[st.studentId]?.[n] === "ABSENT")
                                  ? "ABSENT"
                                  : open.every((n: number) => draft[st.studentId]?.[n] === "PRESENT")
                                    ? "PRESENT"
                                    : null;
                                return (
                                  <Switch
                                    checked={open.every((n: number) => draft[st.studentId]?.[n] === meaning)}
                                    onCheckedChange={(c) => handleRowBulkSet(st.studentId, c ? meaning : opposite)}
                                    className={mode ? markSwitchClass(bulkStatus) : undefined}
                                    title={`Applies to Periods ${open.join(", ")}. Permission periods are kept.`}
                                    aria-label={`Mark ${st.name} ${meaning === "PRESENT" ? "present" : "absent"} for all periods`}
                                  />
                                );
                              })()}
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </Card>

          <Card className="w-full overflow-hidden">
            {!isReadOnly && isExpandedOpen && mode && (
              <div className="border-b bg-muted/20 p-4 space-y-2">
                {expandedGroup.periodNumbers.map((pNum: number) => {
                  const presentCountP = studentRoster.filter((st) => draft[st.studentId]?.[pNum] === "PRESENT").length;
                  const absentRows = studentRoster.filter((st) => draft[st.studentId]?.[pNum] === "ABSENT");
                  return (
                    <div key={pNum} className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {expandedGroup.periodNumbers.length > 1 && <span className="font-semibold text-muted-foreground">P{pNum}:</span>}
                        <span className="rounded-full bg-blue-50 px-2.5 py-0.5 font-semibold text-blue-700 dark:bg-blue-950/50 dark:text-blue-400">
                          Present: {presentCountP}
                        </span>
                        <span className="rounded-full bg-red-50 px-2.5 py-0.5 font-semibold text-red-700 dark:bg-red-950/50 dark:text-red-400">
                          Absent: {absentRows.length}
                        </span>
                      </div>
                      {absentRows.length > 0 && (
                        <p className="break-words font-mono text-xs text-red-700 dark:text-red-400">
                          Absentees: {absentRows.map((st) => st.rollNumber || st.name).join(", ")}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
            {needsUnit && (
              <div className="p-4 border-b">
                <Label className="text-sm font-medium">Unit Covered *</Label>
                <p className="mt-1 text-xs text-muted-foreground">Tick the unit(s) this class belongs to.</p>
                <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
                  {syllabusUnits.map((u) => (
                    <label key={u.no} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={unitsPicked.includes(u.no)}
                        disabled={isReadOnly || !isExpandedOpen}
                        onCheckedChange={(c) => setUnitsPicked((p) => (c ? [...p.filter((x) => x !== u.no), u.no].sort((a, b) => a - b) : p.filter((x) => x !== u.no)))}
                      />
                      <span>Unit {u.no}{u.title ? ` - ${u.title}` : ""}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
            <div className="p-4 border-b">
              <Label htmlFor="classNotes" className="text-sm font-medium">Record of the Class Work{attendanceOnly || isCrtGroup ? "" : " *"}</Label>
              {attendanceOnly && <p className="text-xs text-muted-foreground mt-1">You are covering a colleague&apos;s class while they are on leave - attendance only, class work is optional.</p>}
              <Textarea
                id="classNotes"
                placeholder={attendanceOnly || isCrtGroup ? "Optional" : "What was taught/done in this lab/class session? (required)"}
                value={classNotes}
                onChange={(e) => setClassNotes(e.target.value)}
                disabled={isReadOnly || !isExpandedOpen}
                rows={3}
                className="mt-2"
                required={!attendanceOnly}
              />
            </div>

            {!isReadOnly && isExpandedOpen && (
              <CardContent className="py-4 flex flex-col sm:flex-row items-center justify-end gap-4">
                <Button onClick={() => void handleSubmit()} disabled={!canSubmit || isSubmitting} className="shrink-0">
                  <Lock className="h-4 w-4" /> Submit Attendance ({expandedGroup.periodNumbers.length - submittedPeriods.size} Period{expandedGroup.periodNumbers.length - submittedPeriods.size > 1 ? "s" : ""})
                </Button>
              </CardContent>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
