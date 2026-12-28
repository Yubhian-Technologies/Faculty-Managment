export const dynamic = "force-dynamic";

import { usableDocIds } from "@/lib/firestore/reservedIds";
import { effectiveLabBatch, loadLabBatchModes, type LabBatchModes } from "@/lib/students/labBatchMode";
import { NextResponse } from "next/server";
import { passwordChangeRequired, passwordChangeRequiredResponse } from "@/lib/students/passwordGate";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { findOwnStudent, isLiveAcademicYear, slotVisibleToStudent } from "@/lib/students/ownContext";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { labModesOf } from "@/lib/students/sectionCore";
import { storeSectionToday } from "@/lib/students/sectionToday";
import { peekTodaySources, type TodaySources } from "@/lib/students/sectionSources";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { getActiveSubstitutionsForDates, prewarmSubstitutions } from "@/lib/leave/periodCoverage";
import { matchesCurrentSemester, resolveCurrentSemester } from "@/lib/college/semester";
import { activeSlotsOn } from "@/lib/timetable/slotScope";
import { istDateKey, istDayOfWeek, istTimeHHMM } from "@/lib/attendance/istTime";
import { formatStudentClass } from "@/lib/academic/format";
import { buildTimetableColumns } from "@/lib/timetable/gridModel";
import { studentSlotFilter } from "@/lib/openElectives/slotQueries";
import { isProgramme, programmeAttendanceId } from "@/lib/programmes/rules";
import { programmeDayMarks, sectionDayMarks } from "@/lib/studentAttendance/todayMarks";
import { buildTodayAttendance } from "@/lib/studentAttendance/todayStatus";
import type { Course, CourseYearTiming, DayOfWeek, Section, TimetableSlot } from "@/types";
import { afterPeriodsOf } from "@/lib/timetable/afterCollege";

const UNLINKED_MESSAGE =
  "Your login is not linked to a student record yet. Contact your College Office.";

const DAY_BY_INDEX: Record<number, DayOfWeek> = { 1: "MON", 2: "TUE", 3: "WED", 4: "THU", 5: "FRI", 6: "SAT" };

