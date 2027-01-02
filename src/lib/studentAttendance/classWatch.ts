import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { facultyDayPeriods } from "@/lib/attendance/checkInRuleServer";
import { sharedCached } from "@/lib/cache/sharedCache";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { resolveSlotOwnerId } from "@/lib/faculty/resolveFacultyMemberId";
import { periodsHeldBySubstitute } from "@/lib/leave/heldBySubstitute";
import { loadStudentSemesterRanges } from "@/lib/mentoring/progress";
import { currentMentoringSemester } from "@/lib/mentoring/semesterRanges";
import { enrolledStudentIds, onlyEnrolled } from "@/lib/openElectives/rosterFilter";
import { isProgramme } from "@/lib/programmes/rules";
import { classLabeller } from "@/lib/students/classLabel";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { compareStudentsForList } from "@/lib/students/listOrder";
import { hiddenKeysFor } from "@/lib/students/visibilityServer";
import { fetchSectionStudentsCached, sectionRosterTag } from "@/lib/students/sectionRosterCache";
import { assignmentSemesterClassifier } from "@/lib/teaching/assignmentSemester";
import { loadFacultySlots, type FacultySlot } from "@/lib/timetable/facultySlots";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import type { Section, TeachingAssignment } from "@/types";
import { bfSubjectRows, loadSectionBroughtForward } from "./broughtForward";
import { getNoClassReason } from "./classDay";
import { indexSessions, tallyStudentBySubject, type CountableSession } from "./counting";
import { effectiveJoiningDate } from "./joiningDate";
import { calcPercent } from "./percentage";
import { DEFAULT_SHORTAGE_THRESHOLD, isShortage } from "./shortage";

// The subject faculty's watch (faculty dashboard): for every class they teach - one subject in one section (and lab
// batch) - the students below the shortage mark IN THAT SUBJECT this semester, today's classes first. Server only; the
// classes are those of the SIGNED-IN uid's own timetable, so nobody can ask for another class. Honors / Minor and CRT
// periods keep their own registers and are not listed. Each listed student carries their counsellor (mentor) and
// Mobile No (left out when the Principal hides it from the caller's role).

/** One section-subject's sessions are read once and shared for this long. */
const SESSIONS_CACHE_MS = 10 * 60_000;

export interface ShortStudent { id: string; name: string; rollNumber: string; percent: number; held: number; attended: number; counsellorName: string;
  /** "" = not recorded; absent = hidden from this role (Student Data Visibility). */
  mobileNo?: string }
export interface WatchedClass {
  key: string;
  sectionId: string;
  subjectId: string;
  subjectName: string;
  subjectShort: string;
  classLabel: string;
  labBatch: string | null;
  /** Today's period numbers for this class; empty = not taught today. */
  todayPeriods: number[];
  /** "HH:mm" of the first and last of today's periods ("" = not today). */
  startTime: string;
  endTime: string;
  students: number;
  /** false = the semester dates are not set, so no percentage is worked out. */
  hasSemester: boolean;
  low: ShortStudent[];
}
export interface ClassWatch { threshold: number; classes: WatchedClass[] }

export interface ClassSlot { slot: FacultySlot; labBatch: string | null; todayPeriods: number[]; startTime: string; endTime: string }

