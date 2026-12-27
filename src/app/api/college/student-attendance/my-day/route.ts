export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveSlotOwnerId } from "@/lib/faculty/resolveFacultyMemberId";
import { getNoClassReason } from "@/lib/studentAttendance/classDay";
import { getFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import { periodsHeldBySubstitute } from "@/lib/leave/heldBySubstitute";
import { effectiveLabBatch, loadLabBatchModes } from "@/lib/students/labBatchMode";
import { findSharedSubmittedSession, loadSubmittedForSectionsOnDate } from "@/lib/studentAttendance/labClash";
import { electivePeriodsFrom, isElectiveSlot, type DayPeriodLike } from "@/lib/openElectives/groupPeriods";
import { isProgramme } from "@/lib/programmes/rules";
import { programmeTodayPeriods, type ProgrammeDayPeriod } from "@/lib/programmes/marking";
import { pastDashboardDay } from "@/lib/dashboard/dashboardDate";
import { nowInIndia } from "@/lib/leave/dayCounter";
import type { TeachingAssignment } from "@/types";

// A PAST day's classes of the signed-in faculty member, for the date box on the Faculty dashboard (read only:
// nothing is opened or marked here - marking stays on Mark Attendance / Late Marking). Same timetable as that day
// (substitutes, adjustments, holidays), each class with whether its attendance was posted.
//   GET ?date=YYYY-MM-DD (a past day inside the dashboard's window; anything else is refused 400)

const END_OF_DAY = 24 * 60;

export interface MyDayClass {
  key: string;
  periodNumber: number;
  startTime: string;
  endTime: string;
  subjectName: string;
  sectionName: string;
  classroom: string | null;
  /** Attendance posted (by them, or by a co-faculty for a shared lab). */
  posted: boolean;
  postedBy: string | null;
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "COLLEGE_STAFF");
    const date = pastDashboardDay(new URL(request.url).searchParams.get("date"), nowInIndia().dateISO);
    if (!date) return NextResponse.json({ error: "Select a past date." }, { status: 400 });
    const db = getAdminDb();
    const facultyMemberId = await resolveSlotOwnerId(db, session.collegeId, session.uid);
    if (!facultyMemberId) return NextResponse.json({ date, classes: [] });
    const closed = await getNoClassReason(db, session.collegeId, date);
    if (closed) return NextResponse.json({ date, classes: [], noClassReason: closed });

    const all = (await getFacultyPeriodsForDate(db, session.collegeId, facultyMemberId, date, undefined, { lenient: true, sharedSlots: true }))
      .filter((p) => p.unavailableReason !== "OTHER_SEMESTER");
    // A class a leave substitute held that day was theirs: not listed (unless it was posted under this person's subject).
    const held = await periodsHeldBySubstitute(db, session.collegeId, facultyMemberId, date, all.map((p) => p.slot));
    const plain = all.filter((p) => !isElectiveSlot(p.slot as { electiveGroupId?: string; electiveBatch?: string }));
    const college = db.collection("colleges").doc(session.collegeId);

    const sessionIds = plain.map((p) => `${p.slot.assignmentId}_${date}_${p.slot.periodNumber}`);
    const [sessionSnaps, assignSnaps, labModes] = await Promise.all([
      sessionIds.length ? db.getAll(...sessionIds.map((id) => college.collection("studentAttendance").doc(id))) : Promise.resolve([]),
      plain.length ? db.getAll(...[...new Set(plain.map((p) => p.slot.assignmentId))].map((id) => college.collection("teachingAssignments").doc(id))) : Promise.resolve([]),
      loadLabBatchModes(db, session.collegeId, plain.map((p) => ({ sectionId: p.slot.sectionId, subjectId: p.slot.subjectId }))),
    ]);
    const submitted = new Set(sessionSnaps.filter((s) => s.exists && s.get("status") === "SUBMITTED").map((s) => s.id));
    const assignments = new Map(assignSnaps.filter((s) => s.exists).map((s) => [s.id, s.data() as TeachingAssignment]));
    // A shared lab posted by the co-faculty counts as posted.
    const openSections = plain.filter((p, i) => !submitted.has(sessionIds[i]) && !!p.slot.sectionId).map((p) => p.slot.sectionId!);
    const sharedSubmitted = openSections.length ? await loadSubmittedForSectionsOnDate(db, session.collegeId, openSections, date) : [];

    const classes: MyDayClass[] = [];
    plain.forEach((p, i) => {
      const { slot } = p;
      if (isProgramme(slot as { programme?: unknown })) return;
      const id = sessionIds[i];
      let posted = submitted.has(id);
      let postedBy: string | null = null;
      if (!posted) {
        const shared = findSharedSubmittedSession({
          assignmentId: slot.assignmentId, subjectId: slot.subjectId, sectionId: slot.sectionId, periodNumber: slot.periodNumber,
          labBatch: effectiveLabBatch(slot.labBatch, labModes, slot.sectionId, slot.subjectId, slot.facultyId, slot.batchPinned, slot) ?? null,
          electiveBatch: (slot as { electiveBatch?: string }).electiveBatch,
        }, sharedSubmitted);
        if (shared) { posted = true; postedBy = shared.facultyName || "another faculty member"; }
      }
      if (held.has(slot.id) && !posted) return;
      classes.push({
        key: id, periodNumber: slot.periodNumber, startTime: p.startTime, endTime: p.endTime,
        subjectName: slot.subjectName ?? "", sectionName: assignments.get(slot.assignmentId)?.sectionName ?? slot.sectionId ?? "",
        classroom: slot.classroom ?? null, posted, postedBy,
      });
    });

    // Elective batches and Honors / Minor classes: one row per class and period, as on Mark Attendance. A failed read
    // just leaves them out.
    const rest = all.filter((p) => !held.has(p.slot.id));
    const [electives, programmes] = await Promise.all([
      electivePeriodsFrom(db, session.collegeId, rest.filter((p) => !isProgramme(p.slot as { programme?: unknown })) as unknown as DayPeriodLike[], date, END_OF_DAY)
        .catch((err) => { console.error("[my-day] elective", err); return []; }),
      programmeTodayPeriods(db, session.collegeId, rest.filter((p) => isProgramme(p.slot as { programme?: unknown })) as unknown as ProgrammeDayPeriod[], date, END_OF_DAY, false)
        .catch((err) => { console.error("[my-day] programme", err); return []; }),
    ]);
    for (const e of electives) {
      classes.push({
        key: `elective_${e.groupId}_${e.batch}_${e.periodNumber}`, periodNumber: e.periodNumber, startTime: e.startTime, endTime: e.endTime,
        subjectName: e.subjectName, sectionName: e.batch && e.batch !== "1" ? `Elective / Honors / Minor, Batch ${e.batch}` : "Elective / Honors / Minor",
        classroom: null, posted: e.submitted, postedBy: null,
      });
    }
    for (const r of programmes) {
      classes.push({
        key: r.sessionId, periodNumber: r.periodNumber, startTime: r.startTime, endTime: r.endTime, subjectName: r.subjectName,
        sectionName: r.sectionName, classroom: r.classroom, posted: r.sessionStatus === "SUBMITTED", postedBy: null,
      });
    }
    classes.sort((a, b) => (a.startTime || "99").localeCompare(b.startTime || "99") || a.periodNumber - b.periodNumber);
    return NextResponse.json({ date, classes });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-attendance/my-day GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