// The dashboard's one call: who the student is and what is on today. Replaces
// the old /me + /me/timetable pair, which sent back the whole student record,
// every department, every subject of the course and the whole week's slots just
// to paint a list of today's periods. Reads here: the student, their section,
// course + timing, today's slots for that one section, today's substitutions,
// and the handful of subjects those slots name.
//
// `?view=attendance` (Student > Attendance > Today Attendance) answers with the student's mark in each period (`attendance`)
// instead of `periods`. Same section data and caches; it adds only the section's marks of the day (shared by the section, see
// lib/studentAttendance/todayMarks.ts), and leaves out the substitutions: a marked period already names who took it.
export async function GET(request?: Request) {
  try {
    const attendanceView = !!request && new URL(request.url).searchParams.get("view") === "attendance";
    const session = await requireCollegeMember("STUDENT");
    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    const found = await findOwnStudent(db, session.collegeId, session.uid);
    if (!found.ok) {
      return NextResponse.json({ student: null, message: UNLINKED_MESSAGE });
    }
    if (passwordChangeRequired(found.student)) return passwordChangeRequiredResponse();
    const student = found.student;
    const sectionDoc = await findCurrentSectionDoc(db, session.collegeId, student);
    const section = sectionDoc ? ({ ...(sectionDoc.data() as Section), id: sectionDoc.id }) : null;

    const now = new Date();
    const today = istDateKey(now);
    const nowHM = istTimeHHMM(now);
    const day = DAY_BY_INDEX[istDayOfWeek(now)] ?? null; // Sunday has no timetable
    const base = {
      student: { name: student.name, rollNumber: student.rollNumber, ...(student.status === "DETAINED" ? { detained: { until: student.detainedUntil ?? null, inSection: !!student.section } } : {}) },
      date: today,
      now: nowHM,
      day,
      hasSection: Boolean(section),
    };
    if (!section) return NextResponse.json({ ...base, className: "", periods: [], hasTiming: false });

    // The section's own data - course, timing, academic year, the day's slots, lab-batch settings, short codes - is the same for every
    // student of the section, so it is taken from the fleet-wide cache when somebody stored it (lookups: no Firestore read, no loading):
    //   1. `sectionToday` - what this route itself read for this weekday (lib/students/sectionToday.ts);
    //   2. `sectionCore`  - the whole section, stored by the weekly timetable page (lib/students/sectionCore.ts);
    //   3. otherwise the narrow reads this route has always made - and what they return is stored as `sectionToday`.
    // Both lookups run together (lib/students/sectionSources.ts). Cached data is checked element by element before use; should
    // anything built from it still fail, the answer is built again from Firestore, never an error.
    // The substitution pool's lookup starts now, beside the two above, so a slow cache costs one wait, not two in a row.
    if (day && !attendanceView) prewarmSubstitutions(db, session.collegeId, [today]);
    const sources = await peekTodaySources(session.collegeId, section, day);
    const none: TodaySources = { today: null, core: null };
    const build = async (src: TodaySources) => {
      const { today: cachedToday, core: cachedCore } = src;
      let course: (Course & { id: string }) | null;
      let timing: CourseYearTiming | null;
      let academicYear = "";
      let daySlots: (TimetableSlot & { id: string })[] = [];
      if (cachedToday) {
        ({ course, timing, academicYear } = cachedToday);
        daySlots = cachedToday.slots;
      } else if (cachedCore) {
        ({ course, timing, academicYear } = cachedCore);
        daySlots = day ? cachedCore.slots.filter((s) => s.day === day) : [];
      } else if (!day) {
        // Sunday: only whether the class has a timing is told.
        course = null;
        timing = (await loadEffectiveTiming(db, session.collegeId, section.courseId, section.year)) ?? null;
      } else {
        const [courseSnap, effectiveTiming, year] = await Promise.all([
          collegeRef.collection("courses").doc(section.courseId).get(),
          loadEffectiveTiming(db, session.collegeId, section.courseId, section.year),
          resolveCollegeAcademicYear(db, session.collegeId),
        ]);
        course = courseSnap.exists ? ({ ...(courseSnap.data() as Course), id: courseSnap.id }) : null;
        timing = effectiveTiming ?? null;
        academicYear = year;
      }
      if (!timing || !day) {
        return { ...base, className: "", periods: [], hasTiming: Boolean(timing) };
      }
      const currentSemester = resolveCurrentSemester(timing);
      if (!cachedToday && !cachedCore) {
        const slotsSnap = await collegeRef.collection("timetableSlots").where("sectionId", "==", section.id).where("day", "==", day).get();
        daySlots = slotsSnap.docs.map((d) => ({ id: d.id, ...d.data() }) as TimetableSlot & { id: string });
      }

      // A period scoped to one mid exam shows only within that mid's teaching stretch (lib/timetable/slotScope.ts).
      const liveSlots = await activeSlotsOn(
        db, session.collegeId,
        daySlots.filter((s) => isLiveAcademicYear(s, academicYear) && matchesCurrentSemester(s.semester, currentSemester)),
        today,
      );
      // A lab the section's faculty incharge set to "no batch" is for the whole section, so every
      // student sees it; otherwise a split lab period is shown only to its own batch.
      const livePairs = liveSlots.map((s) => ({ sectionId: section.id, subjectId: s.subjectId }));
      let labModes: LabBatchModes;
      let labChecked: string[] = [];
      if (cachedCore) {
        labModes = labModesOf(cachedCore);
      } else if (cachedToday) {
        // Settings the entry's first request never looked up (a period that was not live then) are read now, and only those.
        labModes = new Map(cachedToday.labModes);
        const known = new Set(cachedToday.labChecked);
        const unknown = livePairs.filter((p) => p.subjectId && !known.has(p.subjectId));
        if (unknown.length > 0) for (const [k, v] of await loadLabBatchModes(db, session.collegeId, unknown)) labModes.set(k, v);
      } else {
        labModes = await loadLabBatchModes(db, session.collegeId, livePairs);
        labChecked = livePairs.map((p) => p.subjectId).filter((id): id is string => !!id);
      }
      const labSlots = liveSlots.filter((s) =>
        slotVisibleToStudent({ labBatch: effectiveLabBatch(s.labBatch, labModes, section.id, s.subjectId, s.facultyId, s.batchPinned, s) }, student.labBatch));
      // An Honors / Minor period sits in the timetable of every section that has an opted student, so only the students who
      // opted see it. The enrolments are read only when today holds such a period - an ordinary day costs nothing extra.
      // (Other elective periods are shown as before; the attendance view keeps only the student's own elective batch, or
      // another batch's period would read as theirs and "Not Marked".)
      const programmeSlot = (s: TimetableSlot) =>
        isProgramme(s as { programme?: unknown }) || (attendanceView && !!(s as { electiveGroupId?: string }).electiveGroupId);
      const seesProgramme = labSlots.some(programmeSlot)
        ? await studentSlotFilter(db, session.collegeId, student.id, currentSemester, academicYear || undefined)
        : null;
      const slots = seesProgramme ? labSlots.filter((s) => !programmeSlot(s) || seesProgramme(s)) : labSlots;

      // A substitution belongs to one calendar date - only today's applies to today's list.
      const subs = slots.length > 0 && !attendanceView ? await getActiveSubstitutionsForDates(db, session.collegeId, [today], { sectionIds: Array.from(new Set(slots.map((s) => s.sectionId).filter(Boolean))) }) : [];
      const subBySlot = new Map(subs.filter((s) => s.date === today).map((s) => [s.timetableSlotId, s]));

      // Short codes: from the cached copy where it has them; any subject it does not hold (another course's, or one this student sees
      // and the first one did not) is read by id, as it always was.
      const shortCodeById = new Map<string, string>();
      if (cachedToday) for (const [id, code] of Object.entries(cachedToday.shortCodes)) shortCodeById.set(id, code);
      if (cachedCore) for (const sub of cachedCore.subjects) shortCodeById.set(sub.id, (sub as { shortCode?: string }).shortCode || (sub as { code?: string }).code || "");
      const missingIds = usableDocIds(new Set(slots.map((s) => s.subjectId).filter((id) => !shortCodeById.has(id))));
      const readShortCodes = new Map<string, string>();
      if (missingIds.length > 0) {
        const snaps = await db.getAll(...missingIds.map((id) => collegeRef.collection("subjects").doc(id)));
        for (const sn of snaps) {
          const d = sn.data() as { shortCode?: string; code?: string } | undefined;
          const code = d?.shortCode || d?.code || "";
          shortCodeById.set(sn.id, code);
          readShortCodes.set(sn.id, code);
        }
      }

      // The first request of a section stores what it just read, in the background - nothing is read for this and nothing waits for it.
      if (!cachedToday && !cachedCore) {
        storeSectionToday({ collegeId: session.collegeId, section, day, course, timing, academicYear, slots: daySlots, labModes, labChecked, shortCodes: readShortCodes });
      }

      const timeByPeriod = new Map(
        buildTimetableColumns(timing, { show: afterPeriodsOf(timing).map((a) => a.period) }).flatMap((c) => (c.kind === "period" ? [[c.periodNumber, c] as const] : []))
      );

      const rows = slots
        .sort((a, b) => a.periodNumber - b.periodNumber)
        .map((s) => {
          const sub = subBySlot.get(s.id);
          const col = timeByPeriod.get(s.periodNumber);
          return {
            id: s.id,
            periodNumber: s.periodNumber,
            startTime: col?.startTime ?? "",
            endTime: col?.endTime ?? "",
            code: shortCodeById.get(s.subjectId) || s.subjectName,
            subjectName: s.subjectName,
            faculty: sub?.substituteFacultyName || s.facultyName || "",
            isSubstitute: Boolean(sub),
            room: s.classroom ?? "",
            labBatch: effectiveLabBatch(s.labBatch, labModes, section.id, s.subjectId, s.facultyId, s.batchPinned, s) ?? "",
            subjectId: s.subjectId,
          };
        });
      // Faculty of one subject in the same period show as one entry: the subject once, every faculty listed.
      const merged = new Map<string, (typeof rows)[number]>();
      for (const r of rows) {
        const key = `${r.periodNumber}_${r.subjectId}`;
        const have = merged.get(key);
        if (!have) { merged.set(key, { ...r }); continue; }
        const join = (a: string, b: string) => Array.from(new Set([...a.split(", "), ...b.split(", ")].filter(Boolean))).join(", ");
        have.faculty = join(have.faculty, r.faculty);
        have.labBatch = join(have.labBatch, r.labBatch);
        have.room = have.room || r.room;
        have.isSubstitute = have.isSubstitute || r.isSubstitute;
      }
      // "III B.Tech. I-Sem, CSE-A" (the semester running now; left out when none is).
      const className = formatStudentClass({
        year: section.year,
        courseName: course?.name,
        courseCode: course?.code,
        semester: currentSemester,
        sectionName: section.name,
      });

      if (attendanceView) {
        const planned = Array.from(merged.values());
        // Nothing can be marked before the day's first period starts, so nothing is read until then.
        const started = planned.some((p) => !p.startTime || p.startTime <= nowHM);
        const programmeIds = slots.flatMap((s) => {
          const e = s as TimetableSlot & { electiveGroupId?: string; electiveBatch?: string };
          const begins = timeByPeriod.get(s.periodNumber)?.startTime;
          if (!isProgramme(s as { programme?: unknown }) || !e.electiveGroupId || s.semester == null || (begins && begins > nowHM)) return [];
          return [programmeAttendanceId(e.electiveGroupId, s.academicYear || academicYear, s.semester, today, s.periodNumber, e.electiveBatch)];
        });
        const [regular, programme] = await Promise.all([
          started ? sectionDayMarks(db, session.collegeId, section.id, today) : [],
          programmeDayMarks(db, session.collegeId, programmeIds),
        ]);
        const attendance = buildTodayAttendance({
          studentId: student.id, periods: planned, sessions: [...regular, ...programme], now: nowHM,
          timeOf: (n) => timeByPeriod.get(n), codeOf: (id) => shortCodeById.get(id),
        });
        return { ...base, hasTiming: true, className, attendance };
      }

      const periods = Array.from(merged.values()).map(({ subjectId: _subjectId, ...rest }) => { void _subjectId; return rest; });

      return {
        ...base,
        hasTiming: true,
        className,
        periods,
      };
    };

    let answer;
    try {
      answer = await build(sources);
    } catch (err) {
      if (!sources.today && !sources.core) throw err;
      console.error("[college/student/me/today GET] cached section data unusable, reading Firestore", err);
      answer = await build(none);
    }
    return NextResponse.json(answer);
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student/me/today GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
