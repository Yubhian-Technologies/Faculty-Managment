import { isProgramme } from "@/lib/programmes/rules";
import type { Firestore } from "firebase-admin/firestore";
import { blockEffectiveEndTimes } from "@/lib/attendance/periodAttendanceStatus";
import { sharedCached, sharedSet } from "@/lib/cache/sharedCache";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { matchesCurrentAcademicYear } from "@/lib/college/academicSession";
import { loadEffectiveTiming, matchesCurrentSemester, resolveCurrentSemester, SEMESTERS_ENDED } from "@/lib/college/semester";
import { classRunsOn } from "@/lib/college/semesterPhase";
import { cacheKey, scopedSections, type DashScope, type ScopedSection } from "@/lib/dashboard/hodDashboardServer";
import { yearRoman } from "@/lib/dashboard/hodDashboard";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { whereIn } from "@/lib/firestore/inQuery";
import { nowInIndia } from "@/lib/leave/dayCounter";
import { loadClassCalendar, noClassReason, timetableDayFor, type ClassDayInputs } from "@/lib/studentAttendance/classDay";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import { loadFacultySlots } from "@/lib/timetable/facultySlots";
import { activeSlotsOn } from "@/lib/timetable/slotScope";
import type { CourseYearTiming, DayOfWeek, Section, TimetableSlot } from "@/types";

export type NotMarkedCellStatus = "POSTED" | "NOT_MARKED" | "RUNNING" | "UPCOMING";

export interface NotMarkedPeriodDetail {
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  facultyName: string;
  labBatch?: string | null;
  status: NotMarkedCellStatus;
  /** Posted under another assignment of this section and period (a co-faculty, an adjusted class). */
  postedBy?: { facultyName: string; subjectName: string };
}

export interface NotMarkedDayCell {
  notMarked: number;
  posted: number;
  total: number;
  holiday?: string | null;
  periods: NotMarkedPeriodDetail[];
}

export interface NotMarkedSectionRow {
  sectionId: string;
  label: string;
  department: string;
  year: number;
  totalScheduled: number;
  totalPosted: number;
  totalNotMarked: number;
  byDate: Record<string, NotMarkedDayCell>;
}

export interface NotMarkedReportPayload {
  today: string;
  from: string;
  to: string;
  dates: string[];
  sections: { id: string; label: string; department: string; year: number }[];
  rows: NotMarkedSectionRow[];
  computedAt: string;
}

export interface SubjectNotMarkedRow {
  rowKey: string;
  subjectId?: string;
  subjectName: string;
  sectionId: string;
  sectionLabel: string;
  department: string;
  year: number;
  labBatch?: string | null;
  facultyNames: string[];
  totalScheduled: number;
  totalPosted: number;
  totalNotMarked: number;
  byDate: Record<string, NotMarkedDayCell>;
}

export interface SubjectNotMarkedReportPayload {
  mode: "faculty" | "incharge";
  today: string;
  from: string;
  to: string;
  dates: string[];
  sections: { id: string; label: string; department: string; year: number }[];
  rows: SubjectNotMarkedRow[];
  computedAt: string;
}

export interface NotMarkedParams {
  from?: string;
  to?: string;
  department?: string;
  year?: number;
  sectionId?: string;
}

export type NotMarkedSlotInput = Pick<
  TimetableSlot,
  "assignmentId" | "sectionId" | "courseId" | "year" | "day" | "periodNumber" | "subjectName" | "facultyName" | "semester" | "academicYear" | "labBatch" | "midScope"
> & { subjectId?: string; activeFrom?: string; activeTo?: string };

export type SubmittedSessionInput = {
  sectionId: string;
  date: string;
  periodNumber: number;
  assignmentId?: string;
  facultyName?: string;
  subjectName?: string;
};

