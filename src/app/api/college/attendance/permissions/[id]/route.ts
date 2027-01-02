export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { COLLEGE_STAFF_UNIT_HEAD_ROLES } from "@/lib/attendance/collegeStaffUnits";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import {
  addDays, cleanPermissionInput, correctionWindowStart, coveredDates, overlaps, weekdaysLabel, MAX_PERMISSION_REASON,
  type AttendancePermission,
} from "@/lib/attendance/attendancePermission";
import { permissionsCol, readPermission, rejudgeDays } from "@/lib/attendance/attendancePermissionServer";
import { officeOnlySetOrNone } from "@/lib/faculty/officeOnly";
import { attendancePageFor, canGrantTo, classesAfter, grantScope } from "@/lib/attendance/attendancePermissionAccess";
import { UNIT_STAFF_ROLES } from "@/lib/functionalUnits/http";
import { headsPersonsUnit } from "@/lib/functionalUnits/attendancePermissionUnit";
import { personEndTime, personLateAfter } from "@/lib/functionalUnits/attendanceSettings";
import { resolveUnitRoute } from "@/lib/functionalUnits/leaveRoute";

// PATCH:
//   Requester (when PENDING):
//     { action: "CANCEL", expectedUpdatedAt? }
//   Approver (HOD / Principal / VP):
//     When PENDING:
//       { action: "APPROVE", expectedUpdatedAt?, dryRun? }
//       { action: "REJECT", reason, expectedUpdatedAt? }
//       { action: "MODIFY_AND_APPROVE", from, to, weekdays, checkInBy?, checkOutFrom?, decisionNote?, expectedUpdatedAt?, dryRun? }
//     When ACTIVE:
//       { action: "EDIT", from, to, weekdays, checkInBy?, checkOutFrom?, reason, expectedUpdatedAt? }
//       { action: "END", reason, expectedUpdatedAt? }

const SELF_ROLES = ["PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_STAFF", ...COLLEGE_STAFF_UNIT_HEAD_ROLES] as const;
// Anyone who can head a Functional Unit gives / edits their members' permissions (headsPersonsUnit decides).
const MEMBER_ROLES = [...new Set<string>([...SELF_ROLES, "SPECIAL_FACULTY", ...UNIT_STAFF_ROLES])];
const APPROVER_ROLES = new Set(["HOD", "PRINCIPAL", "VICE_PRINCIPAL"]);