/** The classes of the person's timetable: today's (in time order), then the rest of this semester's. */
export async function myClasses(db: Firestore, collegeId: string, facultyId: string, date: string): Promise<ClassSlot[]> {
  const [closed, all] = await Promise.all([getNoClassReason(db, collegeId, date), loadFacultySlots(db, collegeId, facultyId)]);
  const day = closed ? [] : await facultyDayPeriods(db, collegeId, facultyId, date, { isToday: true });
  const held = day.length ? await periodsHeldBySubstitute(db, collegeId, facultyId, date, day.map((p) => p.slot)) : new Set<string>();
  const own = (s: FacultySlot) => !!s.sectionId && !!s.subjectId && !isProgramme(s as { programme?: unknown }) && !isOverlaySlot(s);
  const today = day.filter((p) => !p.unavailableReason && !held.has(p.slot.id) && own(p.slot as FacultySlot));
  const rest = all.filter(own);

  const modes = await loadLabBatchModes(db, collegeId, [...today.map((p) => p.slot), ...rest].map((s) => ({ sectionId: s.sectionId, subjectId: s.subjectId })));
  const batchOf = (s: FacultySlot) => effectiveLabBatch(s.labBatch, modes, s.sectionId, s.subjectId, s.facultyId, s.batchPinned, s) ?? null;
  const keyOf = (s: FacultySlot, batch: string | null) => `${s.sectionId}|${s.subjectId}|${batch ?? ""}`;

  const out = new Map<string, ClassSlot>();
  for (const p of today) {
    const slot = p.slot as FacultySlot;
    const labBatch = batchOf(slot);
    const key = keyOf(slot, labBatch);
    const seen = out.get(key);
    if (!seen) out.set(key, { slot, labBatch, todayPeriods: [slot.periodNumber], startTime: p.startTime, endTime: p.endTime });
    else {
      seen.todayPeriods.push(slot.periodNumber);
      seen.endTime = p.endTime;
    }
  }

  // Slots of an earlier or a later semester stay stored: only the semester being taught counts.
  const extra = rest.filter((s) => !out.has(keyOf(s, batchOf(s))));
  const ids = [...new Set(extra.map((s) => s.assignmentId).filter(Boolean))];
  const college = db.collection("colleges").doc(collegeId);
  const snaps = ids.length ? await db.getAll(...ids.map((id) => college.collection("teachingAssignments").doc(id))) : [];
  const statusOf = assignmentSemesterClassifier(db, collegeId);
  const current = new Set<string>();
  await Promise.all(snaps.map(async (x) => { if (x.exists && (await statusOf(x.data() as TeachingAssignment)) === "CURRENT") current.add(x.id); }));
  for (const slot of extra) {
    const labBatch = batchOf(slot);
    const key = keyOf(slot, labBatch);
    if (current.has(slot.assignmentId) && !out.has(key)) out.set(key, { slot, labBatch, todayPeriods: [], startTime: "", endTime: "" });
  }
  return [...out.values()];
}

/** The submitted classes of one subject in one section inside the semester (equality filters only). */
function subjectSessions(db: Firestore, collegeId: string, sectionId: string, subjectId: string, range: { from: string; to: string }): Promise<CountableSession[]> {
  return sharedCached(`classWatch|${collegeId}|${sectionId}|${subjectId}|${range.from}|${range.to}`, SESSIONS_CACHE_MS, async () => {
    const snap = await db.collection("colleges").doc(collegeId).collection("studentAttendance")
      .where("sectionId", "==", sectionId).where("subjectId", "==", subjectId).where("status", "==", "SUBMITTED")
      .select("date", "entries").get();
    return snap.docs
      .map((d) => d.data() as CountableSession & { date: string })
      .filter((s) => s.date >= range.from && s.date <= range.to)
      .map((s) => ({ subjectId, date: s.date, entries: (s.entries ?? []).map((e) => ({ studentId: e.studentId, status: e.status })) }));
  });
}

/**
 * Counsellor name and Mobile No of the listed students only ("" = none). Not taken from the section roster: its shared
 * copy keeps neither. Expired with the rosters, which assigning a counsellor already does.
 */
function studentContacts(db: Firestore, collegeId: string, studentIds: string[]): Promise<Record<string, { counsellorName: string; mobileNo: string }>> {
  if (studentIds.length === 0) return Promise.resolve({});
  const ids = [...studentIds].sort();
  return sharedCached(`classWatchStudents|${collegeId}|${ids.join(",")}`, SESSIONS_CACHE_MS, async () => {
    const students = db.collection("colleges").doc(collegeId).collection("students");
    const snaps = await db.getAll(...ids.map((id) => students.doc(id)), { fieldMask: ["mentorName", "mobileNo"] });
    return Object.fromEntries(snaps.map((x) => [x.id, {
      counsellorName: String(x.data()?.mentorName ?? "").trim(),
      mobileNo: String(x.data()?.mobileNo ?? "").trim(),
    }]));
  }, [sectionRosterTag(collegeId)]);
}