export interface BuildMatrixInput {
  today: string;
  nowHHMM: string;
  from: string;
  to: string;
  sections: ScopedSection[];
  slots: NotMarkedSlotInput[];
  submitted: SubmittedSessionInput[];
  calendar: Omit<ClassDayInputs, "dateISO">;
  academicYear: string;
  timingOf: (courseId: string, year: number) => CourseYearTiming | null;
  activeSlotsForDate?: (slots: NotMarkedSlotInput[], dateISO: string) => Promise<NotMarkedSlotInput[]>;
}

function addDaysISO(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** Enumerates calendar dates [from..to] clipped to <= today, newest first. */
export function buildDateList(from: string, to: string, today: string): string[] {
  const end = to < today ? to : today;
  if (from > end) return [];
  const out: string[] = [];
  for (let cur = end; cur >= from && out.length < 35; cur = addDaysISO(cur, -1)) {
    out.push(cur);
  }
  return out;
}

function periodWindowFor(timing: CourseYearTiming | null, day: DayOfWeek, periodNumber: number): { startTime: string; endTime: string } {
  void day;
  if (!timing) return { startTime: "", endTime: "" };
  const source = timing.periods && timing.periods.length > 0 ? timing.periods : defaultPeriodTimings(timing);
  const pt = source.find((p) => p.period === periodNumber);
  return {
    startTime: pt?.startTime ?? "",
    endTime: pt?.endTime ?? "",
  };
}

interface EvaluatedPeriodItem {
  subjectKey: string;
  subjectId?: string;
  subjectName: string;
  facultyName: string;
  labBatch?: string | null;
  detail: NotMarkedPeriodDetail;
}

interface SectionDayEval {
  holiday: string | null;
  items: EvaluatedPeriodItem[];
}

function subjectRowKeyOf(sectionId: string, sl: Pick<NotMarkedSlotInput, "subjectId" | "subjectName" | "labBatch">): string {
  return `${sectionId}|${sl.subjectId || sl.subjectName || "Class"}|${sl.labBatch ?? ""}`;
}

/** Shared day-by-day slot evaluation reused by both section-wise and subject-wise reports. */
async function evaluateMatrixDays(input: BuildMatrixInput): Promise<{
  activeDates: string[];
  currentSlots: NotMarkedSlotInput[];
  bySectionDate: Map<string, SectionDayEval>;
}> {
  const { today, nowHHMM, from, to, sections, slots, submitted, calendar, academicYear, timingOf, activeSlotsForDate } = input;
  const candidateDates = buildDateList(from, to, today);

  const submittedByAssign = new Set<string>();
  const submittedBySectionPeriod = new Map<string, SubmittedSessionInput>();
  for (const s of submitted) {
    if (s.assignmentId) submittedByAssign.add(`${s.assignmentId}|${s.date}|${s.periodNumber}`);
    submittedBySectionPeriod.set(`${s.sectionId}|${s.date}|${s.periodNumber}`, s);
  }

  const sectionIds = new Set(sections.map((s) => s.id));
  const semesterByClass = new Map<string, number | null>();
  for (const sec of sections) {
    const t = timingOf(sec.courseId, sec.year);
    const cur = resolveCurrentSemester(t, new Date());
    semesterByClass.set(`${sec.courseId}_${sec.year}`, cur);
  }

  const currentSlots = slots.filter((slot) => {
    if (!slot.sectionId || !sectionIds.has(slot.sectionId)) return false;
    if (!matchesCurrentAcademicYear(slot.academicYear, academicYear)) return false;
    const cur = semesterByClass.get(`${slot.courseId}_${slot.year}`) ?? null;
    if (cur === SEMESTERS_ENDED) return false;
    return matchesCurrentSemester(slot.semester, cur);
  });

  // Keep only teaching/submitted dates (skip whole-college off Sundays when nothing happened).
  const activeDates = candidateDates.filter((d) => {
    const day = timetableDayFor(d, calendar.compensatory);
    if (!day) {
      return submitted.some((s) => s.date === d);
    }
    return true;
  });

  const bySectionDate = new Map<string, SectionDayEval>();

  for (const dateISO of activeDates) {
    const weekday = timetableDayFor(dateISO, calendar.compensatory);
    const daySlotsAll = weekday ? currentSlots.filter((s) => s.day === weekday) : [];
    const activeTodaySlots = activeSlotsForDate && daySlotsAll.length > 0
      ? await activeSlotsForDate(daySlotsAll, dateISO)
      : daySlotsAll;

    const activeBySection = new Map<string, NotMarkedSlotInput[]>();
    for (const sl of activeTodaySlots) {
      const arr = activeBySection.get(sl.sectionId) ?? [];
      arr.push(sl);
      activeBySection.set(sl.sectionId, arr);
    }

    for (const sec of sections) {
      const timing = timingOf(sec.courseId, sec.year);
      const offReason = noClassReason({
        dateISO,
        ...calendar,
        who: { departments: sec.department ? [sec.department] : [], year: sec.year, courseId: sec.courseId },
      });
      const semRuns = classRunsOn(timing, dateISO);
      const holiday = offReason ?? (!semRuns ? "Outside class-work dates" : null);

      if (holiday || !weekday) {
        bySectionDate.set(`${sec.id}|${dateISO}`, { holiday, items: [] });
        continue;
      }

      const secSlots = (activeBySection.get(sec.id) ?? []).slice()
        .sort((a, b) => a.periodNumber - b.periodNumber || (a.labBatch ?? "").localeCompare(b.labBatch ?? ""));

      if (secSlots.length === 0) {
        bySectionDate.set(`${sec.id}|${dateISO}`, { holiday: null, items: [] });
        continue;
      }

      const windows = secSlots.map((sl) => periodWindowFor(timing, weekday, sl.periodNumber));
      const effectiveEnds = blockEffectiveEndTimes(
        secSlots.map((sl, i) => ({
          assignmentId: sl.assignmentId,
          sectionId: sl.sectionId,
          labBatch: sl.labBatch ?? null,
          periodNumber: sl.periodNumber,
          endTime: windows[i].endTime || "23:59",
          startTime: windows[i].startTime || "00:00",
          periodEndTime: windows[i].endTime || "23:59",
        })),
      );

      const items: EvaluatedPeriodItem[] = [];
      // Collapse duplicate slots on the exact same (assignmentId, periodNumber, labBatch)
      const seenKey = new Set<string>();
      for (let i = 0; i < secSlots.length; i++) {
        const sl = secSlots[i];
        const uniq = `${sl.assignmentId}|${sl.periodNumber}|${sl.labBatch ?? ""}`;
        if (seenKey.has(uniq)) continue;
        seenKey.add(uniq);

        const { startTime, endTime } = windows[i];
        const effEnd = effectiveEnds[i] || endTime;
        const ownPosted = submittedByAssign.has(`${sl.assignmentId}|${dateISO}|${sl.periodNumber}`);
        const other = !ownPosted && !sl.labBatch ? submittedBySectionPeriod.get(`${sec.id}|${dateISO}|${sl.periodNumber}`) : undefined;
        const isPosted = ownPosted || !!other;

        let status: NotMarkedCellStatus;
        if (isPosted) {
          status = "POSTED";
        } else if (dateISO < today) {
          status = "NOT_MARKED";
        } else if (!effEnd || effEnd <= nowHHMM) {
          status = "NOT_MARKED";
        } else if (startTime && startTime <= nowHHMM) {
          status = "RUNNING";
        } else {
          status = "UPCOMING";
        }

        items.push({
          subjectKey: subjectRowKeyOf(sec.id, sl),
          subjectId: sl.subjectId,
          subjectName: sl.subjectName || "Class",
          facultyName: sl.facultyName || "",
          ...(sl.labBatch ? { labBatch: sl.labBatch } : {}),
          detail: {
            periodNumber: sl.periodNumber,
            startTime,
            endTime,
            subjectName: sl.subjectName || "Class",
            facultyName: sl.facultyName || "",
            ...(sl.labBatch ? { labBatch: sl.labBatch } : {}),
            status,
            ...(other?.facultyName ? { postedBy: { facultyName: other.facultyName, subjectName: other.subjectName ?? "" } } : {}),
          },
        });
      }

      bySectionDate.set(`${sec.id}|${dateISO}`, { holiday: null, items });
    }
  }

  return { activeDates, currentSlots, bySectionDate };
}

/** Pure matrix builder: Sections (rows) x Dates (columns) -> per-period attendance status. */
export async function buildNotMarkedMatrix(input: BuildMatrixInput): Promise<Omit<NotMarkedReportPayload, "sections" | "computedAt">> {
  const { activeDates, bySectionDate } = await evaluateMatrixDays(input);

  const rows: NotMarkedSectionRow[] = input.sections.map((sec) => {
    const byDate: Record<string, NotMarkedDayCell> = {};
    let totalScheduled = 0;
    let totalPosted = 0;
    let totalNotMarked = 0;

    for (const dateISO of activeDates) {
      const ev = bySectionDate.get(`${sec.id}|${dateISO}`);
      if (!ev || ev.holiday) {
        byDate[dateISO] = { notMarked: 0, posted: 0, total: 0, holiday: ev?.holiday ?? null, periods: [] };
        continue;
      }
      const periods = ev.items.map((x) => x.detail);
      const notMarked = periods.filter((p) => p.status === "NOT_MARKED").length;
      const posted = periods.filter((p) => p.status === "POSTED").length;
      const total = periods.length;
      byDate[dateISO] = { notMarked, posted, total, periods };
      totalScheduled += total;
      totalPosted += posted;
      totalNotMarked += notMarked;
    }

    return {
      sectionId: sec.id,
      label: sec.label,
      department: sec.department,
      year: sec.year,
      totalScheduled,
      totalPosted,
      totalNotMarked,
      byDate,
    };
  });

  return {
    today: input.today,
    from: input.from,
    to: input.to,
    dates: activeDates,
    rows,
  };
}

/** Pure matrix builder: Subjects (rows) x Dates (columns) -> per-period attendance status for faculty & class teachers. */
export async function buildSubjectNotMarkedMatrix(
  input: BuildMatrixInput,
  mode: "faculty" | "incharge",
): Promise<Omit<SubjectNotMarkedReportPayload, "sections" | "computedAt">> {
  const { activeDates, currentSlots, bySectionDate } = await evaluateMatrixDays(input);
  const sectionMap = new Map(input.sections.map((s) => [s.id, s]));

  interface SubjectAcc {
    rowKey: string;
    subjectId?: string;
    subjectName: string;
    sectionId: string;
    sectionLabel: string;
    department: string;
    year: number;
    labBatch?: string | null;
    facultySet: Set<string>;
  }

  const metaByKey = new Map<string, SubjectAcc>();
  for (const sl of currentSlots) {
    const sec = sectionMap.get(sl.sectionId);
    if (!sec) continue;
    const key = subjectRowKeyOf(sec.id, sl);
    let acc = metaByKey.get(key);
    if (!acc) {
      acc = {
        rowKey: key,
        ...(sl.subjectId ? { subjectId: sl.subjectId } : {}),
        subjectName: sl.subjectName || "Class",
        sectionId: sec.id,
        sectionLabel: sec.label,
        department: sec.department,
        year: sec.year,
        ...(sl.labBatch ? { labBatch: sl.labBatch } : {}),
        facultySet: new Set<string>(),
      };
      metaByKey.set(key, acc);
    }
    if (sl.facultyName) acc.facultySet.add(sl.facultyName);
  }

  const sortedMeta = [...metaByKey.values()].sort(
    (a, b) =>
      a.sectionLabel.localeCompare(b.sectionLabel) ||
      a.subjectName.localeCompare(b.subjectName) ||
      (a.labBatch ?? "").localeCompare(b.labBatch ?? ""),
  );

  const rows: SubjectNotMarkedRow[] = sortedMeta.map((m) => {
    const byDate: Record<string, NotMarkedDayCell> = {};
    let totalScheduled = 0;
    let totalPosted = 0;
    let totalNotMarked = 0;

    for (const dateISO of activeDates) {
      const ev = bySectionDate.get(`${m.sectionId}|${dateISO}`);
      if (!ev || ev.holiday) {
        byDate[dateISO] = { notMarked: 0, posted: 0, total: 0, holiday: ev?.holiday ?? null, periods: [] };
        continue;
      }
      const periods = ev.items.filter((x) => x.subjectKey === m.rowKey).map((x) => x.detail);
      const notMarked = periods.filter((p) => p.status === "NOT_MARKED").length;
      const posted = periods.filter((p) => p.status === "POSTED").length;
      const total = periods.length;
      byDate[dateISO] = { notMarked, posted, total, periods };
      totalScheduled += total;
      totalPosted += posted;
      totalNotMarked += notMarked;
    }

    return {
      rowKey: m.rowKey,
      ...(m.subjectId ? { subjectId: m.subjectId } : {}),
      subjectName: m.subjectName,
      sectionId: m.sectionId,
      sectionLabel: m.sectionLabel,
      department: m.department,
      year: m.year,
      ...(m.labBatch ? { labBatch: m.labBatch } : {}),
      facultyNames: [...m.facultySet].sort(),
      totalScheduled,
      totalPosted,
      totalNotMarked,
      byDate,
    };
  });

  return {
    mode,
    today: input.today,
    from: input.from,
    to: input.to,
    dates: activeDates,
    rows,
  };
}

const memCache = new Map<string, { at: number; value: NotMarkedReportPayload }>();
const subjectMemCache = new Map<string, { at: number; value: SubjectNotMarkedReportPayload }>();
const TTL_MS = 60_000;

async function withReportCache<T>(
  cache: Map<string, { at: number; value: T }>,
  key: string,
  fresh: boolean,
  compute: () => Promise<T>,
): Promise<T> {
  if (!fresh && !process.env.FIRESTORE_EMULATOR_HOST) {
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < TTL_MS) return hit.value;
  }
  const value = fresh
    ? await compute().then((v) => { void sharedSet(key, v, TTL_MS); return v; })
    : await sharedCached(key, TTL_MS, compute, [], { localMs: 0 });
  cache.set(key, { at: Date.now(), value });
  if (cache.size > 150) cache.delete(cache.keys().next().value!);
  return value;
}

