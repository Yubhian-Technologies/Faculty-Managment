export const dynamic = "force-dynamic";

import { loadPendingSent, pendingSentFor, pendingSentMessage } from "@/lib/classAdjustments/pendingSent";
import { isOnFullDayLeave, ON_LEAVE_POSTING_MESSAGE } from "@/lib/leave/onLeavePosting";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { offlineStamp, parseOfflineMark } from "@/lib/studentAttendance/offlineMark";
import { checkLatePeriod, notifyLateMark } from "@/lib/studentAttendance/lateMarkServer";
import { dropLateMarkCache } from "@/lib/studentAttendance/lateMarkCache";
import { parseLateMark } from "@/lib/studentAttendance/lateMark";
import { cleanUnitsCovered } from "@/lib/studentAttendance/unitsCovered";
import { parseProgrammeSessionId, submitProgrammePeriod } from "@/lib/programmes/marking";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { checkMarkGate } from "@/lib/attendance/checkInRuleServer";
import { istDateKey } from "@/lib/attendance/istTime";
import { getAdminDb } from "@/lib/firebase/admin";
import { resolveSlotOwnerId } from "@/lib/faculty/resolveFacultyMemberId";
import { buildMirrorSession, CRT_COLLECTION, crtOwnSessionId, decideMirror, isCrtId } from "@/lib/crt/mirror";
import { checkFacultyPeriodWindow, periodWindowMessage } from "@/lib/timetable/currentPeriod";
import { mergeMarkUpdates } from "@/lib/studentAttendance/onDuty";
import { checkAllocatedAccess } from "@/lib/studentAttendance/labAllocation";
import { facultyActiveOn, LAB_NOT_YOURS_MESSAGE, loadLabWindows } from "@/lib/students/labFacultyWindow";
import { applyTallyDeltaInTx } from "@/lib/studentAttendance/dayTally";
import { expireAttendanceHistory } from "@/lib/studentAttendance/overviewHistory";
import type { StudentAttendanceEntry, StudentAttendanceMark, StudentAttendanceSession, TeachingAssignment } from "@/types";

