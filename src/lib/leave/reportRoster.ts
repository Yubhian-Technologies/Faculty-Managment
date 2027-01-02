import type { Firestore } from "firebase-admin/firestore";
import { withSubDepartmentNames } from "@/lib/departments/hodTree";
import { resolveHodDepartments, resolveUserDepartment } from "@/lib/budget/departmentScope";
import { isCollegeAdminRole } from "@/lib/auth/collegeAdminPaths";
import { NON_DEPARTMENTAL_STAFF_ROLES } from "@/lib/leave/nonDepartmentalStaffRoles";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { ROLE_LABELS } from "@/types";
import type { Department, FacultyMember, FMSUser, SupportingStaffMember, UserRole } from "@/types";
import { officeGroupSet } from "@/lib/faculty/officeOnly";
import { unitHeadStaff } from "@/lib/officeUnits/server";

export interface ReportPerson {
  uid: string;
  employeeId: string;
  name: string;
  role: string;
}

export interface ReportRoster {
  department: Department;
  people: ReportPerson[];
}

// Principal/VP-only: every login holding this one specific non-departmental
// role (Vice Principal, College Office, Academics, ...), college-wide (no
// department to scope by) - each such role gets its own card/register on the
// Leave History page rather than one combined list. The viewer's own login
// is excluded, same as an HOD never sees themself in their own department's
// register. `department` in the ReportRoster this feeds isn't real (there
// is none) and is never read by the pages that consume it - see
// LeaveHistoryReport's employeeHrefBase/apiUrl, which source the page title
// elsewhere - so a lightweight placeholder is enough to satisfy the shape.
export async function resolveStaffReportRoster(
  db: Firestore,
  collegeId: string,
  session: { role: string; uid: string },
  role: UserRole
): Promise<ReportRoster> {
  const usersSnap = await db.collection("colleges").doc(collegeId).collection("users")
    .where("role", "==", role)
    .get();

  const people: ReportPerson[] = usersSnap.docs
    .filter((d) => d.id !== session.uid)
    // A COLLEGE_STAFF login with a real department already appears in that
    // department's own register (resolveReportRoster above now includes
    // Supporting Staff) - excluded here so it isn't double-listed, same
    // reasoning as the analogous exclusion in /api/leave/profiles.
    .filter((d) => !(role === "COLLEGE_STAFF" && (d.data() as FMSUser).department))
    .map((d) => {
      const u = d.data() as FMSUser;
      return { uid: d.id, employeeId: u.employeeId ?? "-", name: u.name, role: u.role };
    });

  return {
    department: { id: role, name: ROLE_LABELS[role] } as Department,
    people,
  };
}

