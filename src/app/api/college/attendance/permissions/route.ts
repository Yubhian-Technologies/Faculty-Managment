export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { collegeEndTime, collegeLateAfter } from "@/lib/attendance/attendanceTimingsServer";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { dmy } from "@/lib/utils";
import {
  cleanPermissionInput, correctionWindowStart, coveredDates, overlaps, weekdaysLabel,
  type AttendancePermission,
} from "@/lib/attendance/attendancePermission";
import { notify } from "@/lib/notify";
import { permissionsCol, readPermission, rejudgeDays } from "@/lib/attendance/attendancePermissionServer";
import { officeOnlySetOrNone } from "@/lib/faculty/officeOnly";
import {
  attendancePageFor, canGrantTo, canRequestPermission, canSeePermission, classesAfter, grantablePeople, grantScope,
  notifyApproversOfRequest,
} from "@/lib/attendance/attendancePermissionAccess";
import { UNIT_STAFF_ROLES } from "@/lib/functionalUnits/http";
import { headsPersonsUnit, unitPermissionPeople, unitRoutedUids } from "@/lib/functionalUnits/attendancePermissionUnit";
import { personEndTime, personLateAfter } from "@/lib/functionalUnits/attendanceSettings";
import { resolveUnitRoute } from "@/lib/functionalUnits/leaveRoute";
import { UnitError } from "@/lib/functionalUnits/rules";

// Attendance Permissions: HOD / Principal gives one directly, or Faculty / HOD requests and the approver accepts,
// rejects, or modifies & accepts.
// GET            -> { permissions, people, settings } (HOD / Principal / VP: incoming requests & active permissions)
// GET ?mine=1    -> { permissions, requests, canRequest, settings } (caller's own active permissions & request history)
// GET ?settings=1 -> { settings }
// GET ?people=1   -> { people } (whom the caller may give a permission to)
// GET ?unit=<id>  -> the same for a Functional Unit's head: only that unit's members (lib/functionalUnits/attendancePermissionUnit.ts)
// POST { from, to, weekdays, checkInBy?, checkOutFrom?, reason, dryRun? }
//   -> dryRun: { classesAfter: { [uid]: [...] } } (nothing written) | { permission, created: 1 }
//   With `uid` of another person (HOD / Principal / VP): given by the caller, in force at once.

const SELF_ROLES = ["PANEL_MEMBER", "SPECIAL_FACULTY", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES] as const;
// Anyone who can head a Functional Unit gives / edits their members' permissions (headsPersonsUnit decides).
const MEMBER_ROLES = [...new Set<string>([...SELF_ROLES, "SPECIAL_FACULTY", ...UNIT_STAFF_ROLES])];

