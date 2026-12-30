import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { eventSourceId, onDutyDayRef, syncUnitLocksInSessions, type OnDutyDay } from "@/lib/studentAttendance/onDuty";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { defaultPeriodTimings } from "@/lib/timetable/buildGrid";
import type { StudentRecord } from "@/types";
import { eventDates, eventPeriods } from "./eventCoverage";
import type { EventSlot } from "./registration";

// The class side of an event registration, on the same one-document-per-day coverage the Unit Permission uses
// (lib/studentAttendance/onDuty.ts): "event:{eventId}" locks the student's periods during the event as ABSENT, and
// "eventp:{eventId}" (their Present / Late at the event) turns them into a locked PRESENT, counted as attended.
// None of this ever blocks a registration or an attendance mark: a failure is logged and the person is still registered.

type Event = { title: string; startAt: string; endAt: string };

async function timingsOf(db: Firestore, collegeId: string, student: Pick<StudentRecord, "department" | "secondaryDepartment" | "section" | "year" | "courseId">) {
  const sec = await findCurrentSectionDoc(db, collegeId, { department: student.department, secondaryDepartment: student.secondaryDepartment, section: student.section, year: student.year, courseId: student.courseId });
  const courseId = (sec?.data() as { courseId?: string } | undefined)?.courseId || student.courseId;
  if (!courseId) return null;
  const timing = await loadEffectiveTiming(db, collegeId, courseId, student.year);
  if (!timing) return null;
  const list = timing.periods?.length ? timing.periods : defaultPeriodTimings(timing);
  return list.map((p) => ({ period: p.period, startTime: p.startTime, endTime: p.endTime }));
}

/** A new registration: holds the student's class periods during the event as absent until the event's attendance says Present. */
export async function coverRegistration(db: Firestore, collegeId: string, eventId: string, event: Event, student: StudentRecord): Promise<number> {
  if (!student.section) return 0;
  try {
    const timings = await timingsOf(db, collegeId, student);
    if (!timings?.length) return 0;
    const days = eventPeriods(timings, event.startAt, event.endAt);
    for (const d of days) {
      await onDutyDayRef(db, collegeId, d.date).set({
        date: d.date, byStudent: { [student.id]: { [eventSourceId(eventId, false)]: d.periods } }, labels: { [eventId]: event.title },
      }, { merge: true });
    }
    for (const d of days) await syncUnitLocksInSessions(db, collegeId, d.date, [{ section: student.section, year: student.year, studentIds: [student.id] }]);
    return days.length;
  } catch (err) {
    console.error("[cells event cover]", err);
    return 0;
  }
}

export interface AttendedChange { studentId: string; section: string; year: number; attended: boolean }

/**
 * The event's attendance changed for these students: Present / Late -> the held periods become a locked Present; anything
 * else (Absent, cleared) -> back to the locked absent. Only students who were covered when they registered are touched.
 */
export async function setEventAttended(db: Firestore, collegeId: string, eventId: string, event: Event, changes: readonly AttendedChange[]): Promise<void> {
  if (changes.length === 0) return;
  try {
    for (const date of eventDates(event.startAt, event.endAt)) {
      const ref = onDutyDayRef(db, collegeId, date);
      const day = (await ref.get()).data() as { byStudent?: OnDutyDay["byStudent"] } | undefined;
      const byStudent: Record<string, Record<string, unknown>> = {};
      const touched = new Map<string, { section: string; year: number; studentIds: string[] }>();
      for (const c of changes) {
        const held = day?.byStudent?.[c.studentId];
        const periods = held?.[eventSourceId(eventId, false)] ?? held?.[eventSourceId(eventId, true)];
        if (!periods) continue;
        byStudent[c.studentId] = { [eventSourceId(eventId, c.attended)]: periods, [eventSourceId(eventId, !c.attended)]: FieldValue.delete() };
        const k = `${c.section}|${c.year}`;
        const t = touched.get(k) ?? { section: c.section, year: c.year, studentIds: [] };
        t.studentIds.push(c.studentId);
        touched.set(k, t);
      }
      if (touched.size === 0) continue;
      await ref.set({ date, byStudent, labels: { [eventId]: event.title } }, { merge: true });
      await syncUnitLocksInSessions(db, collegeId, date, [...touched.values()]);
    }
  } catch (err) {
    console.error("[cells event cover mark]", err);
  }
}

/**
 * A slotted event: sets (or, with a null slot, removes) the class cover of one student so it spans ONLY their slot. The old cover
 * (whole event or an earlier slot) is dropped on every event date first; `attended` keeps it as the locked Present when the
 * student is already marked Present / Late. Never throws: a failure is logged and the assignment itself still stands.
 */
export async function setSlotCover(
  db: Firestore, collegeId: string, eventId: string, event: Event, student: StudentRecord, slot: EventSlot | null, attended: boolean,
): Promise<void> {
  if (!student.section) return;
  try {
    const dates = eventDates(event.startAt, event.endAt);
    const timings = slot ? await timingsOf(db, collegeId, student) : null;
    const days = slot && timings?.length ? eventPeriods(timings, slot.startAt, slot.endAt) : [];
    const periodsOn = new Map(days.map((d) => [d.date, d.periods]));
    for (const date of dates) {
      const periods = periodsOn.get(date);
      await onDutyDayRef(db, collegeId, date).set({
        date,
        byStudent: { [student.id]: {
          [eventSourceId(eventId, false)]: periods && !attended ? periods : FieldValue.delete(),
          [eventSourceId(eventId, true)]: periods && attended ? periods : FieldValue.delete(),
        } },
        ...(periods ? { labels: { [eventId]: event.title } } : {}),
      }, { merge: true });
    }
    for (const date of dates) await syncUnitLocksInSessions(db, collegeId, date, [{ section: student.section, year: student.year, studentIds: [student.id] }]);
  } catch (err) {
    console.error("[cells event slot cover]", err);
  }
}