const VALID_MARKS: StudentAttendanceMark[] = ["PRESENT", "ABSENT"];
const MAX_CLASS_NOTES = 5000;

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    // COLLEGE_STAFF (supporting staff) may only save a CRT session of their own.
    const session = await requireCollegeMember("PANEL_MEMBER", "COLLEGE_STAFF");
    const isCrt = isCrtId(id);
    if (session.role === "COLLEGE_STAFF" && !isCrt) return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    const body = (await readJsonBody(request)) as {
      entries?: { studentId: string; status: StudentAttendanceMark | null }[];
      classNotes?: string;
      unitsCovered?: unknown;
      submit?: boolean;
      expectedUpdatedAt?: string | null;
      offline?: unknown;
      lateMark?: unknown;
    };

    const db = getAdminDb();
    // A Honors / Minor period is only ever submitted whole (lib/programmes/marking.ts).
    if (parseProgrammeSessionId(id)) {
      if (session.role === "COLLEGE_STAFF") return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      if (!body.submit) return NextResponse.json({ error: "Submit the attendance to save it." }, { status: 400 });
      let lateMark: { reason: string } | null;
      try { lateMark = parseLateMark(body.lateMark); } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 400 });
      }
      const entries = (Array.isArray(body.entries) ? body.entries : []).flatMap((e) =>
        e?.status === "PRESENT" || e?.status === "ABSENT" ? [{ studentId: e.studentId, status: e.status }] : []);
      if (typeof body.classNotes === "string" && body.classNotes.length > MAX_CLASS_NOTES) {
        return NextResponse.json({ error: `The Record of the Class Work can be at most ${MAX_CLASS_NOTES} characters.` }, { status: 400 });
      }
      const out = await submitProgrammePeriod(db, session, id, { entries, classNotes: body.classNotes, lateMark, offline: parseOfflineMark(body.offline) });
      if ("error" in out) return NextResponse.json({ error: out.error }, { status: out.status });
      // An earlier day's submit takes it off the person's Missed Classes (the date is in the session id).
      if ((parseProgrammeSessionId(id)?.date ?? "") < istDateKey(new Date())) await dropLateMarkCache(session.collegeId, session.uid);
      return NextResponse.json(out);
    }
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const ref = collegeRef.collection(isCrt ? CRT_COLLECTION : "studentAttendance").doc(id);
    // Independent reads - one round trip instead of two (the faculty id is only
    // used further down, after the ownership checks).
    const [snap, facultyMemberId] = await Promise.all([ref.get(), resolveSlotOwnerId(db, session.collegeId, session.uid)]);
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
    if (await isOnFullDayLeave(db, session.collegeId, session.uid, existing.date)) {
      return NextResponse.json({ error: ON_LEAVE_POSTING_MESSAGE, code: "ON_LEAVE" }, { status: 403 });
    }

    // A period they asked a colleague to take, not answered yet (lib/classAdjustments/pendingSent.ts).
    const waiting = pendingSentFor(await loadPendingSent(db, session.collegeId, facultyMemberId, existing.date), existing.periodNumber ?? 0, { assignmentIds: [existing.assignmentId] });
    if (waiting) return NextResponse.json({ error: pendingSentMessage(waiting), code: "ADJUSTMENT_PENDING" }, { status: 409 });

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
    // (Supporting staff have no faculty check-in to judge.)
    if (!(viaAllocation && existing.date < istDateKey(new Date())) && session.role !== "COLLEGE_STAFF") {
      const gate = await checkMarkGate(db, session.collegeId, { uid: session.uid, role: session.role }, existing.date,
        viaLate ? "LATE" : offline ? "OFFLINE" : "LIVE", windowCheck.ok ? { startTime: windowCheck.startTime } : null);
      if (!gate.ok) return NextResponse.json({ error: gate.message, code: gate.code }, { status: 403 });
    }
    // A lab's faculty take it on their own dates (set by the section's faculty incharge).
    if (!viaAllocation && !existing.substituteForFacultyId && !existing.classAdjustment && existing.sectionId && !isCrt) {
      const windows = await loadLabWindows(db, session.collegeId, [{ sectionId: existing.sectionId, subjectId: existing.subjectId }]);
      if (!facultyActiveOn(windows, existing.sectionId, existing.subjectId, facultyMemberId, existing.date)) {
        return NextResponse.json({ error: LAB_NOT_YOURS_MESSAGE }, { status: 403 });
      }
    }

    if (body.entries !== undefined && !Array.isArray(body.entries)) {
      return NextResponse.json({ error: "entries must be a list" }, { status: 400 });
    }
    if (body.classNotes !== undefined && (typeof body.classNotes !== "string" || body.classNotes.length > MAX_CLASS_NOTES)) {
      return NextResponse.json({ error: `classNotes must be text of at most ${MAX_CLASS_NOTES} characters` }, { status: 400 });
    }
    // Unit Covered is optional: absent = the session keeps whatever it has (nothing here is ever required).
    const unitsCovered = cleanUnitsCovered(body.unitsCovered);
    if (unitsCovered.error) return NextResponse.json({ error: unitsCovered.error }, { status: 400 });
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
      if (unitsCovered.value && unitsCovered.value.length > 0) update.unitsCovered = unitsCovered.value;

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
          // A CRT period (over a subject or in an empty period) has no topic to record: it is just "CRT".
          if (!fresh.attendanceOnly && !fresh.counselling && !fresh.crt) {
            return { error: { message: "Record of the Class Work is required before submitting attendance", status: 400 } };
          }
          update.classNotes = fresh.crt ? "CRT" : fresh.counselling ? "Counselling" : `Attendance only - substitute: ${fresh.facultyName || "covering faculty"}`;
        }
        update.status = "SUBMITTED";
        update.submittedAt = now;
        // Marked offline (the phone's queue): keep the phone's time beside when it arrived - shown to the HOD.
        if (offline && !fresh.markedOffline) update.markedOffline = offlineStamp(offline, now);
        // Late Marking: when it was finally submitted (the HOD is told below).
        if (viaLate && fresh.lateMark) update.lateMark = { ...fresh.lateMark, submittedAt: now.toISOString() };
      }

      // CRT: when the item says CRT counts for the subject, the marks are copied onto the SUBJECT's session in this
      // same commit (lib/crt/mirror.ts). Every read happens before the first write.
      let mirror: { ref: FirebaseFirestore.DocumentReference; doc: ReturnType<typeof buildMirrorSession> & { crtOwn?: boolean } } | null = null;
      if (body.submit && isCrt) {
        const assignments = collegeRef.collection("teachingAssignments");
        const crtAssignment = (await tx.get(assignments.doc(fresh.assignmentId))).data() as TeachingAssignment | undefined;
        const hostId = crtAssignment?.hostAssignmentId;
        let why: string | undefined = "The subject for this period could not be found; CRT is recorded on its own.";
        if (crtAssignment && !hostId) {
          const ownId = crtOwnSessionId(fresh.sectionId ?? "", fresh.date, Number(fresh.periodNumber));
          const counted = await tx.get(collegeRef.collection("studentAttendance").doc(ownId));
          if (counted.exists && counted.get("status") === "SUBMITTED" && counted.get("assignmentId") !== fresh.assignmentId) {
            why = `CRT for this period was already marked by ${String(counted.get("facultyName") ?? "a colleague")}, so it is recorded on its own here.`;
          } else {
          // CRT in an empty period (no subject under it) is a real class of its own: the marks count for the students
          // under the subject "CRT" - held and attended once, on a session the reports read (same id as the CRT session).
          mirror = {
            ref: collegeRef.collection("studentAttendance").doc(ownId),
            doc: {
              ...buildMirrorSession({
                crtSessionId: id, crt: { ...fresh, entries }, hostAssignmentId: fresh.assignmentId,
                host: { subjectId: fresh.subjectId, subjectName: fresh.subjectName, subjectCode: fresh.subjectCode, facultyName: fresh.facultyName },
                hostFacultyUid: session.uid, crtMarkerName: fresh.facultyName, now,
              }),
              crtOwn: true,
            },
          };
          }
        } else if (hostId) {
          const hostRef = collegeRef.collection("studentAttendance").doc(`${hostId}_${fresh.date}_${fresh.periodNumber}`);
          const [hostAssignSnap, hostSessionSnap] = await Promise.all([tx.get(assignments.doc(hostId)), tx.get(hostRef)]);
          const hostAssign = hostAssignSnap.exists ? (hostAssignSnap.data() as TeachingAssignment) : null;
          const decision = decideMirror(crtAssignment?.countsForSubject !== false, hostAssign, hostSessionSnap.exists ? (hostSessionSnap.data() as StudentAttendanceSession) : null);
          why = decision.why;
          if (decision.mirror && hostAssign) {
            const facSnap = await tx.get(collegeRef.collection("facultyMembers").doc(hostAssign.facultyId));
            const hostUid = (facSnap.data() as { userUid?: string } | undefined)?.userUid;
            if (hostUid) {
              mirror = { ref: hostRef, doc: buildMirrorSession({ crtSessionId: id, crt: { ...fresh, entries }, hostAssignmentId: hostId, host: hostAssign, hostFacultyUid: hostUid, crtMarkerName: fresh.facultyName, now }) };
            } else why = "The subject faculty has no login, so CRT is recorded on its own.";
          }
        }
        if (mirror) update.mirrorsToAssignmentId = hostId ?? fresh.assignmentId; else update.mirrorNote = why ?? "CRT is recorded on its own.";
      }

      tx.update(ref, update);
      if (mirror) {
        tx.set(mirror.ref, mirror.doc);
        // The subject's period counts from now: the same tally write a faculty submit makes.
        applyTallyDeltaInTx(tx, db, session.collegeId, null, mirror.doc as unknown as Parameters<typeof applyTallyDeltaInTx>[4]);
      }
      // Keep the student dashboard's tally exact in the same commit: a submit is
      // the moment this period starts to count. (A CRT session itself never counts.)
      if (body.submit && !isCrt) {
        applyTallyDeltaInTx(tx, db, session.collegeId, fresh, { ...fresh, entries, status: "SUBMITTED" });
      }
      return { merged: update, fresh };
    });

    if ("error" in result) {
      return NextResponse.json({ error: result.error.message }, { status: result.error.status });
    }
    const update = result.merged;
    Object.assign(existing, result.fresh);
    // A submit makes the period count (a late mark is for an earlier day): the Students overview keeps the days before today.
    // (A CRT submit can also copy the marks onto the subject's own period, so it is covered too.)
    if (body.submit) expireAttendanceHistory(session.collegeId, [existing.date]);
    // A class of an earlier day saved / submitted: the person's stored Missed Classes are dropped (lateMarkServer).
    if (existing.date < istDateKey(new Date())) await dropLateMarkCache(session.collegeId, session.uid);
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