async function fetchSubmittedSessions(
  db: Firestore,
  collegeId: string,
  sectionIds: string[],
  from: string,
  to: string,
): Promise<SubmittedSessionInput[]> {
  const coll = db.collection("colleges").doc(collegeId).collection("studentAttendance");
  const sectionSet = new Set(sectionIds);
  const docs = sectionIds.length <= 10
    ? (await Promise.all(
        sectionIds.map((sid) =>
          coll
            .where("sectionId", "==", sid)
            .where("status", "==", "SUBMITTED")
            .where("date", ">=", from)
            .where("date", "<=", to)
            .select("sectionId", "date", "periodNumber", "assignmentId", "status", "facultyName", "subjectName")
            .get(),
        ),
      )).flatMap((s) => s.docs)
    : (
        await coll
          .where("date", ">=", from)
          .where("date", "<=", to)
          .select("sectionId", "date", "periodNumber", "assignmentId", "status", "facultyName", "subjectName")
          .get()
      ).docs;

  return docs
    .map((d) => d.data() as Partial<SubmittedSessionInput> & { status?: string })
    .filter((s): s is SubmittedSessionInput & { status?: string } =>
      s.status === "SUBMITTED" && !!s.sectionId && sectionSet.has(s.sectionId) && !!s.date && s.periodNumber != null,
    );
}

