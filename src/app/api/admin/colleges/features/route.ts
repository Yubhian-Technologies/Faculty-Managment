export const dynamic = "force-dynamic";

import { expireFacultyGroupsSwitch, facultyGroupsSettingRef } from "@/lib/faculty/facultyGroupsSwitch";
import { expireOtherGrantsSwitch, otherGrantsSettingRef } from "@/lib/leave/otherGrants";
import { NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { counsellingSettingRef, expireCounsellingSwitch } from "@/lib/counselling/enabled";
import { expireSingleSourceSwitch, featuresSettingRef } from "@/lib/faculty/singleSourceSwitch";
import { loadAllCollegeFeatureRows, loadCollegeFeatureRow } from "@/lib/colleges/featureState";

// Super Admin: what is switched on for every college (the compare grid + each college's setup checklist), and the two
// switches that used to be server settings only: Counselling Periods and Faculty Single Source. The server settings
// (COUNSELLING_PERIOD_COLLEGES / FACULTY_SINGLE_SOURCE_COLLEGES) still turn a college on and cannot be turned off here.
//   GET -> { colleges: [{ id, name, isActive, category, features, checklist }] }
//   PUT { collegeId, counsellingPeriods?: boolean, facultySingleSource?: boolean, facultyGroups?: boolean,
//         otherLeaveGrants?: boolean } -> that college's row

function fail(err: unknown, tag: string) {
  const bad = badBodyResponse(err);
  if (bad) return bad;
  if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
    return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
  }
  console.error(`[${tag}]`, err);
  return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
}

export async function GET() {
  try {
    await requireSuperAdmin();
    return NextResponse.json({ colleges: await loadAllCollegeFeatureRows(getAdminDb()) });
  } catch (err) {
    return fail(err, "admin/colleges/features GET");
  }
}

export async function PUT(request: Request) {
  try {
    const session = await requireSuperAdmin();
    const body = (await readJsonBody(request)) as { collegeId?: unknown; counsellingPeriods?: unknown; facultySingleSource?: unknown; facultyGroups?: unknown; otherLeaveGrants?: unknown };
    const collegeId = typeof body.collegeId === "string" ? body.collegeId : "";
    const asked = (["counsellingPeriods", "facultySingleSource", "facultyGroups", "otherLeaveGrants"] as const).filter((k) => body[k] !== undefined);
    if (asked.some((k) => typeof body[k] !== "boolean")) return NextResponse.json({ error: "Choose on or off." }, { status: 400 });
    if (!asked.length) return NextResponse.json({ error: "Choose a feature to switch." }, { status: 400 });
    const db = getAdminDb();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(collegeId)) return NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });
    const collegeSnap = await db.collection("colleges").doc(collegeId).get();
    if (!collegeSnap.exists) return NextResponse.json({ error: "College not found. It may have been deleted." }, { status: 404 });
    const actor = ((await db.collection("systemUsers").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? session.email;

    if (body.counsellingPeriods !== undefined) {
      const ref = counsellingSettingRef(db, collegeId);
      const before = (await ref.get()).data()?.periodsEnabled === true;
      try {
        await ref.set({ periodsEnabled: body.counsellingPeriods, updatedAt: new Date(), updatedBy: session.uid, updatedByName: actor }, { merge: true });
      } finally { expireCounsellingSwitch(collegeId); }
      await writeAuditLogSafe(db, collegeId, {
        action: "COUNSELLING_PERIODS_SWITCHED", performedBy: session.uid, performedByName: actor, targetId: "counselling",
        details: { from: before, to: body.counsellingPeriods, by: "SUPER_ADMIN" },
      });
    }
    if (body.facultySingleSource !== undefined) {
      const ref = featuresSettingRef(db, collegeId);
      const before = (await ref.get()).data()?.facultySingleSource === true;
      try {
        await ref.set({ facultySingleSource: body.facultySingleSource, updatedAt: new Date(), updatedBy: session.uid, updatedByName: actor }, { merge: true });
      } finally { expireSingleSourceSwitch(collegeId); }
      await writeAuditLogSafe(db, collegeId, {
        action: "FACULTY_SINGLE_SOURCE_SWITCHED", performedBy: session.uid, performedByName: actor, targetId: "facultySingleSource",
        details: { from: before, to: body.facultySingleSource },
      });
    }
    if (body.facultyGroups !== undefined) {
      const ref = facultyGroupsSettingRef(db, collegeId);
      const before = (await ref.get()).data()?.enabled === true;
      try {
        await ref.set({ enabled: body.facultyGroups, updatedAt: new Date(), updatedBy: session.uid, updatedByName: actor }, { merge: true });
      } finally { expireFacultyGroupsSwitch(db, collegeId); }
      await writeAuditLogSafe(db, collegeId, {
        action: "FACULTY_GROUPS_SWITCHED", performedBy: session.uid, performedByName: actor, targetId: "facultyGroups",
        details: { from: before, to: body.facultyGroups },
      });
    }
    if (body.otherLeaveGrants !== undefined) {
      const ref = otherGrantsSettingRef(db, collegeId);
      const before = (await ref.get()).data()?.enabled === true;
      try {
        await ref.set({ enabled: body.otherLeaveGrants, updatedAt: new Date(), updatedBy: session.uid, updatedByName: actor }, { merge: true });
      } finally { expireOtherGrantsSwitch(db, collegeId); }
      await writeAuditLogSafe(db, collegeId, {
        action: "OTHER_LEAVE_GRANTS_SWITCHED", performedBy: session.uid, performedByName: actor, targetId: "otherLeaveGrants",
        details: { from: before, to: body.otherLeaveGrants },
      });
    }
    return NextResponse.json(await loadCollegeFeatureRow(db, collegeId, collegeSnap.data() as Record<string, unknown>));
  } catch (err) {
    return fail(err, "admin/colleges/features PUT");
  }
}
