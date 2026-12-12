export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { offlineStamp, parseOfflineMark } from "@/lib/studentAttendance/offlineMark";
import { checkLatePeriod, notifyLateMark } from "@/lib/studentAttendance/lateMarkServer";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { checkMarkGate } from "@/lib/attendance/checkInRuleServer";
import { istDateKey } from "@/lib/attendance/istTime";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { checkFacultyPeriodWindow, periodWindowMessage } from "@/lib/timetable/currentPeriod";
import { mergeMarkUpdates } from "@/lib/studentAttendance/onDuty";
import { checkAllocatedAccess } from "@/lib/studentAttendance/labAllocation";
import { facultyActiveOn, loadLabWindows } from "@/lib/students/labFacultyWindow";
import { applyTallyDeltaInTx } from "@/lib/studentAttendance/dayTally";
import type { StudentAttendanceEntry, StudentAttendanceMark, StudentAttendanceSession } from "@/types";

const VALID_MARKS: StudentAttendanceMark[] = ["PRESENT", "ABSENT"];
const MAX_CLASS_NOTES = 5000;

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember("PANEL_MEMBER");
    const body = (await readJsonBody(request)) as {
      entries?: { studentId: string; status: StudentAttendanceMark | null }[];
      classNotes?: string;
      submit?: boolean;
      expectedUpdatedAt?: string | null;
      offline?: unknown;
    };

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const ref = collegeRef.collection("studentAttendance").doc(id);
    // Independent reads - one round trip instead of two (the faculty id is only
    // used further down, after the ownership checks).
    const [snap, facultyMemberId] = await Promise.all([ref.get(), resolveFacultyMemberId(db, session.collegeId, session.uid)]);
    if (!snap.exists) {
      return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });
    }

    const existing = snap.data() as StudentAttendanceSession;
    if (existing.facultyId !== session.uid) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }
    if (existing.status === "SUBMITTED") {
      return NextResponse.json({ error: "Attendance has already been submitted and cannot be edited" }, { status: 409 });
    }

    // Version check — if client sent the updatedAt it last saw, enforce it
    // to avoid last-write-wins silent loss when two tabs/devices edit same DRAFT.
    if (body.expectedUpdatedAt) {
      const serverMs = (existing.updatedAt as unknown as { toDate?: () => Date })?.toDate?.()?.getTime?.() ?? 0;
      let clientMs: number = NaN;
      const exp: unknown = body.expectedUpdatedAt;
      if (typeof exp === "string") clientMs = new Date(exp).getTime();
      else if (exp && typeof exp === "object") {
        const o = exp as { _seconds?: number; seconds?: number; toDate?: () => Date };
        if (typeof o.toDate === "function") clientMs = o.toDate().getTime();
        else if (typeof o._seconds === "number") clientMs = o._seconds * 1000;
        else if (typeof o.seconds === "number") clientMs = o.seconds * 1000;
      }
      // The list endpoint hands the browser a raw Firestore Timestamp ({_seconds}),
      // which loses the milliseconds; a whole-second client value is compared
      // at second precision so an unchanged session isn't reported as stale.
      const sameVersion = clientMs % 1000 === 0
        ? Math.floor(serverMs / 1000) === clientMs / 1000
        : clientMs === serverMs;
      if (!Number.isNaN(clientMs) && serverMs !== 0 && !sameVersion) {
        return NextResponse.json(
          { error: "This attendance was updated elsewhere. Reload and try again.", session: { ...existing, id } },
          { status: 409 }
        );
      }
    }

    // The published timetable is the source of truth for WHEN this can be
    // saved, not the client's clock or whatever the UI happened to show —
    // reject any save (mark changes or submit) once this exact faculty +
    // assignment has fallen outside its period window, even if the session
    // itself is still a DRAFT (e.g. a request replayed after the period
    // ended, or one crafted directly against an old/completed period).
    // `existing.periodNumber` is also passed through so that a still-DRAFT
    // Period 1 session can't be saved once Period 2 (same assignment) has
    // taken over - "some period of this assignment is active right now"
    // isn't enough; it must be THIS session's own period.
    const windowCheck = await checkFacultyPeriodWindow(
      db, session.collegeId, facultyMemberId, existing.assignmentId, existing.date, new Date(), existing.periodNumber
    );
    // An allocated lab session (an HOD/Incharge opened it for these dates, see
    // lib/studentAttendance/labAllocation.ts) is not bound to the period clock.
    let viaAllocation = false;
    // Marked on the phone with no internet and synced later (Mark Attendance offline queue): a submit is accepted
    // from the period's start until the end of that day, and the session is flagged `markedOffline`.
    const offline = body.submit ? parseOfflineMark(body.offline) : null;
    let viaOffline = false;
    if (!windowCheck.ok && offline) {
      const untilMidnight = await checkFacultyPeriodWindow(
        db, session.collegeId, facultyMemberId, existing.assignmentId, existing.date, new Date(), existing.periodNumber, { untilEndOfDay: true }
      );
      viaOffline = untilMidnight.ok;
    }
    // Opened through Late Marking (the session carries `lateMark`): saved / submitted within the Late Marking days.
    let viaLate = false;
    if (!windowCheck.ok && !viaOffline && existing.lateMark) {
      const lateCheck = await checkLatePeriod(
        db, session.collegeId, { uid: session.uid, facultyMemberId }, existing.assignmentId, existing.date, existing.periodNumber, new Date()
      );
      if (!lateCheck.ok) return NextResponse.json({ error: lateCheck.message, code: "LATE_MARK_REFUSED" }, { status: 403 });
      viaLate = true;
    }
    if (!windowCheck.ok && !viaOffline && !viaLate) {
      const allocated = await checkAllocatedAccess(db, session.collegeId, facultyMemberId, existing.assignmentId, existing.date, existing.periodNumber);
      if (!allocated.ok) {
        return NextResponse.json({ error: periodWindowMessage(windowCheck) }, { status: 403 });
      }
      viaAllocation = true;
    }
    // Check-in for classes (per college, lib/attendance/checkInRule.ts): re-checked on every save / submit, so a draft
    // opened earlier can't be finished from a day the faculty member wasn't present (or after they checked out).
    if (!(viaAllocation && existing.date < istDateKey(new Date()))) {
      const gate = await checkMarkGate(db, session.collegeId, { uid: session.uid, role: session.role }, existing.date,
        viaLate ? "LATE" : offline ? "OFFLINE" : "LIVE", windowCheck.ok ? { startTime: windowCheck.startTime } : null);
      if (!gate.ok) return NextResponse.json({ error: gate.message, code: gate.code }, { status: 403 });
    }
    // A lab's faculty take it on their own dates (set by the section's faculty incharge).
    if (!viaAllocation && !existing.substituteForFacultyId && !existing.classAdjustment && existing.sectionId) {
      const windows = await loadLabWindows(db, session.collegeId, [{ sectionId: existing.sectionId, subjectId: existing.subjectId }]);
      if (!facultyActiveOn(windows, existing.sectionId, existing.subjectId, facultyMemberId, existing.date)) {
        return NextResponse.json({ error: "This lab is not yours on this date - the section's faculty incharge set your teaching dates for it." }, { status: 403 });
      }
    }

    if (body.entries !== undefined && !Array.isArray(body.entries)) {
      return NextResponse.json({ error: "entries must be a list" }, { status: 400 });
    }
    if (body.classNotes !== undefined && (typeof body.classNotes !== "string" || body.classNotes.length > MAX_CLASS_NOTES)) {
      return NextResponse.json({ error: `classNotes must be text of at most ${MAX_CLASS_NOTES} characters` }, { status: 400 });
    }
    // The page echoes a locked student's ON_DUTY back; it is not a mark a client
    // can set (the stored entry stays as is), so drop it instead of refusing the save.
    if (body.entries) {
      body.entries = body.entries.filter((e) => (e?.status as string | null | undefined) !== "ON_DUTY");
      for (const e of body.entries) {
        if (!e || typeof e.studentId !== "string") {
          return NextResponse.json({ error: "Each entry needs a studentId" }, { status: 400 });
        }
        if (e.status !== null && !VALID_MARKS.includes(e.status)) {
          return NextResponse.json({ error: "Attendance status must be PRESENT or ABSENT" }, { status: 400 });
        }
      }
    }
    const updates = body.entries ? new Map(body.entries.map((e) => [e.studentId, e.status])) : null;
    const now = new Date();

    // Read-merge-write inside a transaction: the merge is applied to the doc as
    // it is NOW, not to the copy read above, so two devices saving different
    // students' marks can't overwrite each other, and a submit that lands
    // between the read and the write can't be edited afterward.
    type TxResult = { error: { message: string; status: number } } | { merged: Record<string, unknown>; fresh: StudentAttendanceSession };
    const result: TxResult = await db.runTransaction(async (tx) => {
      const freshSnap = await tx.get(ref);
      if (!freshSnap.exists) return { error: { message: "Not found", status: 404 } };
      const fresh = freshSnap.data() as StudentAttendanceSession;
      if (fresh.status === "SUBMITTED") {
        return { error: { message: "Attendance has already been submitted and cannot be edited", status: 409 } };
      }

      // An ON_DUTY entry (a student officially away for this period) is locked: a
      // faculty member's save can neither change nor clear it. It is lifted only
      // when the permission behind it is withdrawn.
      const entries: StudentAttendanceEntry[] = updates ? mergeMarkUpdates(fresh.entries, updates as Map<string, "PRESENT" | "ABSENT" | null>) : fresh.entries;
      const presentCount = entries.filter((e) => e.status === "PRESENT").length;
      const markedCount = entries.filter((e) => e.status != null).length;

      const update: Record<string, unknown> = { entries, presentCount, updatedAt: now };
      if (body.classNotes !== undefined) update.classNotes = body.classNotes.trim();

      if (body.submit) {
        // An empty roster (e.g. a lab batch nobody is assigned to) must not read as "posted".
        if (fresh.totalStudents === 0) {
          return { error: { message: "This class has no students on its roster, so there is nothing to submit. Contact your HOD.", status: 400 } };
        }
        if (markedCount < fresh.totalStudents) {
          return { error: { message: "Mark attendance for all students before submitting", status: 400 } };
        }
        const classNotes = ((update.classNotes as string | undefined) ?? fresh.classNotes ?? "").trim();
        if (!classNotes) {
          // A leave substitute in a section they don't teach marks attendance only - no class work to record;
          // a Counselling period has no syllabus topic either.
          if (!fresh.attendanceOnly && !fresh.counselling) {
            return { error: { message: "Record of the Class Work is required before submitting attendance", status: 400 } };
          }
          update.classNotes = fresh.counselling ? "Counselling" : `Attendance only - substitute: ${fresh.facultyName || "covering faculty"}`;
        }
        update.status = "SUBMITTED";
        update.submittedAt = now;
        // Marked offline (the phone's queue): keep the phone's time beside when it arrived - shown to the HOD.
        if (offline && !fresh.markedOffline) update.markedOffline = offlineStamp(offline, now);
        // Late Marking: when it was finally submitted (the HOD is told below).
        if (viaLate && fresh.lateMark) update.lateMark = { ...fresh.lateMark, submittedAt: now.toISOString() };
      }

      tx.update(ref, update);
      // Keep the student dashboard's tally exact in the same commit: a submit is
      // the moment this period starts to count.
      if (body.submit) {
        applyTallyDeltaInTx(tx, db, session.collegeId, fresh, { ...fresh, entries, status: "SUBMITTED" });
      }
      return { merged: update, fresh };
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error.message }, { status: result.error.status });
    }
    const update = result.merged;
    Object.assign(existing, result.fresh);
    if (body.submit && update.lateMark) {
      await notifyLateMark(db, session.collegeId, { ...existing, ...update } as StudentAttendanceSession, session.uid);
    }

    return NextResponse.json({ session: { ...existing, ...update, id } });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/student-attendance/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
