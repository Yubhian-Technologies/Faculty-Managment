export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { notify } from "@/lib/notify";
import { getHodDepartmentScope, getDepartmentTreeNames, canHodManageFacultyDepartment, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { isTimetableInchargeForDepartment } from "@/lib/departments/timetableIncharge";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { isFacultyAvailable, type SubjectType } from "@/types";
import { officeOnlyBlock } from "@/lib/faculty/officeOnly";
import { createAssignmentWithSlots } from "@/lib/teaching/createAssignment";
import { loadDepartmentIndex, stampDepartmentIds } from "@/lib/departments/stampIds";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { replaceAssignmentFaculty } from "@/lib/teaching/replaceFaculty";
import { allocationFields, facultyNamesText, requestAllocations } from "@/lib/teaching/requestAllocations";
import { matchesCurrentSemester, resolveCurrentSemester, resolveRequestedSemester, loadEffectiveTiming } from "@/lib/college/semester";
import {
  expandDeclaredBusy, loadUserRole, notifyLendRecipients, requesterRequestsLink, requesterTimetableLink,
} from "@/lib/timetable/declaredBusy";
import type { DayOfWeek, FacultyAssignmentRequest, TimetableDraft, TimetableSlot } from "@/types";

const VALID_DAYS = new Set<DayOfWeek>(["MON", "TUE", "WED", "THU", "FRI", "SAT"]);

// Fulfills (allocate) or declines an incoming faculty-assignment request -
// the target department's HOD (or someone who edits that department, e.g.
// its own parent HOD), or a Timetable Incharge for ANY course-year in that
// department (see TimetableIncharge in src/types/core.ts - fulfilling isn't
// tied to one specific course-year, it's "does this department have anyone
// free"), may act on it. Allocating creates the actual TeachingAssignment
// record directly, filed under the *requesting* section's own department
// (matching how a normal direct assignment is filed). The lending side never
// places periods on the requester's timetable themselves - they only declare
// (via set_busy_periods) when the allocated faculty is already busy with
// their own department's classes; the requester places the subject on their
// own Timetable page via the usual "Add a subject" flow, which is blocked
// from those declared-busy cells the same way a real double-booking is (see
// busyPeriods merging into busyFaculty in src/lib/timetable/loadContext.ts).
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireCollegeMember("HOD", "PANEL_MEMBER", "COLLEGE_STAFF");
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      action?: "allocate" | "reallocate" | "decline" | "notify_timetable_updated" | "set_busy_periods" | "reopen_busy_periods";
      facultyId?: string;
      fromFacultyId?: string;
      facultyName?: string;
      declineReason?: string;
      busyPeriods?: { day?: string; period?: number; year?: number }[];
    };

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const reqRef = collegeRef.collection("facultyAssignmentRequests").doc(id);
    const reqSnap = await reqRef.get();
    if (!reqSnap.exists) return NextResponse.json({ error: "Request not found. It may have been withdrawn or deleted." }, { status: 404 });
    const reqData = reqSnap.data() as FacultyAssignmentRequest;

    // Full scope (not narrowed to "Working as"): a request sent to any department
    // this HOD heads may be acted on from any of them.
    const scope = session.role === "HOD" ? await getHodDepartmentScope(db, session.collegeId, session.uid, { activeOnly: false }) : null;
    if (scope) {
      // Own department/sub-departments only, not managed branches (see
      // ownDepartmentNames doc) - matches the GET route's incoming-list
      // filter, so a request that isn't listed here can't be acted on either.
      // Names the request's actual target department in the error - the most
      // common cause is the "Working As" switcher having moved to a
      // different department since the (now-stale) request list was loaded,
      // not a real permissions gap, and that's invisible without saying so.
      if (!facultyManageableDepartmentNames(scope).includes(reqData.targetDepartmentName)) {
        return NextResponse.json(
          { error: `This request was sent to ${reqData.targetDepartmentName}, not ${scope.departmentName || "your department"} - switch "Working As" and reload if you meant to act on it` },
          { status: 403 },
        );
      }
    } else {
      const ok = await isTimetableInchargeForDepartment(db, session.collegeId, session.uid, reqData.targetDepartmentName);
      if (!ok) {
        return NextResponse.json({ error: `This request was sent to ${reqData.targetDepartmentName}, not a department you're Timetable Incharge for` }, { status: 403 });
      }
    }

    const now = new Date();

    // The lending side's declaration of when the allocated faculty is
    // already busy (their own department's classes), expressed in the
    // REQUESTING section's own period numbering - see the doc-comment on
    // FacultyAssignmentRequest.busyPeriods. Always a full replace (same
    // convention as course-year-timings' semesters list), so removing an
    // entry client-side is just resubmitting the trimmed array.
    if (body.action === "set_busy_periods") {
      if (reqData.status !== "ALLOCATED") {
        return NextResponse.json({ error: "This request hasn't been allocated yet" }, { status: 409 });
      }
      // Busy periods belong to ONE allocated faculty (a request can have several);
      // without a facultyId it is the first, as it was when only one was possible.
      const allAllocations = requestAllocations(reqData);
      const targetIndex = body.facultyId ? allAllocations.findIndex((a) => a.facultyId === body.facultyId) : 0;
      if (targetIndex < 0) {
        return NextResponse.json({ error: "That faculty is not allocated to this request" }, { status: 404 });
      }
      const target = allAllocations[targetIndex];
      // Closed = view-only until the lending side clicks Edit (reopen below).
      if (reqData.busyClosed) {
        return NextResponse.json({ error: "Busy periods are closed - click Edit to change them" }, { status: 409 });
      }
      const raw = body.busyPeriods ?? [];
      if (raw.length > 100) {
        return NextResponse.json({ error: "Too many busy periods" }, { status: 400 });
      }
      const busyPeriods: { day: DayOfWeek; period: number; year?: number }[] = [];
      for (const bp of raw) {
        if (!bp.day || !VALID_DAYS.has(bp.day as DayOfWeek)) {
          return NextResponse.json({ error: `Invalid day: ${bp.day}` }, { status: 400 });
        }
        if (!Number.isInteger(bp.period) || (bp.period as number) < 1) {
          return NextResponse.json({ error: "Each period must be a positive number" }, { status: 400 });
        }
        if (bp.year != null && (!Number.isInteger(bp.year) || bp.year < 1 || bp.year > 10)) {
          return NextResponse.json({ error: `Invalid year: ${bp.year}` }, { status: 400 });
        }
        busyPeriods.push({
          day: bp.day as DayOfWeek, period: bp.period as number, ...(bp.year != null ? { year: bp.year } : {}),
        });
      }
      // De-dupe by day+period+year - a re-added entry shouldn't double up, but
      // the same period number in two different years is two different hours.
      const busyKey = (bp: { day: string; period: number; year?: number }) => `${bp.day}:${bp.period}:${bp.year ?? ""}`;
      const deduped = Array.from(new Map(busyPeriods.map((bp) => [busyKey(bp), bp])).values());
      const previousKeys = new Set((target.busyPeriods ?? []).map(busyKey));
      const added = deduped.filter((bp) => !previousKeys.has(busyKey(bp)));
      const nextAllocations = allAllocations.map((a, i) => (i === targetIndex ? { ...a, busyPeriods: deduped } : a));
      await reqRef.update({ ...allocationFields(nextAllocations), updatedAt: now });

      // Newly busy cells never re-validate what the requester already placed -
      // surface any that now clash with their draft or live timetable, so they
      // aren't left with a placement that silently breaks the lender's
      // declaration (publish would reject it much later).
      const conflicts: string[] = [];
      if (added.length > 0 && target.facultyId) {
        const timingSnaps = await Promise.all(
          Array.from(new Set([Number(reqData.year), ...added.map((bp) => bp.year).filter((y): y is number => y != null)])).map(async (y) => {
            return [y, await loadEffectiveTiming(db, session.collegeId, reqData.courseId, y)] as const;
          }),
        );
        const timings = new Map(timingSnaps);
        const sectionTiming = timings.get(Number(reqData.year)) ?? null;
        const newCells = expandDeclaredBusy(added, Number(reqData.year), sectionTiming, (y) => timings.get(y) ?? null);
        const currentSemester = resolveCurrentSemester(sectionTiming);
        const hit = new Set<string>();

        const [slotsSnap, draftsSnap] = await Promise.all([
          collegeRef.collection("timetableSlots").where("sectionId", "==", reqData.sectionId).get(),
          collegeRef.collection("timetableDrafts").where("sectionId", "==", reqData.sectionId).get(),
        ]);
        for (const d of slotsSnap.docs) {
          const sl = d.data() as TimetableSlot;
          if (sl.facultyId !== target.facultyId || !matchesCurrentSemester(sl.semester, currentSemester)) continue;
          if (newCells.has(`${sl.day}:${sl.periodNumber}`)) hit.add(`${sl.day}:${sl.periodNumber}`);
        }
        for (const d of draftsSnap.docs) {
          const draft = d.data() as TimetableDraft;
          if (!matchesCurrentSemester(draft.semester ?? null, currentSemester)) continue;
          for (const sl of draft.slots ?? []) {
            if (sl.facultyId !== target.facultyId) continue;
            if (newCells.has(`${sl.day}:${sl.periodNumber}`)) hit.add(`${sl.day}:${sl.periodNumber}`);
          }
        }
        for (const cell of hit) {
          const [day, period] = cell.split(":");
          conflicts.push(`${day} P${period}`);
        }
        if (conflicts.length > 0) {
          const role = await loadUserRole(db, session.collegeId, reqData.requestedBy);
          await notify(
            db, session.collegeId, reqData.requestedBy, "FACULTY_ASSIGNMENT_ALLOCATED",
            "Busy period clashes with your timetable",
            `${reqData.targetDepartmentName} marked ${target.facultyName || "the allocated faculty"} busy at ${conflicts.join(", ")}, where ${reqData.subjectName} (Section ${reqData.sectionName}) is already placed - move it before publishing`,
            requesterTimetableLink(role, reqData),
          );
        }
      }
      return NextResponse.json({ ok: true, busyPeriods: deduped, conflicts });
    }

    // Edit after close: reopens the busy-periods step so the lender can change
    // what they declared, then Notify & close again. Nothing is notified here.
    if (body.action === "reopen_busy_periods") {
      if (reqData.status !== "ALLOCATED") {
        return NextResponse.json({ error: "This request hasn't been allocated yet" }, { status: 409 });
      }
      await reqRef.update({ busyClosed: false, updatedAt: now });
      return NextResponse.json({ ok: true });
    }

    // Fired once the lending side considers this lend "ready" - whether or
    // not they declared any busy periods (none can legitimately mean "fully
    // free") - so the requesting department knows they can go place the
    // subject on their own Timetable page.
    if (body.action === "notify_timetable_updated") {
      if (reqData.status !== "ALLOCATED") {
        return NextResponse.json({ error: "This request hasn't been allocated yet" }, { status: 409 });
      }
      // A second close (after an Edit) tells the requester the periods changed.
      // ONE close covers every faculty allocated to this request, and is the
      // moment the requester is allowed to place any of them.
      const isUpdate = reqData.busyClosedAt != null;
      const names = facultyNamesText(requestAllocations(reqData));
      await reqRef.update({ busyClosed: true, busyClosedAt: now, updatedAt: now });
      await notifyLendRecipients(
        db, session.collegeId, reqData, "FACULTY_ASSIGNMENT_ALLOCATED",
        isUpdate ? "Busy periods updated" : "Ready to schedule",
        isUpdate
          ? `${reqData.targetDepartmentName} updated the busy periods of ${names} for ${reqData.subjectName} (Section ${reqData.sectionName}) - check your Timetable page`
          : `${reqData.targetDepartmentName} shared the busy periods of ${names} for ${reqData.subjectName} (Section ${reqData.sectionName}) - you can now place it on your Timetable page`,
      );
      return NextResponse.json({ ok: true });
    }

    // A request takes its FIRST faculty while PENDING; further faculty can be added
    // while it is ALLOCATED and the lender hasn't closed it (Notify & close, or Edit
    // to reopen). "decline" is only for a request nobody has been allocated to yet.
    const addingAnother = body.action === "allocate" && reqData.status === "ALLOCATED";
    const isReplace = !!reqData.replaceAssignmentId;
    if (addingAnother && isReplace) {
      return NextResponse.json({ error: "This request replaces one faculty member, so it takes only one." }, { status: 409 });
    }
    if (addingAnother && reqData.busyClosed) {
      return NextResponse.json({ error: "This request is closed - click Edit to add another faculty" }, { status: 409 });
    }
    if (body.action === "reallocate") {
      if (reqData.status !== "ALLOCATED" || requestAllocations(reqData).length === 0) {
        return NextResponse.json({ error: "Only an allocated request can change its faculty member" }, { status: 409 });
      }
    } else if (reqData.status !== "PENDING" && !addingAnother) {
      return NextResponse.json({ error: "This request has already been handled" }, { status: 409 });
    }

    const requesterRole = await loadUserRole(db, session.collegeId, reqData.requestedBy);
    if (body.action === "decline") {
      await reqRef.update({ status: "DECLINED", declineReason: body.declineReason ?? "", updatedAt: now });
      await notify(
        db, session.collegeId, reqData.requestedBy, "FACULTY_ASSIGNMENT_DECLINED",
        "Faculty allocation request declined",
        `${reqData.targetDepartmentName} is unable to allocate a faculty member for ${reqData.subjectName} (Section ${reqData.sectionName})`,
        requesterRequestsLink(requesterRole)
      );
      return NextResponse.json({ ok: true });
    }

    // Accepting a Replace Faculty request without picking anyone = the faculty the requester named.
    const facultyId = body.facultyId || (body.action === "allocate" && isReplace ? reqData.proposedFacultyId : undefined);
    if ((body.action !== "allocate" && body.action !== "reallocate") || !facultyId) {
      return NextResponse.json({ error: "Select the faculty member." }, { status: 400 });
    }

    const facultySnap = await collegeRef.collection("facultyMembers").doc(facultyId).get();
    if (!facultySnap.exists) return NextResponse.json({ error: "Faculty record not found. It may have been deleted." }, { status: 404 });
    const faculty = facultySnap.data() as { legalName?: string; department?: string; status?: string };
    const allocatedName = facultyDisplayName(faculty);
    // Defense-in-depth: block Office-Only and unavailable faculty across allocate/reallocate/replace.
    const officeOnly = await officeOnlyBlock(db, session.collegeId, { facultyId });
    if (officeOnly) {
      return NextResponse.json({ error: officeOnly, code: "OFFICE_ONLY" }, { status: 409 });
    }
    if (!isFacultyAvailable(faculty.status)) {
      return NextResponse.json({ error: "That faculty member is not currently available for teaching assignments" }, { status: 409 });
    }
    // An Incharge (no HOD scope tree) may only offer up faculty from the
    // exact department the request targeted - an HOD may also reach into a
    // sub-department's own faculty, same as before.
    // The Incharge's own picker (faculty GET, includeParent) also offers the
    // target department's PARENT roster - a sub-department's faculty mostly
    // sit there - so allocation accepts the same set, like the Sub-HOD can.
    let inchargeDepartments = [reqData.targetDepartmentName];
    if (!scope) {
      const deptSnap = await collegeRef.collection("departments").where("name", "==", reqData.targetDepartmentName).limit(1).get();
      const parentId = (deptSnap.docs[0]?.data() as { parentDepartmentId?: string } | undefined)?.parentDepartmentId;
      if (parentId) {
        const parentName = (await collegeRef.collection("departments").doc(parentId).get()).data()?.name as string | undefined;
        if (parentName) inchargeDepartments = [...inchargeDepartments, parentName];
      }
    }
    // An HOD lends from the department the request was SENT TO (plus its
    // sub-departments, e.g. every Basic Science branch) - never from another
    // department they also head: an IT request to CSBS is filled from CSBS only.
    let hodTreeNames: string[] = [];
    if (scope) {
      hodTreeNames = (await getDepartmentTreeNames(db, session.collegeId, reqData.targetDepartmentName))
        .filter((n) => canHodManageFacultyDepartment(scope, n));
    }
    const facultyInScope = scope
      ? hodTreeNames.includes(faculty.department ?? "")
      : inchargeDepartments.includes(faculty.department ?? "");
    if (!facultyInScope) {
      return NextResponse.json({ error: "That faculty member isn't in your department" }, { status: 403 });
    }

    const courseSnap = await collegeRef.collection("courses").doc(reqData.courseId).get();
    const course = courseSnap.data() as { departmentId?: string } | undefined;

    if (requestAllocations(reqData).some((a) => a.facultyId === facultyId)) {
      return NextResponse.json({ error: "This faculty is already allocated to this request" }, { status: 409 });
    }
    const writer = { uid: session.uid, name: session.email || session.role };

    if (!isReplace && reqData.courseId && reqData.year != null) {
      const semCheck = await resolveRequestedSemester(db, session.collegeId, reqData.courseId, reqData.year, reqData.timetableSemester ?? null, now, { forWrite: true });
      if (!semCheck.ok) {
        return NextResponse.json({ error: semCheck.error }, { status: 409 });
      }
    }

    // Accepting a Replace Faculty request: the SAME assignment moves to this faculty (timetable, attendance, marks -
    // replaceAssignmentFaculty), and the request closes with it. Nothing new is created.
    if (isReplace && body.action === "allocate") {
      const assignmentId = reqData.replaceAssignmentId as string;
      const result = await replaceAssignmentFaculty({
        db, collegeId: session.collegeId, assignmentId, newFacultyId: facultyId, writer,
        reason: reqData.reason ? `${reqData.reason} (request from ${reqData.requestedByName})` : `Request from ${reqData.requestedByName}`,
        via: {
          requestId: id,
          apply: (r, allocations) => (r.status !== "PENDING"
            ? "This request has already been handled."
            // The periods are already on the timetable, so there is no busy-periods step to close.
            : { status: "ALLOCATED", allocatedBy: session.uid, ...allocationFields(allocations), busyClosed: true, busyClosedAt: now }),
        },
      });
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

      await collegeRef.collection("auditLogs").add({
        collegeId: session.collegeId,
        action: "TEACHING_ASSIGNMENT_FACULTY_REPLACED",
        performedBy: session.uid,
        performedByName: writer.name,
        targetId: assignmentId,
        details: {
          requestId: id, fromFacultyId: result.fromFacultyId, fromFacultyName: result.fromFacultyName,
          toFacultyId: facultyId, toFacultyName: result.toFacultyName, subjectName: reqData.subjectName,
          sectionName: reqData.sectionName, lendingDepartment: reqData.targetDepartmentName, slotCount: result.slotCount,
        },
        timestamp: now,
      });
      const what = `${reqData.subjectName} (Section ${reqData.sectionName})`;
      await notify(
        db, session.collegeId, reqData.requestedBy, "FACULTY_ASSIGNMENT_ALLOCATED", "Faculty replaced",
        `${reqData.targetDepartmentName} accepted: ${result.toFacultyName} now teaches ${what} in place of ${result.fromFacultyName}.`
          + (result.overlaps.length > 0 ? ` They also have a class at the same period number on ${result.overlaps.join(", ")} - check it is not a clash.` : ""),
        requesterRequestsLink(requesterRole),
      );
      if (result.newUid) await notify(db, session.collegeId, result.newUid, "TEACHING_ASSIGNMENT_REPLACED", "You now teach a subject", `You are now the faculty for ${what}, in place of ${result.fromFacultyName}. Its timetable, attendance and marks are now under you.`);
      if (result.oldUid) await notify(db, session.collegeId, result.oldUid, "TEACHING_ASSIGNMENT_REPLACED", "Teaching assignment changed", `${result.toFacultyName} now teaches ${what}. Its timetable, attendance and marks moved to them.`);
      return NextResponse.json({ ok: true, teachingAssignmentId: assignmentId, overlaps: result.overlaps, movedSessions: result.movedSessions });
    }

    if (body.action === "reallocate") {
      // Swaps ONE allocated faculty member (oldFacultyId) for the new one: the
      // same teaching assignment moves to the new faculty with everything on it
      // (replaceAssignmentFaculty - timetable, attendance, marks), so the
      // timetable and both sides' views stay in step. Busy periods declared for
      // the old faculty don't carry over.
      const current = requestAllocations(reqData);
      const oldFacultyId = body.fromFacultyId ?? "";
      const target = current.find((a) => a.facultyId === oldFacultyId);
      if (!target || !target.teachingAssignmentId) {
        return NextResponse.json({ error: "Pick which allocated faculty member to change" }, { status: 400 });
      }
      const slotSnaps = await collegeRef.collection("timetableSlots").where("assignmentId", "==", target.teachingAssignmentId).get();
      const newFacultySlots = await collegeRef.collection("timetableSlots").where("facultyId", "==", facultyId).get();
      const busyKeys = new Set(
        newFacultySlots.docs
          .filter((d) => d.data().assignmentId !== target.teachingAssignmentId)
          .map((d) => { const s = d.data() as { day: string; periodNumber: number; year?: number }; return `${s.day}|${s.periodNumber}|${s.year ?? ""}`; })
      );
      const clash = slotSnaps.docs.find((d) => {
        const s = d.data() as { day: string; periodNumber: number; year?: number };
        return busyKeys.has(`${s.day}|${s.periodNumber}|${s.year ?? ""}`);
      });
      if (clash) {
        return NextResponse.json({ error: "That faculty member already has a class in one of this subject's periods" }, { status: 409 });
      }
      const taId = target.teachingAssignmentId;
      const result = await replaceAssignmentFaculty({
        db, collegeId: session.collegeId, assignmentId: taId, newFacultyId: facultyId, writer,
        reason: `Changed by ${reqData.targetDepartmentName}`,
        via: {
          requestId: id,
          apply: (r, allocations) => (r.status !== "ALLOCATED"
            ? "Only an allocated request can change its faculty member"
            : allocationFields(allocations.map((a) => (a.teachingAssignmentId === taId ? { ...a, busyPeriods: [], allocatedBy: session.uid } : a)))),
        },
      });
      if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
      const newName = result.toFacultyName;
      await collegeRef.collection("auditLogs").add({
        collegeId: session.collegeId,
        action: "FACULTY_ASSIGNMENT_REALLOCATED",
        performedBy: session.uid,
        performedByName: session.role,
        targetId: id,
        details: { subjectName: reqData.subjectName, sectionName: reqData.sectionName, from: target.facultyName, to: newName },
        timestamp: now,
      });
      await notify(
        db, session.collegeId, reqData.requestedBy, "FACULTY_ASSIGNMENT_ALLOCATED",
        "Faculty for your requested subject changed",
        `${reqData.targetDepartmentName} changed ${target.facultyName || "the faculty member"} to ${newName || "a new faculty member"} for ${reqData.subjectName} (Section ${reqData.sectionName})`,
        requesterRequestsLink(requesterRole)
      );
      return NextResponse.json({ ok: true, teachingAssignmentId: target.teachingAssignmentId });
    }

    const allocatedAs = allocatedName || body.facultyName || "";
    const [subjectSnap, deptIndex, currentAcademicYear] = await Promise.all([
      collegeRef.collection("subjects").doc(reqData.subjectId).get(),
      loadDepartmentIndex(db, session.collegeId),
      resolveCollegeAcademicYear(db, session.collegeId),
    ]);
    const subjectData = subjectSnap.data() as {
      type?: SubjectType; shortCode?: string; isCustom?: boolean; isNonTeachingLoad?: boolean; excludeFromResume?: boolean;
    } | undefined;
    const timetableSemester = reqData.timetableSemester ?? null;
    const assignmentDoc = stampDepartmentIds({
      collegeId: session.collegeId,
      facultyId,
      facultyName: allocatedAs,
      department: reqData.requestingDepartment,
      departmentId: course?.departmentId ?? "",
      courseId: reqData.courseId,
      courseName: reqData.courseName,
      year: reqData.year,
      sectionId: reqData.sectionId,
      sectionName: reqData.sectionName,
      subjectId: reqData.subjectId,
      subjectName: reqData.subjectName,
      subjectCode: reqData.subjectCode,
      ...(subjectData?.shortCode ? { shortCode: subjectData.shortCode } : {}),
      ...(subjectData?.type ? { subjectType: subjectData.type } : {}),
      ...(subjectData?.isCustom || subjectData?.type === "NON_TEACHING" || subjectData?.isNonTeachingLoad || subjectData?.excludeFromResume
        ? { excludeFromResume: true }
        : {}),
      ...(subjectData?.type === "NON_TEACHING" || subjectData?.isNonTeachingLoad ? { isNonTeachingLoad: true } : {}),
      hoursPerWeek: reqData.hoursPerWeek,
      assignedBy: session.uid,
      assignedByName: session.role,
      createdAt: now,
      updatedAt: now,
      assignmentAcademicYear: "",
      assignmentSemester: "",
      ...(timetableSemester != null ? { timetableSemester } : {}),
    }, deptIndex);

    const created = await createAssignmentWithSlots({
      db,
      collegeId: session.collegeId,
      assignment: assignmentDoc,
      facultyId,
      facultyName: allocatedAs,
      sectionId: reqData.sectionId,
      sectionName: reqData.sectionName ?? "",
      subjectId: reqData.subjectId,
      subjectName: reqData.subjectName ?? "",
      courseId: reqData.courseId,
      year: reqData.year,
      department: reqData.requestingDepartment,
      timetableSemester,
      isPast: false,
      isLab: subjectData?.type === "PRACTICAL",
      slots: [],
      currentAcademicYear,
      writer: session.uid,
      now,
    });
    if (!created.ok) {
      return NextResponse.json({ error: created.error }, { status: 409 });
    }

    const nextAllocations = [
      ...requestAllocations(reqData),
      { facultyId, facultyName: allocatedAs, teachingAssignmentId: created.id, busyPeriods: [], allocatedBy: session.uid },
    ];
    try {
      await reqRef.update({
        status: "ALLOCATED",
        allocatedBy: reqData.allocatedBy ?? session.uid,
        ...allocationFields(nextAllocations),
        updatedAt: now,
      });
    } catch (updateErr) {
      await collegeRef.collection("teachingAssignments").doc(created.id).delete().catch(() => undefined);
      throw updateErr;
    }

    await collegeRef.collection("auditLogs").add({
      collegeId: session.collegeId,
      action: "FACULTY_ASSIGNMENT_ALLOCATED",
      performedBy: session.uid,
      performedByName: session.role,
      targetId: id,
      details: { subjectName: reqData.subjectName, sectionName: reqData.sectionName, facultyName: allocatedName },
      timestamp: now,
    });

    await notify(
      db, session.collegeId, reqData.requestedBy, "FACULTY_ASSIGNMENT_ALLOCATED",
      "Faculty allocated - waiting for the department to close",
      `${reqData.targetDepartmentName} allocated ${allocatedName || "a faculty member"} to ${reqData.subjectName} (Section ${reqData.sectionName}). You can place it on your Timetable page once they share the busy periods and notify you`,
      requesterRequestsLink(requesterRole)
    );

    return NextResponse.json({ ok: true, teachingAssignmentId: created.id, allocatedCount: nextAllocations.length });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[college/faculty-assignment-requests/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
