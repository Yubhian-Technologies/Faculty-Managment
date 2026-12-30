import type { Firestore } from "firebase-admin/firestore";
import { emitWorkflowNotification } from "@/lib/notifications/workflowNotifications";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { classScopeOf } from "@/lib/college/holidayScope";
import { usableDocIds } from "@/lib/firestore/reservedIds";
import type { LegInForce } from "@/lib/classAdjustments/rules";
import { getNoClassReasonCached } from "@/lib/studentAttendance/classDay";
import { currentAssignmentsByFaculty, sectionSlotsCached } from "@/lib/students/classChangesServer";
import { lessonFor } from "@/lib/students/classChanges";
import { effectiveLabBatch, isLabSubjectType, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { slotVisibleToStudent } from "@/lib/students/ownContext";
import { fetchSectionStudents } from "@/lib/students/sectionRoster";
import { buildTimetableColumns, type TimetableColumn } from "@/lib/timetable/gridModel";
import { isOverlaySlot } from "@/lib/timetable/overlay";
import { toMinutes } from "@/lib/alerts/timedAlerts";
import {
  alertWindowOf, classChangeAlert, classChangeCancelledAlert, inAlertWindow, shouldTellCancelled, sourcesInForce,
  type ChangeSources, type StudentClassChangeType,
} from "@/lib/alerts/studentClassChange";
import type { ClassAdjustment, CourseYearTiming, DayOfWeek, TeachingAssignment } from "@/types";

// The students of a class are told one period before it when it changes (rules: studentClassChange.ts). Per run of the
// 15-minute job: one query for today's told changes (`classChangeAlerts`, usually empty); and only for a section with a
// change in its alert window that nobody was told about yet: the section, its timing (10 minutes per instance), its
// slots (a minute, shared with the students' own timetable), the subjects, and the roster ONCE (the told record keeps
// who was told, so a later run reads nothing more and a cancellation goes to exactly those students). Elective, Honors /
// Minor and CRT periods are left out (their students come from several sections). Off with STUDENT_CLASS_ALERTS=off.

type Sub = { date: string; timetableSlotId: string; sectionId: string; periodNumber: number; substituteFacultyId: string; substituteFacultyName: string; coFaculty?: boolean };
type Adjustment = Pick<ClassAdjustment, "kind" | "date" | "legs"> & { id: string; status: string };
type SectionDoc = { id: string; department?: string; name?: string; year?: number; courseId?: string; secondaryDepartments?: string[] };

export interface ToldChange {
  date: string;
  slotId: string;
  sectionId: string;
  periodNumber: number;
  startTime: string | null;
  originalSubject: string;
  originalFaculty: string;
  subject: string;
  faculty: string;
  sources: ChangeSources;
  uids: string[];
  cancelled?: boolean;
  at: string;
}

export interface StudentAlertPreview { toUid: string; type: StudentClassChangeType; title: string; message: string; link: string }

const LINK = "/student/timetable";
const DAY_BY_INDEX: Record<number, DayOfWeek> = { 1: "MON", 2: "TUE", 3: "WED", 4: "THU", 5: "FRI", 6: "SAT" };
// A section's place and its course-year timing change rarely: kept 10 minutes per server instance.
const PLACE_TTL_MS = 10 * 60_000;
const placeCache = new Map<string, { at: number; value: Promise<unknown> }>();

function cachedPlace<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = placeCache.get(key);
  if (hit && Date.now() - hit.at < PLACE_TTL_MS && !process.env.FIRESTORE_EMULATOR_HOST) return hit.value as Promise<T>;
  const value = load();
  if (placeCache.size > 1000) placeCache.clear();
  placeCache.set(key, { at: Date.now(), value });
  value.catch(() => { if (placeCache.get(key)?.value === value) placeCache.delete(key); });
  return value;
}

const safe = (s: string) => s.replace(/[^A-Za-z0-9_-]/g, "-");
const toldId = (date: string, slotId: string, subjectId: string, faculty: string) => safe(`${date}_${slotId}_${subjectId}_${faculty}`).slice(0, 300);

