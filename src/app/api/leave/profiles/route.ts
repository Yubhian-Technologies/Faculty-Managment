export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { loadCollegeSettings } from "@/lib/firestore/collegeSettings";
import { getOrCreateProfile } from "@/lib/leave/profile";
import { computeEffectiveCategory } from "@/lib/leave/categoryEngine";
import { LEGACY_TECHNICAL_DESIGNATIONS } from "@/lib/designations/config";
import { NON_DEPARTMENTAL_STAFF_ROLES } from "@/lib/leave/nonDepartmentalStaffRoles";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { ROLE_LABELS, isFacultyAvailable } from "@/types";
import { officeGroupSet } from "@/lib/faculty/officeOnly";
import { unitHeadStaff } from "@/lib/officeUnits/server";

// Roster of department (HOD) or college-wide (Principal/VP/College Office)
// staff, split into the three tabs the UI shows: "Faculty" (Teaching
// designations only), "Supporting Staff" (everything else with a
// FacultyMember/SupportingStaff record) and "Institutional Staff"
// (non-HOD callers only - Vice Principal, College Office, Academics, IQAC
// Coordinator, T&P, R&D, Library, Exam Cell, Webmaster; see
// NON_DEPARTMENTAL_STAFF_ROLES). Technical designations (Lab
// Assistant/Programmer/System Administrator/Network Engineer,
// LEGACY_TECHNICAL_DESIGNATIONS) now belong in the Supporting Staff module,
// but any FacultyMember record not yet moved there by
// scripts/migrate-technical-staff-to-supporting-staff.mjs still has one of
// these designations - those still get tagged "supportingStaff" here so
// they show up on the right tab. The dedicated supportingStaff collection is
// queried for everyone - dept-scoped for HOD (same single-department filter
// as facultyMembersQuery, so a Technical staff record already migrated out
// of facultyMembers still reaches its own department's HOD), college-wide
// for everyone else. Institutional Staff logins (NON_DEPARTMENTAL_STAFF_ROLES)
// never belong to a department, so an HOD - department-scoped only - never
// sees them at all, same gating as the Leave History page's per-role
// registers - see reportRoster.ts.
// Every entry's leave profile is auto-created here if it doesn't already
// exist yet (from their FacultyMember/SupportingStaff/role default), so
// there is never a "not set up" state to show - only ever an existing,
// editable profile. staffType tags each entry
// "faculty"/"supportingStaff"/"institutional" for the roster/report UI's tabs.
export async function GET() {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "COLLEGE_STAFF", "LIBRARY");
    const db = getAdminDb();

    // An office unit's head (Librarian ...): their unit's staff and nobody else.
    if (session.role === "COLLEGE_STAFF" || session.role === "LIBRARY") {
      const staff = await unitHeadStaff(db, session.collegeId, session.uid);
      if (staff.length === 0) return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
      const { newJoiningYears } = await loadCollegeSettings(db, session.collegeId);
      const unitRoster = await Promise.all(staff.map(async (m) => {
        const profile = await getOrCreateProfile(db, session.collegeId, m.uid);
        return {
          uid: m.uid, name: m.name, department: m.unit, designation: m.designation || "-", staffType: "supportingStaff" as const,
          staffCategory: profile?.staffCategory,
          effectiveCategory: profile ? computeEffectiveCategory(profile, newJoiningYears) : undefined,
        };
      }));
      return NextResponse.json({ roster: unitRoster.sort((a, b) => a.name.localeCompare(b.name)) });
    }
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    let facultyMembersQuery: FirebaseFirestore.Query = collegeRef.collection("facultyMembers");
    let supportingStaffQuery: FirebaseFirestore.Query = collegeRef.collection("supportingStaff");
    if (session.role === "HOD") {
      const depts = await resolveHodDepartments(db, session.collegeId, session.uid);
      const deptFilter = (q: FirebaseFirestore.Query) =>
        depts.length === 0 ? q.where("department", "==", "__NO_DEPARTMENT__")
          : depts.length === 1 ? q.where("department", "==", depts[0])
          : q.where("department", "in", depts.slice(0, 30));
      facultyMembersQuery = deptFilter(facultyMembersQuery);
      // Technical Supporting Staff created after
      // scripts/migrate-technical-staff-to-supporting-staff.mjs live only in
      // this collection, never in facultyMembers - without this, an HOD's
      // Supporting Staff tab here always showed "No supporting staff found"
      // once a college had migrated, even though /hod/supporting-staff (the
      // module's own list) found them fine via this same department filter.
      supportingStaffQuery = deptFilter(supportingStaffQuery);
    }
    const institutionalStaffQuery: FirebaseFirestore.Query | null =
      session.role === "HOD" ? null : collegeRef.collection("users").where("role", "in", NON_DEPARTMENTAL_STAFF_ROLES);

    const [facultyMembersSnap, supportingStaffSnap, institutionalStaffSnap, settings] = await Promise.all([
      facultyMembersQuery.get(),
      supportingStaffQuery.get(),
      institutionalStaffQuery?.get(),
      loadCollegeSettings(db, session.collegeId),
    ]);

    // Resigned/Retired staff have no ongoing leave-category needs going
    // forward, so they're left off this editable roster - unlike On Leave
    // (still returning) or Retainership (still working), which stay. Applied
    // in JS, not a second Firestore "in" clause - a multi-department HOD's
    // `deptFilter` above may already use one.
    const isListed = (status: unknown) => !status || isFacultyAvailable(status as string);
    // College / Admin faculty are on the College Office's roster only.
    const officeGroup = session.role === "COLLEGE_OFFICE" ? new Set<string>() : (await officeGroupSet(db, session.collegeId)).facultyIds;
    const facultyMembers = facultyMembersSnap.docs
      .filter((d) => !officeGroup.has(d.id))
      .map((d) => ({ ...(d.data() as { userUid?: string; legalName?: string; department?: string; designation: string; status?: string }), facultyId: d.id }))
      .filter((f) => !!f.userUid && isListed(f.status))
      // Full Name (as per SSC) is the only faculty display name (facultyDisplayName()).
      .map((f) => ({ ...f, displayName: facultyDisplayName(f) }));
    const facultyList = facultyMembers
      .filter((f) => !LEGACY_TECHNICAL_DESIGNATIONS.includes(f.designation))
      .map((f) => ({ ...f, staffType: "faculty" as const }));
    // Not-yet-migrated FacultyMember records (see
    // scripts/migrate-technical-staff-to-supporting-staff.mjs) - still show
    // up on the Supporting Staff tab until that script moves them for real.
    const legacyTechnicalStaffList = facultyMembers
      .filter((f) => LEGACY_TECHNICAL_DESIGNATIONS.includes(f.designation))
      .map((f) => ({ ...f, staffType: "supportingStaff" as const }));
    const supportingStaffList = supportingStaffSnap.docs
      .map((d) => d.data() as { userUid?: string; nameAsPerPan?: string; legalName?: string; department?: string; designation: string; status?: string })
      .filter((f) => !!f.userUid && isListed(f.status))
      .map((f) => ({ ...f, staffType: "supportingStaff" as const, displayName: supportingStaffDisplayName(f) }));
    // No department (these roles are college-wide) and no designation of
    // their own to show - the role itself (e.g. "R&D", "Academics") is the
    // closest thing, same as reportRoster.ts's own-role registers. Excludes
    // the viewer's own login (relevant when a Vice Principal, itself one of
    // NON_DEPARTMENTAL_STAFF_ROLES, is browsing) - nobody edits their own
    // leave category from someone else's roster view. Also excludes anyone
    // already listed under Supporting Staff - COLLEGE_STAFF (Non-Technical)
    // is itself in NON_DEPARTMENTAL_STAFF_ROLES, so a COLLEGE_STAFF login
    // with a real SupportingStaffMember record would otherwise show up
    // twice: once correctly under Supporting Staff, once again here with
    // just its role label ("College Staff") standing in for a designation.
    const supportingStaffUids = new Set(supportingStaffList.map((f) => f.userUid));
    const institutionalStaffList = (institutionalStaffSnap?.docs ?? [])
      .filter((d) => d.id !== session.uid && !supportingStaffUids.has(d.id))
      .map((d) => {
        // Login users.name is already legalName-preferred as of write time
        // (see supporting-staff/route.ts's finalName and faculty/route.ts's
        // own equivalent) - no further precedence needed here.
        const u = d.data() as { name?: string; role?: string };
        return { userUid: d.id, displayName: u.name ?? "Unknown", department: undefined, designation: ROLE_LABELS[u.role as keyof typeof ROLE_LABELS] ?? u.role ?? "-", staffType: "institutional" as const };
      });

    const facultyIdByUid = new Map(facultyMembers.map((f) => [f.userUid!, f.facultyId]));
    const roster = await Promise.all(
      [...facultyList, ...legacyTechnicalStaffList, ...supportingStaffList, ...institutionalStaffList].map(async (f) => {
        const profile = await getOrCreateProfile(db, session.collegeId, f.userUid!);
        return {
          uid: f.userUid!,
          name: f.displayName,
          department: f.department,
          designation: f.designation,
          staffType: f.staffType,
          staffCategory: profile?.staffCategory,
          effectiveCategory: profile ? computeEffectiveCategory(profile, settings.newJoiningYears) : undefined,
        };
      })
    );
    roster.sort((a, b) => a.name.localeCompare(b.name));

    // Each department's faculty in its arranged order (Arrange Order on the HOD / Principal Staff Profiles page); the
    // roster page groups by department and keeps this order inside each group.
    const arrangedRoster = await arrangeFacultyRows(db, session.collegeId, roster, (r) => ({ department: r.department, facultyId: facultyIdByUid.get(r.uid) }));
    return NextResponse.json({ roster: arrangedRoster });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/profiles GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