function fail(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof UnitError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET(request: Request) {
  try {
    const db = getAdminDb();
    if (new URL(request.url).searchParams.get("mine") === "1") {
      const session = await requireCollegeMember(...SELF_ROLES);
      const today = istDateKey(new Date());
      const [snap, lateAfter, endTime, userSnap] = await Promise.all([
        permissionsCol(db, session.collegeId).where("uid", "==", session.uid).get(),
        collegeLateAfter(db, session.collegeId),
        collegeEndTime(db, session.collegeId),
        db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get(),
      ]);
      const user = userSnap.data() as { seatRoles?: string[] } | undefined;
      const requests = snap.docs
        .map((d) => readPermission(d.id, d.data()))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      const permissions = requests
        .filter((p) => p.status === "ACTIVE" && p.to >= today)
        .sort((a, b) => a.from.localeCompare(b.from));
      const canRequest = canRequestPermission({ role: session.role, seatRoles: user?.seatRoles });
      return NextResponse.json({
        permissions,
        requests,
        canRequest,
        settings: { lateAfter, endTime, today, windowStart: today },
      });
    }
    const unitId = new URL(request.url).searchParams.get("unit");
    if (unitId) {
      // A unit head: the unit's own members, every one editable by them.
      const session = await requireCollegeMember(...MEMBER_ROLES);
      const today = istDateKey(new Date());
      const people = await unitPermissionPeople(db, session, unitId);
      // Every member is judged on the unit's timings, so any member's cut-off is the unit's.
      const settingsOf = async () => {
        const first = people[0]?.uid;
        const [lateAfter, endTime] = first
          ? await Promise.all([personLateAfter(db, session.collegeId, first), personEndTime(db, session.collegeId, first)])
          : await Promise.all([collegeLateAfter(db, session.collegeId), collegeEndTime(db, session.collegeId)]);
        return { lateAfter, endTime, today, windowStart: correctionWindowStart(today), timingsOf: "UNIT" as const };
      };
      if (new URL(request.url).searchParams.get("settings") === "1") return NextResponse.json({ settings: await settingsOf() });
      if (new URL(request.url).searchParams.get("people") === "1") return NextResponse.json({ people });
      const uids = new Set(people.map((p) => p.uid));
      const [snap, settings] = await Promise.all([permissionsCol(db, session.collegeId).get(), settingsOf()]);
      const permissions = snap.docs.map((d) => readPermission(d.id, d.data()))
        .filter((p) => uids.has(p.uid))
        .map((p) => ({ ...p, canEdit: true }))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
      return NextResponse.json({ permissions, people: [], settings });
    }
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    if (new URL(request.url).searchParams.get("settings") === "1") {
      const today = istDateKey(new Date());
      const [lateAfter, endTime] = await Promise.all([collegeLateAfter(db, session.collegeId), collegeEndTime(db, session.collegeId)]);
      return NextResponse.json({ settings: { lateAfter, endTime, today, windowStart: correctionWindowStart(today) } });
    }
    const scope = await grantScope(db, session.collegeId, session);
    if (new URL(request.url).searchParams.get("people") === "1") {
      const people = await grantablePeople(db, session.collegeId, session, scope);
      if (session.role !== "HOD") return NextResponse.json({ people });
      // A faculty member lent to a Functional Unit: their unit head gives it, not the HOD.
      const lent = await unitRoutedUids(db, session.collegeId, people.map((p) => p.uid));
      return NextResponse.json({ people: people.filter((p) => !lent.has(p.uid)) });
    }
    const [snap, lateAfter, endTime, officeOnly] = await Promise.all([
      permissionsCol(db, session.collegeId).get(),
      collegeLateAfter(db, session.collegeId),
      collegeEndTime(db, session.collegeId),
      session.role === "HOD" ? officeOnlySetOrNone(db, session.collegeId) : Promise.resolve(null),
    ]);
    const seen = snap.docs.map((d) => readPermission(d.id, d.data()))
      .filter((p) => canSeePermission(session, scope, p, officeOnly?.uids));
    // The HOD only views a lent member's (their unit head decides); the Principal / VP keep the override.
    const lent = session.role === "HOD" ? await unitRoutedUids(db, session.collegeId, seen.filter((p) => p.status === "ACTIVE" || p.status === "PENDING").map((p) => p.uid)) : new Set<string>();
    const permissions = seen
      .map((p) => ({ ...p, canEdit: canGrantTo(session, scope, p, officeOnly?.uids) && !lent.has(p.uid), ...(lent.has(p.uid) ? { withUnitHead: true } : {}) }))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const today = istDateKey(new Date());
    return NextResponse.json({ permissions, people: [], settings: { lateAfter, endTime, today, windowStart: correctionWindowStart(today) } });
  } catch (err) {
    return fail(err, "attendance/permissions GET");
  }
}

/** An HOD / Principal / VP gives a permission to someone they look after: in force at once, no request needed. */
/** The request's From date, for a shift timetable (anything else = today). */
const firstDay = (from: unknown) => (typeof from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : undefined);

async function give(
  db: FirebaseFirestore.Firestore,
  session: { collegeId: string; uid: string; role: string },
  uid: string,
  body: Record<string, unknown> & { dryRun?: unknown },
) {
  const refusedAccess = () => NextResponse.json({ error: "You can't give a permission to this person." }, { status: 403 });
  // A Functional Unit's head gives their members' (lib/functionalUnits/attendancePermissionUnit.ts).
  const unitHead = await headsPersonsUnit(db, session, uid);
  if (!unitHead && session.role !== "HOD" && session.role !== "PRINCIPAL" && session.role !== "VICE_PRINCIPAL") return refusedAccess();
  const college = db.collection("colleges").doc(session.collegeId);
  // The person's own cut-off / End Time (a unit member's are the unit's; on a shift, that of the first day).
  const [userSnap, scope, officeOnly, lateAfter, endTime] = await Promise.all([
    college.collection("users").doc(uid).get(),
    grantScope(db, session.collegeId, session),
    session.role === "HOD" ? officeOnlySetOrNone(db, session.collegeId) : Promise.resolve(null),
    personLateAfter(db, session.collegeId, uid, firstDay(body.from)),
    personEndTime(db, session.collegeId, uid, firstDay(body.from)),
  ]);
  const user = userSnap.data() as { name?: string; department?: string; role?: string; isActive?: boolean } | undefined;
  if (!user || user.isActive === false) return refusedAccess();
  if (!unitHead) {
    if (!canGrantTo(session, scope, { ...user, uid }, officeOnly?.uids)) return refusedAccess();
    if (session.role === "HOD") {
      const route = await resolveUnitRoute(db, session.collegeId, uid);
      if (route) return NextResponse.json({ error: `${user.name ?? "This person"} works in ${route.approverUnitName}; their unit head (${route.headName}) gives their permissions.`, code: "WITH_UNIT_HEAD" }, { status: 403 });
    }
  }

  const today = istDateKey(new Date());
  const clean = cleanPermissionInput(body, { today, lateAfter, endTime });
  if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 });
  const v = clean.value;

  const theirs = permissionsCol(db, session.collegeId).where("uid", "==", uid);
  const find = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => docs.map((d) => readPermission(d.id, d.data()))
    .find((p) => (p.status === "ACTIVE" || p.status === "PENDING") && overlaps(p, v));
  const clashed = (p: AttendancePermission) => NextResponse.json({
    error: `${user.name ?? "This person"} already has ${p.status === "PENDING" ? "a pending request" : "an active permission"} from ${dmy(p.from)} to ${dmy(p.to)} (${weekdaysLabel(p.weekdays)}). ${p.status === "PENDING" ? "Accept or modify it under Pending Requests." : "Edit that permission instead."}`,
    code: "PERMISSION_EXISTS",
  }, { status: 409 });
  const prior = find((await theirs.get()).docs);
  if (prior) return clashed(prior);

  if (body.dryRun === true) {
    const list = v.checkOutFrom
      ? await classesAfter(db, session.collegeId, uid, v.checkOutFrom, v.from, v.to, v.weekdays, today).catch(() => [])
      : [];
    return NextResponse.json({ classesAfter: list.length ? { [uid]: list } : {} });
  }

  const actor = ((await college.collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
  const now = new Date().toISOString();
  const ref = permissionsCol(db, session.collegeId).doc();
  const p: AttendancePermission = {
    id: ref.id, collegeId: session.collegeId, uid, name: user.name ?? "", department: user.department ?? "", role: user.role ?? "",
    ...v, status: "ACTIVE",
    grantedBy: session.uid, grantedByName: actor, grantedByRole: session.role,
    createdAt: now, updatedAt: now,
    history: [{ at: now, byUid: session.uid, byName: actor, action: "GRANTED" }],
  };
  const { id: _id, ...data } = p;
  void _id;
  // Same per-person lock as a request, so a request and a grant made at once cannot both land.
  const lockRef = college.collection("attendancePermissionLocks").doc(uid);
  const raced = await db.runTransaction(async (tx) => {
    await tx.get(lockRef);
    const again = find((await tx.get(theirs)).docs);
    if (again) return again;
    tx.set(ref, data);
    tx.set(lockRef, { lastRequestId: ref.id, updatedAt: now });
    return null;
  });
  if (raced) return clashed(raced);

  // Days already recorded (back to the correction window, up to today) are judged again under it.
  const rejudged = await rejudgeDays(db, session.collegeId, uid, coveredDates(p, correctionWindowStart(today), today), lateAfter);
  const what = [p.checkInBy ? `check in by ${p.checkInBy}` : "", p.checkOutFrom ? `check out from ${p.checkOutFrom}` : ""].filter(Boolean).join(" and ");
  await notify(db, session.collegeId, uid, "ATTENDANCE_PERMISSION", "Attendance Permission Given",
    `${actor || "Your HOD"} gave you permission to ${what}, ${weekdaysLabel(p.weekdays)}, ${dmy(p.from)} to ${dmy(p.to)}. Reason: ${p.reason}`,
    attendancePageFor(p.role)).catch(() => undefined);
  await writeAuditLogSafe(db, session.collegeId, {
    action: "ATTENDANCE_PERMISSION_GRANTED", performedBy: session.uid, performedByName: actor, targetId: p.id,
    details: { uid, name: p.name, from: p.from, to: p.to, weekdays: p.weekdays, checkInBy: p.checkInBy, checkOutFrom: p.checkOutFrom, reason: p.reason, daysRejudged: rejudged.changed },
  });
  return NextResponse.json({ permission: p, created: 1, rejudged }, { status: 201 });
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...MEMBER_ROLES);
    const body = (await readJsonBody(request)) as Record<string, unknown> & { dryRun?: unknown };
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const target = typeof body.uid === "string" ? body.uid.trim() : "";
    if (target && target !== session.uid) return await give(db, session, target, body);

    const [userSnap, lateAfter, endTime, officeOnly] = await Promise.all([
      college.collection("users").doc(session.uid).get(),
      personLateAfter(db, session.collegeId, session.uid, firstDay(body.from)),
      personEndTime(db, session.collegeId, session.uid, firstDay(body.from)),
      officeOnlySetOrNone(db, session.collegeId),
    ]);
    if (!userSnap.exists) {
      return NextResponse.json({ error: "User profile not found." }, { status: 404 });
    }
    const user = userSnap.data() as { name?: string; department?: string; role?: string; seatRoles?: string[]; isActive?: boolean };
    if (user.isActive === false || !canRequestPermission({ role: session.role, seatRoles: user.seatRoles })) {
      return NextResponse.json({ error: "Only faculty, HODs, and unit heads can submit attendance permission requests." }, { status: 403 });
    }

    const today = istDateKey(new Date());
    const clean = cleanPermissionInput(body, { today, lateAfter, endTime, noBackdate: true });
    if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 });
    const v = clean.value;

    // The same request sent again returns the pending one; any other overlap is refused. `find` reads the person's own.
    const mine = permissionsCol(db, session.collegeId).where("uid", "==", session.uid);
    const find = (docs: FirebaseFirestore.QueryDocumentSnapshot[]) => {
      const open = docs.map((d) => readPermission(d.id, d.data())).filter((p) => p.status === "ACTIVE" || p.status === "PENDING");
      return {
        same: open.find((p) => p.status === "PENDING" && p.from === v.from && p.to === v.to && p.weekdays.join() === v.weekdays.join()
          && (p.checkInBy ?? "") === (v.checkInBy ?? "") && (p.checkOutFrom ?? "") === (v.checkOutFrom ?? "")),
        clash: open.find((p) => overlaps(p, v)),
      };
    };
    const repeated = (p: AttendancePermission) => NextResponse.json({ permission: p, created: 0, alreadyExists: true });
    const refused = (p: AttendancePermission) => NextResponse.json({
      error: `You already have ${p.status === "PENDING" ? "a pending request" : "an active permission"} from ${dmy(p.from)} to ${dmy(p.to)} (${weekdaysLabel(p.weekdays)}).`,
      code: "PERMISSION_EXISTS",
    }, { status: 409 });
    const prior = find((await mine.get()).docs);
    if (prior.same) return repeated(prior.same);
    if (prior.clash) return refused(prior.clash);

    if (body.dryRun === true) {
      const warnings: Record<string, Awaited<ReturnType<typeof classesAfter>>> = {};
      if (v.checkOutFrom) {
        const list = await classesAfter(db, session.collegeId, session.uid, v.checkOutFrom, v.from, v.to, v.weekdays, today).catch(() => []);
        if (list.length) warnings[session.uid] = list;
      }
      return NextResponse.json({ classesAfter: warnings });
    }

    const actorName = user.name ?? "";
    const now = new Date().toISOString();
    const ref = permissionsCol(db, session.collegeId).doc();
    const p: AttendancePermission = {
      id: ref.id,
      collegeId: session.collegeId,
      uid: session.uid,
      name: actorName,
      department: user.department ?? "",
      role: session.role,
      ...v,
      status: "PENDING",
      grantedBy: "",
      grantedByName: "",
      grantedByRole: "",
      createdAt: now,
      updatedAt: now,
      history: [{ at: now, byUid: session.uid, byName: actorName, action: "REQUESTED", note: v.reason }],
    };
    const { id: _id, ...data } = p;
    void _id;
    // Checked again inside the write: the per-person lock document makes two simultaneous submissions collide.
    const lockRef = college.collection("attendancePermissionLocks").doc(session.uid);
    const raced = await db.runTransaction(async (tx) => {
      await tx.get(lockRef);
      const again = find((await tx.get(mine)).docs);
      if (again.same || again.clash) return again;
      tx.set(ref, data);
      tx.set(lockRef, { lastRequestId: ref.id, updatedAt: now });
      return null;
    });
    if (raced?.same) return repeated(raced.same);
    if (raced?.clash) return refused(raced.clash);

    const what = [p.checkInBy ? `check in by ${p.checkInBy}` : "", p.checkOutFrom ? `check out from ${p.checkOutFrom}` : ""].filter(Boolean).join(" and ");
    // A Functional Unit member: their unit head decides it.
    const unitRoute = await resolveUnitRoute(db, session.collegeId, session.uid).catch(() => null);
    if (unitRoute && unitRoute.headCollegeId === session.collegeId) {
      await notify(db, session.collegeId, unitRoute.headUid, "ATTENDANCE_PERMISSION", "Attendance Permission Request",
        `${actorName || "A member"} requested permission to ${what}, ${weekdaysLabel(p.weekdays)}, ${dmy(p.from)} to ${dmy(p.to)}. Reason: ${p.reason}`,
        "/functional-units/attendance?tab=permissions").catch(() => undefined);
    } else await notifyApproversOfRequest(
      db,
      session.collegeId,
      { uid: session.uid, name: actorName, role: session.role, department: p.department, isOfficeOnly: !!officeOnly?.uids.has(session.uid) },
      "Attendance Permission Request",
      `${actorName || "A faculty member"} requested permission to ${what}, ${weekdaysLabel(p.weekdays)}, ${dmy(p.from)} to ${dmy(p.to)}. Reason: ${p.reason}`,
    ).catch(() => undefined);

    await writeAuditLogSafe(db, session.collegeId, {
      action: "ATTENDANCE_PERMISSION_REQUESTED",
      performedBy: session.uid,
      performedByName: actorName,
      targetId: p.id,
      details: { uid: p.uid, name: p.name, from: p.from, to: p.to, weekdays: p.weekdays, checkInBy: p.checkInBy, checkOutFrom: p.checkOutFrom, reason: p.reason },
    });

    return NextResponse.json({ permission: p, created: 1 }, { status: 201 });
  } catch (err) {
    return fail(err, "attendance/permissions POST");
  }
}