// Shared by the monthly and yearly leave-history-report routes:
//  - PRINCIPAL/VICE_PRINCIPAL: pass ?departmentId=... (any real department
//    id), or one of NON_DEPARTMENTAL_STAFF_ROLES's role codes (e.g.
//    "ACADEMICS") for that role's own college-wide register instead (see
//    resolveStaffReportRoster).
//  - HOD: no departmentId needed - self-resolves their own department, and
//    is excluded from their own roster (only their faculty's history).
//  - COLLEGE_STAFF / LIBRARY: an office unit's head gets their unit's staff, whatever departmentId says.
export async function resolveReportRoster(
  db: Firestore,
  collegeId: string,
  session: { role: string; uid: string; realRole?: string | null },
  searchParams: URLSearchParams
): Promise<ReportRoster | { error: string; status: number }> {
  if (session.role === "COLLEGE_STAFF" || session.role === "LIBRARY") {
    const staff = await unitHeadStaff(db, collegeId, session.uid);
    if (staff.length === 0) return { error: "You do not have access to this action.", status: 403 };
    const unit = [...new Set(staff.map((s) => s.unit))].join(", ");
    return {
      department: { id: "office-unit", name: unit } as Department,
      people: staff.map((s) => ({ uid: s.uid, employeeId: s.employeeId || "-", name: s.name, role: "COLLEGE_STAFF" })),
    };
  }

  const collegeRef = db.collection("colleges").doc(collegeId);

  const requestedDeptId = searchParams.get("departmentId");
  if (session.role !== "HOD" && NON_DEPARTMENTAL_STAFF_ROLES.includes(requestedDeptId as UserRole)) {
    return resolveStaffReportRoster(db, collegeId, session, requestedDeptId as UserRole);
  }

  let department: Department;
  let includeHod = true;

  if (session.role === "HOD") {
    includeHod = false;
    // The department this HOD HEADS, not the one their own login says they teach in (a College Admin working as
    // "HOD - <dept>" has no department of their own at all - that left the register empty). resolveHodDepartments is the
    // same answer every other HOD page uses: the HOD seats / delegated departments, narrowed by the "Working as" pick.
    // A head of several departments without a pick keeps their own department when it is one of them, as before.
    const headed = await resolveHodDepartments(db, collegeId, session.uid);
    const own = (await resolveUserDepartment(db, collegeId, session.uid)).trim();
    const deptName = headed.includes(own) ? own : headed[0] ?? own;
    if (!deptName) return { error: "No department assigned", status: 400 };
    const deptSnap = await collegeRef.collection("departments").where("name", "==", deptName).limit(1).get();
    if (deptSnap.empty) return { error: "Department not found. It may have been deleted.", status: 404 };
    department = { id: deptSnap.docs[0].id, ...deptSnap.docs[0].data() } as Department;
    // A real HOD never sees their own row here. A College Admin working as that HOD is not the department's HOD, so
    // the HOD's own leave belongs in the list (a Principal sees it too).
    if (isCollegeAdminRole(session.realRole) && department.hodUid && department.hodUid !== session.uid) includeHod = true;
  } else {
    const departmentId = searchParams.get("departmentId");
    if (!departmentId) return { error: "departmentId is required", status: 400 };
    const deptSnap = await collegeRef.collection("departments").doc(departmentId).get();
    if (!deptSnap.exists) return { error: "Department not found. It may have been deleted.", status: 404 };
    department = { id: deptSnap.id, ...deptSnap.data() } as Department;
  }

  // An HOD whose department has sub-departments registers the whole tree; everyone else just their department.
  const rosterNames = session.role === "HOD" ? (await withSubDepartmentNames(db, collegeId, [department.name])).slice(0, 30) : [department.name];
  const [facultySnap, supportingStaffSnap, hodUserSnap] = await Promise.all([
    collegeRef.collection("facultyMembers").where("department", "in", rosterNames).get(),
    // Same department's Technical/Non-Technical Supporting Staff - without
    // this, the register only ever showed Faculty, even though Supporting
    // Staff get their own leave profile/category same as Faculty (see
    // resolveReportRoster's sibling, getOrCreateProfile via /api/leave/profiles).
    collegeRef.collection("supportingStaff").where("department", "in", rosterNames).get(),
    includeHod && department.hodUid ? collegeRef.collection("users").doc(department.hodUid).get() : Promise.resolve(null),
  ]);

  const people: ReportPerson[] = [];

  if (hodUserSnap?.exists) {
    const hod = hodUserSnap.data() as FMSUser;
    people.push({ uid: hodUserSnap.id, employeeId: hod.employeeId ?? "-", name: hod.name, role: "HOD" });
  }
  // College / Admin faculty are on the College Office's register only.
  const officeGroup = session.role === "COLLEGE_OFFICE" ? new Set<string>() : (await officeGroupSet(db, collegeId)).facultyIds;
  for (const d of facultySnap.docs) {
    const f = d.data() as FacultyMember;
    if (!f.userUid || officeGroup.has(d.id)) continue; // no login -> no leave account to report on
    // One row per login: the HOD above usually has a faculty record too.
    const listed = people.find((p) => p.uid === f.userUid);
    if (listed) {
      if (listed.employeeId === "-" && f.employeeId) listed.employeeId = f.employeeId;
      continue;
    }
    people.push({ uid: f.userUid, employeeId: f.employeeId, name: facultyDisplayName(f), role: "PANEL_MEMBER" });
  }
  for (const d of supportingStaffSnap.docs) {
    const s = d.data() as SupportingStaffMember;
    if (!s.userUid) continue; // no login -> no leave account to report on
    if (people.some((p) => p.uid === s.userUid)) continue;
    people.push({ uid: s.userUid, employeeId: s.employeeId, name: supportingStaffDisplayName(s), role: "COLLEGE_STAFF" });
  }

  // The department's people in its arranged order (Arrange Order on the HOD / Principal Staff Profiles page); the HOD and
  // Supporting Staff sit where that order puts them, or after the named faculty when it doesn't name them.
  return { department, people: await arrangeFacultyRows(db, collegeId, people, (p) => ({ department: department.name, userUid: p.uid })) };
}