function permissionSummary(p: Pick<AttendancePermission, "from" | "to" | "weekdays" | "checkInBy" | "checkOutFrom">): string {
  const what = [p.checkInBy ? `check in by ${p.checkInBy}` : "", p.checkOutFrom ? `check out from ${p.checkOutFrom}` : ""].filter(Boolean).join(" and ");
  return `${what}, ${weekdaysLabel(p.weekdays)}, ${dmy(p.from)} to ${dmy(p.to)}`;
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember(...MEMBER_ROLES);
    const body = (await readJsonBody(request)) as Record<string, unknown> & { action?: unknown; expectedUpdatedAt?: unknown; dryRun?: unknown };
    const db = getAdminDb();
    const ref = permissionsCol(db, session.collegeId).doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Permission not found. It may have been deleted." }, { status: 404 });
    const old = readPermission(id, snap.data());

    if (typeof body.expectedUpdatedAt === "string" && body.expectedUpdatedAt !== old.updatedAt) {
      return NextResponse.json({ error: "Someone changed this permission meanwhile. Reload and try again.", code: "STALE" }, { status: 409 });
    }

    const actor = ((await db.collection("colleges").doc(session.collegeId).collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const now = new Date().toISOString();

    if (body.action === "CANCEL") {
      if (old.uid !== session.uid) return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      if (old.status !== "PENDING") return NextResponse.json({ error: "Only pending requests can be cancelled." }, { status: 409 });
      const next: AttendancePermission = {
        ...old,
        status: "CANCELLED",
        updatedAt: now,
        history: [...old.history, { at: now, byUid: session.uid, byName: actor, action: "CANCELLED" as const }].slice(-50),
      };
      const { id: _id, ...data } = next;
      void _id;
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(ref);
        const fData = fresh.data() as { updatedAt?: string; status?: string } | undefined;
        if (fData?.updatedAt !== old.updatedAt || fData?.status !== "PENDING") throw new Error("STALE");
        tx.set(ref, data);
      });
      await writeAuditLogSafe(db, session.collegeId, {
        action: "ATTENDANCE_PERMISSION_CANCELLED",
        performedBy: session.uid,
        performedByName: actor,
        targetId: id,
        details: { uid: old.uid, name: old.name, from: old.from, to: old.to },
      });
      return NextResponse.json({ permission: next });
    }

    // A Functional Unit's head decides their members' (live from the unit); the HOD then only views them.
    const unitHead = await headsPersonsUnit(db, session, old.uid);
    if (!unitHead) {
      if (!APPROVER_ROLES.has(session.role)) {
        return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      }
      const [scope, officeOnly] = await Promise.all([
        grantScope(db, session.collegeId, session),
        session.role === "HOD" ? officeOnlySetOrNone(db, session.collegeId) : Promise.resolve(null),
      ]);
      if (!canGrantTo(session, scope, old, officeOnly?.uids)) {
        return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      }
      if (session.role === "HOD") {
        const route = await resolveUnitRoute(db, session.collegeId, old.uid);
        if (route) return NextResponse.json({ error: `${old.name} works in ${route.approverUnitName}; their unit head (${route.headName}) decides their permissions. You can view it but not change it.`, code: "WITH_UNIT_HEAD" }, { status: 403 });
      }
    }

    const today = istDateKey(new Date());
    // The person's own cut-off / End Time (a unit member's are the unit's).
    // On a shift timetable: the shift of the permission's first day.
    const first = typeof body.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(body.from) ? body.from : old.from;
    const [lateAfter, endTime] = await Promise.all([personLateAfter(db, session.collegeId, old.uid, first), personEndTime(db, session.collegeId, old.uid, first)]);

    if (body.action === "APPROVE" || body.action === "REJECT" || body.action === "MODIFY_AND_APPROVE") {
      if (old.status !== "PENDING") {
        return NextResponse.json({ error: "This request has already been decided." }, { status: 409 });
      }

      if (body.action === "REJECT") {
        const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, MAX_PERMISSION_REASON) : "";
        if (!reason) return NextResponse.json({ error: "Enter a reason for rejecting this request." }, { status: 400 });
        const next: AttendancePermission = {
          ...old,
          status: "REJECTED",
          decisionNote: reason,
          decidedBy: session.uid,
          decidedByName: actor,
          decidedAt: now,
          updatedAt: now,
          history: [...old.history, { at: now, byUid: session.uid, byName: actor, action: "REJECTED" as const, note: reason }].slice(-50),
        };
        const { id: _id, ...data } = next;
        void _id;
        await db.runTransaction(async (tx) => {
          const fresh = await tx.get(ref);
          const fData = fresh.data() as { updatedAt?: string; status?: string } | undefined;
          if (fData?.updatedAt !== old.updatedAt || fData?.status !== "PENDING") throw new Error("STALE");
          tx.set(ref, data);
        });
        await notify(
          db, session.collegeId, old.uid, "ATTENDANCE_PERMISSION",
          "Attendance Permission Rejected",
          `${actor || "Your HOD"} rejected your request (${permissionSummary(old)}). Reason: ${reason}`,
          attendancePageFor(old.role),
        ).catch(() => undefined);
        await writeAuditLogSafe(db, session.collegeId, {
          action: "ATTENDANCE_PERMISSION_REJECTED",
          performedBy: session.uid,
          performedByName: actor,
          targetId: id,
          details: { uid: old.uid, name: old.name, reason },
        });
        return NextResponse.json({ permission: next, rejudged: { changed: 0, lateRemoved: 0, lateAdded: 0 } });
      }

      let next: AttendancePermission;
      let notifyTitle = "Attendance Permission Accepted";
      let notifyBody: string;
      let auditAction = "ATTENDANCE_PERMISSION_APPROVED";
      let note = "";

      if (body.action === "MODIFY_AND_APPROVE") {
        const reason = typeof body.reason === "string" && body.reason.trim() ? body.reason.trim() : old.reason;
        const clean = cleanPermissionInput({ ...body, reason }, { today, lateAfter, endTime, keepFrom: old.from });
        if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 });
        const v = clean.value;

        if (body.dryRun === true) {
          const warnings: Record<string, Awaited<ReturnType<typeof classesAfter>>> = {};
          if (v.checkOutFrom) {
            const list = await classesAfter(db, session.collegeId, old.uid, v.checkOutFrom, v.from, v.to, v.weekdays, today).catch(() => []);
            if (list.length) warnings[old.uid] = list;
          }
          return NextResponse.json({ classesAfter: warnings });
        }

        const others = (await permissionsCol(db, session.collegeId).where("uid", "==", old.uid).get()).docs
          .map((d) => readPermission(d.id, d.data())).filter((p) => p.id !== id && p.status === "ACTIVE");
        const clash = others.find((p) => overlaps(p, v));
        if (clash) {
          return NextResponse.json({ error: `${old.name} already has an active permission from ${dmy(clash.from)} to ${dmy(clash.to)} (${weekdaysLabel(clash.weekdays)}).`, code: "PERMISSION_EXISTS" }, { status: 409 });
        }

        const changed = (["from", "to", "checkInBy", "checkOutFrom"] as const)
          .filter((k) => old[k] !== v[k]).map((k) => `${k}: ${old[k] ?? "-"} -> ${v[k] ?? "-"}`);
        if (old.weekdays.join() !== v.weekdays.join()) changed.push(`days: ${weekdaysLabel(old.weekdays)} -> ${weekdaysLabel(v.weekdays)}`);
        const decisionNote = typeof body.decisionNote === "string" ? body.decisionNote.trim().slice(0, MAX_PERMISSION_REASON) : "";
        note = [...changed, decisionNote ? `Note: ${decisionNote}` : ""].filter(Boolean).join("; ") || "Modified & accepted";

        const requestedRange = old.requestedRange ?? {
          from: old.from, to: old.to, weekdays: old.weekdays, checkInBy: old.checkInBy, checkOutFrom: old.checkOutFrom,
        };
        next = {
          ...old,
          ...v,
          status: "ACTIVE",
          requestedRange,
          ...(decisionNote ? { decisionNote } : {}),
          grantedBy: session.uid,
          grantedByName: actor,
          grantedByRole: session.role,
          decidedBy: session.uid,
          decidedByName: actor,
          decidedAt: now,
          updatedAt: now,
          history: [...old.history, { at: now, byUid: session.uid, byName: actor, action: "MODIFIED_AND_APPROVED" as const, note }].slice(-50),
        };
        notifyTitle = "Attendance Permission Modified & Accepted";
        notifyBody = `${actor || "Your HOD"} accepted your permission request with updated details: ${permissionSummary(next)}.${decisionNote ? ` Note: ${decisionNote}` : ""}`;
        auditAction = "ATTENDANCE_PERMISSION_MODIFIED_APPROVED";
      } else {
        // APPROVE as requested
        if (body.dryRun === true) {
          const warnings: Record<string, Awaited<ReturnType<typeof classesAfter>>> = {};
          if (old.checkOutFrom) {
            const list = await classesAfter(db, session.collegeId, old.uid, old.checkOutFrom, old.from, old.to, old.weekdays, today).catch(() => []);
            if (list.length) warnings[old.uid] = list;
          }
          return NextResponse.json({ classesAfter: warnings });
        }
        const others = (await permissionsCol(db, session.collegeId).where("uid", "==", old.uid).get()).docs
          .map((d) => readPermission(d.id, d.data())).filter((p) => p.id !== id && p.status === "ACTIVE");
        const clash = others.find((p) => overlaps(p, old));
        if (clash) {
          return NextResponse.json({ error: `${old.name} already has an active permission from ${dmy(clash.from)} to ${dmy(clash.to)} (${weekdaysLabel(clash.weekdays)}).`, code: "PERMISSION_EXISTS" }, { status: 409 });
        }
        note = "Accepted as requested";
        next = {
          ...old,
          status: "ACTIVE",
          grantedBy: session.uid,
          grantedByName: actor,
          grantedByRole: session.role,
          decidedBy: session.uid,
          decidedByName: actor,
          decidedAt: now,
          updatedAt: now,
          history: [...old.history, { at: now, byUid: session.uid, byName: actor, action: "APPROVED" as const }].slice(-50),
        };
        notifyBody = `${actor || "Your HOD"} accepted your attendance permission request (${permissionSummary(next)}).`;
      }

      const { id: _id, ...data } = next;
      void _id;
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(ref);
        const fData = fresh.data() as { updatedAt?: string; status?: string } | undefined;
        if (fData?.updatedAt !== old.updatedAt || fData?.status !== "PENDING") throw new Error("STALE");
        tx.set(ref, data);
      });

      const windowStart = correctionWindowStart(today);
      const days = coveredDates(next, windowStart, today);
      const rejudged = await rejudgeDays(db, session.collegeId, old.uid, days, lateAfter);

      await notify(db, session.collegeId, old.uid, "ATTENDANCE_PERMISSION", notifyTitle, notifyBody, attendancePageFor(old.role)).catch(() => undefined);
      await writeAuditLogSafe(db, session.collegeId, {
        action: auditAction,
        performedBy: session.uid,
        performedByName: actor,
        targetId: id,
        details: { uid: old.uid, name: old.name, from: next.from, to: next.to, weekdays: next.weekdays, checkInBy: next.checkInBy, checkOutFrom: next.checkOutFrom, note, daysRejudged: rejudged.changed },
      });
      return NextResponse.json({ permission: next, rejudged });
    }

    if (old.status !== "ACTIVE") return NextResponse.json({ error: "This permission has already ended." }, { status: 409 });

    let next: AttendancePermission;
    let note = "";

    if (body.action === "END") {
      const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, MAX_PERMISSION_REASON) : "";
      if (!reason) return NextResponse.json({ error: "Enter why the permission is ended." }, { status: 400 });
      if (old.to < today) return NextResponse.json({ error: "This permission has already ended." }, { status: 409 });
      // From today: days before keep it. Not started yet (or starting today) = withdrawn whole.
      const yesterday = addDays(today, -1);
      next = old.from > yesterday
        ? { ...old, status: "REVOKED", updatedAt: now }
        : { ...old, to: yesterday, updatedAt: now };
      note = `Ended from ${dmy(today)}: ${reason}`;
    } else if (body.action === "EDIT") {
      const clean = cleanPermissionInput(body, { today, lateAfter, endTime, keepFrom: old.from });
      if (!clean.ok) return NextResponse.json({ error: clean.error }, { status: 400 });
      next = { ...old, ...clean.value, updatedAt: now };
      const others = (await permissionsCol(db, session.collegeId).where("uid", "==", old.uid).get()).docs
        .map((d) => readPermission(d.id, d.data())).filter((p) => p.id !== id && p.status === "ACTIVE");
      const clash = others.find((p) => overlaps(p, next));
      if (clash) {
        return NextResponse.json({ error: `${old.name} already has another permission from ${dmy(clash.from)} to ${dmy(clash.to)} (${weekdaysLabel(clash.weekdays)}).`, code: "PERMISSION_EXISTS" }, { status: 409 });
      }
      const changed = (["from", "to", "checkInBy", "checkOutFrom", "reason"] as const)
        .filter((k) => old[k] !== next[k]).map((k) => `${k}: ${old[k] ?? "-"} -> ${next[k] ?? "-"}`);
      if (old.weekdays.join() !== next.weekdays.join()) changed.push(`days: ${weekdaysLabel(old.weekdays)} -> ${weekdaysLabel(next.weekdays)}`);
      if (changed.length === 0) return NextResponse.json({ permission: old, rejudged: { changed: 0, lateRemoved: 0, lateAdded: 0 } });
      note = changed.join("; ");
    } else {
      return NextResponse.json({ error: "Choose a valid permission action." }, { status: 400 });
    }

    next.history = [...old.history, { at: now, byUid: session.uid, byName: actor, action: (body.action === "END" ? "ENDED" : "EDITED") as "ENDED" | "EDITED", note }].slice(-50);
    const { id: _id, ...data } = next;
    void _id;
    // Optimistic check against a concurrent edit, then write.
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(ref);
      if ((fresh.data() as { updatedAt?: string } | undefined)?.updatedAt !== old.updatedAt) throw new Error("STALE");
      tx.set(ref, data);
    });

    const windowStart = correctionWindowStart(today);
    const days = [...new Set([...coveredDates(old, windowStart, today), ...coveredDates({ ...next, status: "ACTIVE" }, windowStart, today)])].sort();
    const rejudged = await rejudgeDays(db, session.collegeId, old.uid, days, lateAfter);

    await notify(db, session.collegeId, old.uid, "ATTENDANCE_PERMISSION",
      body.action === "END" ? "Attendance Permission Ended" : "Attendance Permission Changed",
      `${actor || "Your HOD"} ${body.action === "END" ? "ended" : "changed"} your attendance permission. ${note}`,
      attendancePageFor(old.role)).catch(() => undefined);
    await writeAuditLogSafe(db, session.collegeId, {
      action: body.action === "END" ? "ATTENDANCE_PERMISSION_ENDED" : "ATTENDANCE_PERMISSION_EDITED",
      performedBy: session.uid, performedByName: actor, targetId: id,
      details: { uid: old.uid, name: old.name, note, daysRejudged: rejudged.changed },
    });
    return NextResponse.json({ permission: next, rejudged });
  } catch (err) {
    const bad = badBodyResponse(err);
    if (bad) return bad;
    if (err instanceof Error && err.message === "STALE") {
      return NextResponse.json({ error: "Someone changed this permission meanwhile. Reload and try again.", code: "STALE" }, { status: 409 });
    }
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[attendance/permissions/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