async function loadTimingsForSections(
  db: Firestore,
  collegeId: string,
  sections: ScopedSection[],
): Promise<Map<string, CourseYearTiming | null>> {
  const distinct = new Map<string, { courseId: string; year: number }>();
  for (const s of sections) {
    distinct.set(`${s.courseId}_${s.year}`, { courseId: s.courseId, year: s.year });
  }
  const entries = await Promise.all(
    [...distinct].map(async ([k, { courseId, year }]) =>
      [k, await loadEffectiveTiming(db, collegeId, courseId, year).catch(() => null)] as const,
    ),
  );
  return new Map<string, CourseYearTiming | null>(entries);
}

function toScopedSection(id: string, s: Section): ScopedSection {
  return {
    id,
    name: s.name,
    label: `${yearRoman(Number(s.year))}-${s.name}`,
    department: s.department,
    year: Number(s.year),
    courseId: s.courseId,
  };
}

export async function loadNotMarkedReport(
  db: Firestore,
  collegeId: string,
  who: DashScope,
  params: NotMarkedParams,
  fresh = false,
): Promise<NotMarkedReportPayload> {
  const live = nowInIndia();
  const to = params.to && params.to <= live.dateISO ? params.to : live.dateISO;
  const from = params.from ?? addDaysISO(to, -13);

  const key = `notMarked|${await cacheKey(collegeId, who)}|${from}|${to}|${params.department ?? ""}|${params.year ?? ""}|${params.sectionId ?? ""}`;
  return withReportCache(memCache, key, fresh, async () => {
    const collegeRef = db.collection("colleges").doc(collegeId);
    const { sections: allScoped } = await scopedSections(db, collegeId, who);
    const filteredSections = allScoped.filter(
      (s) =>
        (!params.department || s.department === params.department) &&
        (!params.year || s.year === params.year) &&
        (!params.sectionId || s.id === params.sectionId),
    );
    const sectionIds = filteredSections.map((s) => s.id);

    if (sectionIds.length === 0) {
      return {
        today: live.dateISO,
        from,
        to,
        dates: [],
        sections: allScoped.map((s) => ({ id: s.id, label: s.label, department: s.department, year: s.year })),
        rows: [],
        computedAt: new Date().toISOString(),
      };
    }

    const [slotSnaps, submitted, calendar, academicYear, timings] = await Promise.all([
      whereIn(collegeRef.collection("timetableSlots"), "sectionId", sectionIds).get().then((res) => res.docs),
      fetchSubmittedSessions(db, collegeId, sectionIds, from, to),
      loadClassCalendar(db, collegeId, from, to),
      resolveCollegeAcademicYear(db, collegeId).catch(() => ""),
      loadTimingsForSections(db, collegeId, filteredSections),
    ]);

    const slots = slotSnaps.map((d) => d.data() as NotMarkedSlotInput & { programme?: string }).filter((s) => !isProgramme(s));
    const matrix = await buildNotMarkedMatrix({
      today: live.dateISO,
      nowHHMM: live.timeHHMM,
      from,
      to,
      sections: filteredSections,
      slots,
      submitted,
      calendar,
      academicYear,
      timingOf: (courseId, year) => timings.get(`${courseId}_${year}`) ?? null,
      activeSlotsForDate: (daySlots, dateISO) => activeSlotsOn(db, collegeId, daySlots, dateISO),
    });

    return {
      ...matrix,
      sections: allScoped.map((s) => ({ id: s.id, label: s.label, department: s.department, year: s.year })),
      computedAt: new Date().toISOString(),
    };
  });
}