export async function studentClassChangeAlerts(
  db: Firestore,
  collegeId: string,
  input: { now: Date; today: string; nowMin: number; dayIndex: number; adjustments: Adjustment[]; substitutes: Sub[]; dryRun?: boolean },
): Promise<{ sent: number; preview: StudentAlertPreview[] }> {
  const out = { sent: 0, preview: [] as StudentAlertPreview[] };
  if (process.env.STUDENT_CLASS_ALERTS === "off") return out;
  const { today, nowMin, adjustments, dryRun } = input;
  const day = DAY_BY_INDEX[input.dayIndex];
  if (!day) return out;
  const college = db.collection("colleges").doc(collegeId);
  const toldCol = college.collection("classChangeAlerts");

  const accepted = adjustments.filter((a) => a.date === today && a.status === "ACCEPTED");
  const legs: LegInForce[] = accepted.flatMap((a) => (a.legs ?? []).map((l) => ({ ...l, adjustmentId: a.id })));
  const kindOf = new Map(accepted.map((a) => [a.id, a]));
  const subs = input.substitutes.filter((s) => s.date === today && !s.coFaculty && s.substituteFacultyId);
  const subOf = new Map(subs.map((s) => [s.timetableSlotId, s]));

  // Slots something changes today, by section (a leg names the giver's slot; a substitute the slot it covers), with their period.
  const bySection = new Map<string, Map<string, number>>();
  const add = (sectionId: string, slotId: string, periodNumber: number) => {
    if (!sectionId || !slotId) return;
    if (!bySection.has(sectionId)) bySection.set(sectionId, new Map());
    bySection.get(sectionId)!.set(slotId, periodNumber);
  };
  for (const l of legs) if (!l.elective) add(l.sectionId, l.slotId, l.periodNumber);
  for (const s of subs) add(s.sectionId, s.timetableSlotId, s.periodNumber);

  const toldSnap = await toldCol.where("date", "==", today).get();
  const told = new Map(toldSnap.docs.map((d) => [d.id, d.data() as ToldChange]));
  if (!bySection.size && !told.size) return out;

  const sectionOf = (id: string) => cachedPlace<SectionDoc | null>(`section|${collegeId}|${id}`,
    () => college.collection("sections").doc(id).get().then((s) => (s.exists ? ({ id: s.id, ...(s.data() as object) } as SectionDoc) : null)));
  const columnsOf = async (section: SectionDoc | null): Promise<TimetableColumn[]> => {
    if (!section?.courseId || !section.year) return [];
    const { courseId } = section, year = Number(section.year);
    const timing = await cachedPlace<CourseYearTiming | null>(`timing|${collegeId}|${courseId}|${year}`, () => loadEffectiveTiming(db, collegeId, courseId, year));
    return timing ? buildTimetableColumns(timing) : [];
  };

  const deliver = async (uids: string[], type: StudentClassChangeType, text: { title: string; message: string }, keyBase: string, entityId: string) => {
    if (dryRun) {
      for (const toUid of uids) out.preview.push({ toUid, type, ...text, link: LINK });
      return;
    }
    for (let i = 0; i < uids.length; i += 25) {
      const done = await Promise.all(uids.slice(i, i + 25).map((uid) => emitWorkflowNotification({
        db, collegeId, toUid: uid, type, title: text.title, message: text.message, link: LINK,
        entityType: "classChangeAlert", entityId, dedupeKey: safe(`${keyBase}_${uid}`).slice(0, 400), actionable: false,
      }).catch((err) => { console.error("[studentClassChange] notify failed", err); return false; })));
      out.sent += done.filter(Boolean).length;
    }
  };

  // ── New changes in their alert window ────────────────────────────────────────────────────────────────────────
  const changedNow = new Map<string, string>(); // slotId -> told id of the change in force now
  for (const [sectionId, periodOfSlot] of bySection) {
    try {
      const section = await sectionOf(sectionId);
      const columns = await columnsOf(section);
      if (!section || !columns.length) continue;
      // Only a period in its alert window now is worked out (the rest of the day reads nothing more).
      const due = new Set([...periodOfSlot].filter(([, p]) => inAlertWindow(alertWindowOf(columns, p), nowMin)).map(([id]) => id));
      if (!due.size) continue;
      const sectionSlots = await sectionSlotsCached(db, collegeId, sectionId);
      const slots = sectionSlots.filter((s) => due.has(s.id) && s.day === day && !isOverlaySlot(s) && !s.electiveGroupId && !s.programme);
      if (!slots.length) continue;
      const needsAssignments = slots.some((s) => subOf.has(s.id));
      const assignments = needsAssignments ? await currentAssignmentsByFaculty(db, collegeId, sectionId) : new Map<string, TeachingAssignment[]>();
      const subjectIds = usableDocIds(new Set([...slots.map((s) => s.subjectId), ...[...assignments.values()].flat().map((a) => a.subjectId)]));
      const subjectSnaps = subjectIds.length ? await db.getAll(...subjectIds.map((id) => college.collection("subjects").doc(id))) : [];
      const labSubjectIds = new Set(subjectSnaps.filter((s) => isLabSubjectType(s.get("type"))).map((s) => s.id));

      let roster: { uid: string; labBatch?: string }[] | null = null;
      let modes: Awaited<ReturnType<typeof loadLabBatchModes>> | null = null;
      for (const slot of slots) {
        const sub = subOf.get(slot.id);
        const lesson = lessonFor({ slot, legs, substitute: sub, sectionSlots, assignmentsByFaculty: assignments, labSubjectIds });
        if (!lesson.change) continue;
        if (lesson.subjectId === slot.subjectId && lesson.facultyName === (slot.facultyName ?? "")) continue;
        const leg = legs.find((l) => l.fromFacultyId === slot.facultyId && l.slotId === slot.id) ?? legs.find((l) => l.fromFacultyId === slot.facultyId && l.sectionId === slot.sectionId && l.periodNumber === slot.periodNumber);
        const id = toldId(today, slot.id, lesson.subjectId, sub?.substituteFacultyId ?? leg?.toFacultyId ?? lesson.facultyName);
        changedNow.set(slot.id, id);
        if (told.has(id)) continue;
        if (await getNoClassReasonCached(db, collegeId, today, classScopeOf(section))) continue;

        // A swap: the replaced class goes to the other period - said on the earlier one, when it is this section's.
        let movedTo: { periodNumber: number; startTime?: string; endTime?: string } | null = null;
        const adj = leg ? kindOf.get(leg.adjustmentId) : undefined;
        if (adj?.kind === "SWAP" && leg) {
          const other = (adj.legs ?? []).find((l) => l.slotId !== leg.slotId && l.periodNumber !== leg.periodNumber);
          if (other && other.sectionId === sectionId && other.periodNumber > slot.periodNumber) {
            const col = columns.find((c) => c.kind === "period" && c.periodNumber === other.periodNumber);
            movedTo = { periodNumber: other.periodNumber, startTime: col?.startTime, endTime: col?.endTime };
          }
        }

        roster ??= (await fetchSectionStudents(college, { department: section.department ?? "", sectionName: section.name ?? "", year: section.year ?? null, courseId: section.courseId }))
          .filter((s) => s.uid && s.status !== "DISCONTINUED" && s.status !== "GRADUATED")
          .map((s) => ({ uid: s.uid!, labBatch: s.labBatch }));
        modes ??= await loadLabBatchModes(db, collegeId, slots.map((s) => ({ sectionId, subjectId: s.subjectId })));
        const batch = effectiveLabBatch(slot.labBatch, modes, sectionId, slot.subjectId, slot.facultyId, slot.batchPinned, slot);
        const uids = [...new Set(roster.filter((s) => slotVisibleToStudent({ labBatch: batch }, s.labBatch)).map((s) => s.uid))];
        if (!uids.length) continue;

        const record: ToldChange = {
          date: today, slotId: slot.id, sectionId, periodNumber: slot.periodNumber, startTime: columns.find((c) => c.kind === "period" && c.periodNumber === slot.periodNumber)?.startTime ?? null,
          originalSubject: slot.subjectName, originalFaculty: slot.facultyName ?? "",
          subject: lesson.subjectName, faculty: lesson.facultyName,
          sources: { adjustmentId: leg?.adjustmentId ?? null, substituteFacultyId: sub?.substituteFacultyId ?? null },
          uids, at: input.now.toISOString(),
        };
        const text = classChangeAlert({
          periodNumber: slot.periodNumber, originalSubject: record.originalSubject, originalFaculty: record.originalFaculty,
          subject: record.subject, faculty: record.faculty, movedTo,
        }, lesson.subjectId === slot.subjectId);
        await deliver(uids, "STUDENT_CLASS_CHANGE", text, `scc_${id}`, id);
        if (!dryRun) await toldCol.doc(id).set(record);
      }
    } catch (err) {
      console.error("[studentClassChange] section failed", collegeId, sectionId, err);
    }
  }

  // ── Told changes no longer in force, class not started: back to the timetable ─────────────────────────────────
  const adjustmentIds = new Set(accepted.map((a) => a.id));
  for (const [id, t] of told) {
    if (t.cancelled) continue;
    const inForce = sourcesInForce(t.sources ?? {}, { adjustmentIds, substituteFacultyId: subOf.get(t.slotId)?.substituteFacultyId ?? null });
    const replacement = changedNow.get(t.slotId);
    const otherChangeNow = !!replacement && replacement !== id;
    if (!shouldTellCancelled({ inForce, otherChangeNow, start: toMinutes(t.startTime), nowMin })) continue;
    try {
      await deliver(t.uids ?? [], "STUDENT_CLASS_CHANGE_CANCELLED", classChangeCancelledAlert(t), `sccx_${id}`, id);
      if (!dryRun) await toldCol.doc(id).update({ cancelled: true, cancelledAt: input.now.toISOString() });
    } catch (err) {
      console.error("[studentClassChange] cancel failed", collegeId, id, err);
    }
  }
  return out;
}
