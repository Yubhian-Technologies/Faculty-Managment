export const dynamic = "force-dynamic";

import { loadGroupLeavePolicy } from "@/lib/leave/groupLeavePolicy";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getISTParts } from "@/lib/attendance/istTime";
import { canAccessLeaveProfile } from "@/lib/leave/access";
import { getOrCreateProfile } from "@/lib/leave/profile";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { PROFILES_COL, initBalancesForYear } from "@/lib/leave/balanceEngine";
import { computeEffectiveCategory } from "@/lib/leave/categoryEngine";
import { resolveLeaveTypes } from "@/lib/leave/resolveLeaveTypes";
import type { EmployeeLeaveProfile, StaffCategory } from "@/types/leave";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL",
      "COLLEGE_OFFICE", "ACCOUNTS", "FINANCE", "COLLEGE_STAFF",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D",
      "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR", "THEATRE_ADMIN", "PLACEMENT_DEPT", "PURCHASE_DEPT"
    );
    const targetUid = new URL(request.url).searchParams.get("uid") || session.uid;

    const db = getAdminDb();
    if (!(await canAccessLeaveProfile(db, session.collegeId, session.role, session.uid, targetUid))) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }

    const profile = await getOrCreateProfile(db, session.collegeId, targetUid);
    if (!profile) {
      return NextResponse.json({ error: "Employee not found" }, { status: 404 });
    }

    const settings = await loadCollegeSettings(db, session.collegeId);
    const effectiveCategory = computeEffectiveCategory(profile, settings.newJoiningYears);

    const year = getISTParts().year;
    await initBalancesForYear(db, session.collegeId, targetUid, profile, settings.newJoiningYears, year, resolveLeaveTypes(settings.leaveTypeRuleOverrides, await loadGroupLeavePolicy(db)));

    return NextResponse.json({ profile, effectiveCategory, newJoiningYears: settings.newJoiningYears });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/profile GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

// HOD (own dept) / office unit head (own unit) / Principal / Vice Principal / College Office override an
// auto-derived profile - e.g. correcting isTeachingStaff/dateOfJoining, or
// manually re-categorizing vacation <-> non-vacation. Every profile already
// exists by the time this is reachable (GET/the roster auto-create it) -
// this is a pure edit, never a required setup step.
export async function PUT(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "COLLEGE_STAFF", "LIBRARY");
    const body = (await readJsonBody(request)) as {
      uid?: string;
      staffCategory?: StaffCategory;
      isTeachingStaff?: boolean;
      dateOfJoining?: string;
    };
    if (!body.uid) {
      return NextResponse.json({ error: "uid is required" }, { status: 400 });
    }

    const db = getAdminDb();
    // A unit head edits their staff only - never their own, which the read rule would otherwise allow.
    const ownByUnitHead = (session.role === "COLLEGE_STAFF" || session.role === "LIBRARY") && body.uid === session.uid;
    if (ownByUnitHead || !(await canAccessLeaveProfile(db, session.collegeId, session.role, session.uid, body.uid))) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }

    // Auto-create if somehow not already present, rather than requiring a
    // separate setup step before an override can be saved.
    const existing = await getOrCreateProfile(db, session.collegeId, body.uid);
    if (!existing) {
      return NextResponse.json({ error: "Employee not found" }, { status: 404 });
    }

    const profileRef = PROFILES_COL(session.collegeId, db).doc(body.uid);
    const updates: Record<string, unknown> = { updatedAt: new Date() };
    if (body.staffCategory) updates.staffCategory = body.staffCategory;
    if (body.isTeachingStaff !== undefined) updates.isTeachingStaff = body.isTeachingStaff;
    if (body.dateOfJoining) updates.dateOfJoining = new Date(body.dateOfJoining);

    await profileRef.update(updates);

    const updatedSnap = await profileRef.get();
    const profile = { id: updatedSnap.id, ...updatedSnap.data() } as EmployeeLeaveProfile;
    const settings = await loadCollegeSettings(db, session.collegeId);
    const year = getISTParts().year;
    await initBalancesForYear(db, session.collegeId, body.uid, profile, settings.newJoiningYears, year, resolveLeaveTypes(settings.leaveTypeRuleOverrides, await loadGroupLeavePolicy(db)));

    return NextResponse.json({ ok: true, profile });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/profile PUT]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