export async function loadSubjectNotMarkedReport(
  db: Firestore,
  collegeId: string,
  viewer: { uid: string; mode: "faculty" | "incharge" },
  params: NotMarkedParams,
  fresh = false,
): Promise<SubjectNotMarkedReportPayload> {
  const live = nowInIndia();
  const to = params.to && params.to <= live.dateISO ? params.to : live.dateISO;
  const from = params.from ?? addDaysISO(to, -13);

  const key = `notMarkedSubj|${collegeId}|${viewer.uid}|${viewer.mode}|${from}|${to}|${params.sectionId ?? ""}`;
  return withReportCache(subjectMemCache, key, fresh, async () => {
    const collegeRef = db.collection("colleges").doc(collegeId);
    const memberId = await resolveFacultyMemberId(db, collegeId, viewer.uid);

    let allScoped: ScopedSection[] = [];
    let rawSlots: NotMarkedSlotInput[] = [];

    if (viewer.mode === "faculty") {
      rawSlots = (await loadFacultySlots(db, collegeId, memberId, { fresh })) as NotMarkedSlotInput[];
      const taughtSectionIds = [...new Set(rawSlots.map((s) => s.sectionId).filter(Boolean))];
      if (taughtSectionIds.length > 0) {
        const snaps = await db.getAll(...taughtSectionIds.map((id) => collegeRef.collection("sections").doc(id)));
        allScoped = snaps
          .filter((sn) => sn.exists)
          .map((sn) => toScopedSection(sn.id, sn.data() as Section))
          .sort((a, b) => a.department.localeCompare(b.department) || a.year - b.year || a.name.localeCompare(b.name));
      }
    } else {
      const ids = memberId && memberId !== viewer.uid ? [viewer.uid, memberId] : [viewer.uid];
      const inchargeSnap = await collegeRef.collection("sections").where("facultyInchargeUid", "in", ids).get();
      allScoped = inchargeSnap.docs
        .map((d) => toScopedSection(d.id, d.data() as Section))
        .sort((a, b) => a.department.localeCompare(b.department) || a.year - b.year || a.name.localeCompare(b.name));
    }

    const filteredSections = allScoped.filter(
      (s) =>
        (!params.department || s.department === params.department) &&
        (!params.year || s.year === params.year) &&
        (!params.sectionId || s.id === params.sectionId),
    );
    const sectionIds = filteredSections.map((s) => s.id);

    if (sectionIds.length === 0) {
      return {
        mode: viewer.mode,
        today: live.dateISO,
        from,
        to,
        dates: [],
        sections: allScoped.map((s) => ({ id: s.id, label: s.label, department: s.department, year: s.year })),
        rows: [],
        computedAt: new Date().toISOString(),
      };
    }

    const [sectionSlots, submitted, calendar, academicYear, timings] = await Promise.all([
      viewer.mode === "incharge"
        ? whereIn(collegeRef.collection("timetableSlots"), "sectionId", sectionIds).get().then((res) =>
            res.docs.map((d) => d.data() as NotMarkedSlotInput & { programme?: string }).filter((s) => !isProgramme(s)),
          )
        : Promise.resolve(rawSlots),
      fetchSubmittedSessions(db, collegeId, sectionIds, from, to),
      loadClassCalendar(db, collegeId, from, to),
      resolveCollegeAcademicYear(db, collegeId).catch(() => ""),
      loadTimingsForSections(db, collegeId, filteredSections),
    ]);

    const matrix = await buildSubjectNotMarkedMatrix(
      {
        today: live.dateISO,
        nowHHMM: live.timeHHMM,
        from,
        to,
        sections: filteredSections,
        slots: sectionSlots,
        submitted,
        calendar,
        academicYear,
        timingOf: (courseId, year) => timings.get(`${courseId}_${year}`) ?? null,
        activeSlotsForDate: (daySlots, dateISO) => activeSlotsOn(db, collegeId, daySlots, dateISO),
      },
      viewer.mode,
    );

    return {
      ...matrix,
      sections: allScoped.map((s) => ({ id: s.id, label: s.label, department: s.department, year: s.year })),
      computedAt: new Date().toISOString(),
    };
  });
}