export async function loadClassWatch(db: Firestore, collegeId: string, uid: string, role = "PANEL_MEMBER", now = new Date()): Promise<ClassWatch> {
  const threshold = DEFAULT_SHORTAGE_THRESHOLD;
  const facultyId = await resolveSlotOwnerId(db, collegeId, uid);
  if (!facultyId) return { threshold, classes: [] };
  const date = istDateKey(now);
  const mine = await myClasses(db, collegeId, facultyId, date);
  if (mine.length === 0) return { threshold, classes: [] };

  const college = db.collection("colleges").doc(collegeId);
  const sectionIds = [...new Set(mine.map((c) => c.slot.sectionId!))];
  const assignmentIds = [...new Set(mine.map((c) => c.slot.assignmentId))];
  const [sectionSnaps, assignmentSnaps, labelOf, academicYear] = await Promise.all([
    db.getAll(...sectionIds.map((id) => college.collection("sections").doc(id))),
    db.getAll(...assignmentIds.map((id) => college.collection("teachingAssignments").doc(id))),
    classLabeller(db, collegeId),
    resolveCollegeAcademicYear(db, collegeId),
  ]);
  const sections = new Map(sectionSnaps.filter((x) => x.exists).map((x) => [x.id, x.data() as Section]));
  const assignments = new Map(assignmentSnaps.filter((x) => x.exists).map((x) => [x.id, x.data() as TeachingAssignment]));

  const watched = await Promise.all(mine.map(async ({ slot, labBatch, todayPeriods, startTime, endTime }): Promise<WatchedClass | null> => {
    const sectionId = slot.sectionId!;
    const section = sections.get(sectionId);
    if (!section) return null;
    const assignment = assignments.get(slot.assignmentId);
    const [roster, enrolled, ranges] = await Promise.all([
      fetchSectionStudentsCached(college, {
        department: section.department, sectionName: section.name, year: section.year, courseId: section.courseId,
        labBatch: labBatch ?? undefined,
        ...(assignment?.counselling === true && assignment.counsellorUid ? { counsellorUid: assignment.counsellorUid } : {}),
      }),
      enrolledStudentIds(db, collegeId, { subjectId: slot.subjectId, academicYear, semester: assignment?.timetableSemester }),
      loadStudentSemesterRanges(db, collegeId, { courseId: section.courseId, year: section.year }),
    ]);
    const students = onlyEnrolled([...roster], enrolled).filter((s) => !s.status || s.status === "REGULAR").sort(compareStudentsForList);
    const semester = currentMentoringSemester(ranges, date);
    const range = semester?.startDate && semester.endDate ? { from: semester.startDate, to: semester.endDate } : null;

    const low: ShortStudent[] = [];
    if (range) {
      const [sessions, broughtForward] = await Promise.all([
        subjectSessions(db, collegeId, sectionId, slot.subjectId, range),
        loadSectionBroughtForward(db, collegeId, sectionId),
      ]);
      const indexed = indexSessions(sessions);
      for (const s of students) {
        const tally = tallyStudentBySubject(indexed, s.id, effectiveJoiningDate(s)).get(slot.subjectId);
        let held = tally?.held ?? 0, attended = tally?.attended ?? 0;
        // Classes taken before the app (the college's totals), as in the student's own figure.
        for (const row of bfSubjectRows(broughtForward.get(s.id) ?? [], range)) {
          if (row.subjectId === slot.subjectId) { held += row.held; attended += row.attended; }
        }
        if (isShortage(held, attended, threshold)) low.push({ id: s.id, name: s.name ?? "", rollNumber: s.rollNumber ?? "", percent: calcPercent(attended, held) ?? 0, held, attended, counsellorName: "" });
      }
      low.sort((a, b) => a.percent - b.percent);
    }
    return {
      key: `${sectionId}|${slot.subjectId}|${labBatch ?? ""}`,
      sectionId, subjectId: slot.subjectId,
      subjectName: slot.subjectName,
      subjectShort: assignment?.shortCode?.trim() || assignment?.subjectCode || slot.subjectName,
      classLabel: labelOf({ year: section.year, courseId: section.courseId, department: section.department, section: section.name }),
      labBatch, todayPeriods, startTime, endTime,
      students: students.length, hasSemester: !!range, low,
    };
  }));

  const [contacts, hidden] = await Promise.all([
    studentContacts(db, collegeId, [...new Set(watched.flatMap((c) => c?.low.map((s) => s.id) ?? []))]),
    hiddenKeysFor(db, collegeId, role),
  ]);
  for (const c of watched) for (const s of c?.low ?? []) {
    s.counsellorName = contacts[s.id]?.counsellorName ?? "";
    if (!hidden?.has("mobileNo")) s.mobileNo = contacts[s.id]?.mobileNo ?? "";
  }

  // Today's classes keep their time order (they came first); the rest by class then subject.
  const classes = watched.filter((c): c is WatchedClass => !!c);
  const later = classes.filter((c) => !c.todayPeriods.length).sort((a, b) => a.classLabel.localeCompare(b.classLabel) || a.subjectShort.localeCompare(b.subjectShort));
  return { threshold, classes: [...classes.filter((c) => c.todayPeriods.length), ...later] };
}
