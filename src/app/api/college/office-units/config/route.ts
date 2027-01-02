export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { allOfficeUnits } from "@/lib/attendance/officeUnits";
import { unitLabelForHeadRole } from "@/lib/attendance/collegeStaffUnits";
import { loadOfficeUnits } from "@/lib/attendance/officeUnitsServer";
import { cleanUnitConfigPatch, type OfficeUnitConfig } from "@/lib/officeUnits/config";
import { decidingOfficeUnits, loadUnitConfigs, officeUnitConfigRef, unitHeadOf, unitMembers } from "@/lib/officeUnits/server";

// One office unit's settings (lib/officeUnits/config.ts).
//   GET ?unit= - { config, head, members, canManage } (head = the chosen one, else the role holder): Principal / Vice Principal / College Office, or the unit's head.
//   PUT - { unit, approver?, headUid?, shifts?, shiftOf?, access? (Library only) }: the same; who approves leave and who heads the unit are
//         changed by the Principal / Vice Principal / College Office only.
const MEMBERS = ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "COLLEGE_STAFF", "LIBRARY", "EXAM_CELL", "T_AND_P"] as const;
const MANAGERS = ["PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE"];

function errorResponse(err: unknown) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error("[college/office-units/config]", err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...MEMBERS);
    const db = getAdminDb();
    const unit = new URL(request.url).searchParams.get("unit") ?? "";
    const canManage = MANAGERS.includes(session.role);
    if (!canManage && !(await decidingOfficeUnits(db, session.collegeId, session.uid)).headed.includes(unit)) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }
    const [configs, members] = await Promise.all([loadUnitConfigs(db, session.collegeId), unitMembers(db, session.collegeId, unit)]);
    const head = await unitHeadOf(db, session.collegeId, unit, configs);
    return NextResponse.json({ config: configs[unit] ?? {}, head, members, canManage });
  } catch (err) {
    return errorResponse(err);
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember(...MEMBERS);
    const body = (await readJsonBody(request)) as { unit?: unknown; approver?: unknown; headUid?: unknown; shifts?: unknown; shiftOf?: unknown; access?: unknown };
    const db = getAdminDb();
    const units = allOfficeUnits(await loadOfficeUnits(db, session.collegeId));
    const unit = units.find((u) => u === body.unit);
    if (!unit) return NextResponse.json({ error: "Unit not found. It may have been deleted." }, { status: 404 });

    let patch;
    try {
      patch = cleanUnitConfigPatch(body);
    } catch (err) {
      return NextResponse.json({ error: (err as Error).message }, { status: 400 });
    }
    if (!MANAGERS.includes(session.role)) {
      const { headed } = await decidingOfficeUnits(db, session.collegeId, session.uid);
      if (!headed.includes(unit) || patch.approver !== undefined || patch.headUid !== undefined) {
        return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      }
    }

    const configs = await loadUnitConfigs(db, session.collegeId);
    const next: OfficeUnitConfig = { ...configs[unit] };
    if (patch.approver) next.approver = patch.approver;
    if (patch.headUid === null) { delete next.headUid; delete next.headName; }
    else if (patch.headUid) {
      const head = await db.collection("colleges").doc(session.collegeId).collection("users").doc(patch.headUid).get();
      if (!head.exists || head.get("role") === "STUDENT" || head.get("isActive") === false) {
        return NextResponse.json({ error: "Select an active staff member as Unit Head." }, { status: 400 });
      }
      next.headUid = patch.headUid;
      next.headName = String(head.get("name") ?? "");
    }
    if (patch.shifts) next.shifts = patch.shifts;
    if (patch.shiftOf || patch.shifts) {
      // Only this unit's staff, on a shift that still exists.
      const members = new Set((await unitMembers(db, session.collegeId, unit)).map((m) => m.uid));
      const ids = new Set((next.shifts ?? []).map((s) => s.id));
      next.shiftOf = Object.fromEntries(Object.entries(patch.shiftOf ?? next.shiftOf ?? {}).filter(([uid, id]) => members.has(uid) && ids.has(id)));
    }

    if (patch.access && unit === unitLabelForHeadRole("LIBRARY")) {
      const members = new Set((await unitMembers(db, session.collegeId, unit)).map((m) => m.uid));
      next.access = Object.fromEntries(Object.entries(patch.access).filter(([uid]) => members.has(uid)));
    }

    await officeUnitConfigRef(db, session.collegeId).set({ units: { ...configs, [unit]: next }, updatedAt: new Date(), updatedBy: session.uid });
    await writeAuditLogSafe(db, session.collegeId, {
      action: "OFFICE_UNITS_CHANGED", performedBy: session.uid, performedByName: session.email,
      details: { unit, from: configs[unit] ?? {}, to: next },
    });
    return NextResponse.json({ config: next });
  } catch (err) {
    return errorResponse(err);
  }
}
