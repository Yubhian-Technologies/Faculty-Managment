export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { readJsonBody } from "@/lib/http/readJsonBody";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { istDateKey } from "@/lib/attendance/istTime";
import { resolveHodDepartments, resolveUserName } from "@/lib/budget/departmentScope";
import { resolveEmployeeIdentity } from "@/lib/leave/identity";
import { OTHER_GRANTS_COL, canGrantFor, grantUses, grantsOfPerson, maternityRefusal, otherGrantsOn } from "@/lib/leave/otherGrants";
import { grantInputError, grantState } from "@/lib/leave/otherGrantRules";
import { STAFF_ROLES, leaveRouteError } from "@/lib/leave/otherGrantRoute";
import { supportingStaffDisplayName } from "@/lib/supportingStaff/supportingStaffDisplayName";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { dmy } from "@/lib/utils";
import { OTHER_LEAVE_CATEGORY_LABELS, type OtherLeaveCategory, type OtherLeaveGrant } from "@/types/leave";

interface Person { uid: string; name: string; department: string }

/** Everyone with a login this caller may enable a leave type for (students are never read). */
async function peopleFor(db: FirebaseFirestore.Firestore, collegeId: string, caller: { uid: string; role: string }): Promise<Person[]> {
  const college = db.collection("colleges").doc(collegeId);
  const depts = caller.role === "HOD" ? await resolveHodDepartments(db, collegeId, caller.uid) : null;
  const [faculty, supporting, leads] = await Promise.all([
    college.collection("facultyMembers").get(),
    college.collection("supportingStaff").get(),
    college.collection("users").where("role", "in", ["HOD", "PRINCIPAL", "VICE_PRINCIPAL"]).get(),
  ]);
  const people = new Map<string, Person>();
  const add = (uid: unknown, name: string, department: unknown) => {
    if (typeof uid !== "string" || !uid || people.has(uid)) return;
    const dept = typeof department === "string" ? department : "";
    if (depts && !depts.includes(dept)) return;
    if (uid === caller.uid && caller.role !== "PRINCIPAL") return;
    people.set(uid, { uid, name, department: dept });
  };
  for (const d of faculty.docs) {
    const f = d.data();
    if (f.status === "RESIGNED" || f.status === "RETIRED") continue;
    add(f.userUid, facultyDisplayName(f as { legalName?: string }), f.department);
  }
  for (const d of supporting.docs) add(d.get("userUid"), supportingStaffDisplayName(d.data()) || "Unknown", d.get("department"));
  for (const d of leads.docs) add(d.id, (d.get("name") as string) ?? "Unknown", d.get("department"));
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name));
}

async function withState(db: FirebaseFirestore.Firestore, collegeId: string, grants: OtherLeaveGrant[]) {
  const uses = await grantUses(db, collegeId, grants.map((g) => g.id));
  const today = istDateKey();
  return grants
    .map((g) => ({ ...g, label: OTHER_LEAVE_CATEGORY_LABELS[g.category], state: grantState(g, uses.has(g.id), today) }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

// GET ?mine=1 - the leave types enabled for the caller that can be applied for now.
// GET - (HOD, Principal, VP) the people they may enable a type for, and what has been enabled.
export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(...STAFF_ROLES);
    const db = getAdminDb();
    const enabled = await otherGrantsOn(db, session.collegeId);
    const mine = new URL(request.url).searchParams.get("mine") === "1";
    if (!enabled) return NextResponse.json({ enabled, grants: [], people: [] });
    if (mine) {
      const grants = await withState(db, session.collegeId, await grantsOfPerson(db, session.collegeId, session.uid));
      return NextResponse.json({ enabled, grants: grants.filter((g) => g.state === "AVAILABLE") });
    }
    if (!["HOD", "PRINCIPAL", "VICE_PRINCIPAL"].includes(session.role)) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }
    const [people, snap] = await Promise.all([
      peopleFor(db, session.collegeId, session),
      OTHER_GRANTS_COL(session.collegeId, db).get(),
    ]);
    const allowed = new Set(people.map((p) => p.uid));
    const grants = snap.docs.map((d) => ({ ...(d.data() as OtherLeaveGrant), id: d.id })).filter((g) => allowed.has(g.uid));
    return NextResponse.json({ enabled, people, grants: await withState(db, session.collegeId, grants) });
  } catch (err) {
    return leaveRouteError(err, "leave/other-grants GET");
  }
}

// POST { uid, category, fromDate, toDate, note? } - enable one "Other" leave type for one person.
export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const body = (await readJsonBody(request)) as { uid?: unknown; category?: unknown; fromDate?: unknown; toDate?: unknown; note?: unknown };
    const db = getAdminDb();
    const { collegeId } = session;
    if (!(await otherGrantsOn(db, collegeId))) return NextResponse.json({ error: "HOD-enabled leave types are not switched on for this college." }, { status: 403 });
    const uid = typeof body.uid === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(body.uid) ? body.uid : "";
    if (!uid) return NextResponse.json({ error: "Select a person." }, { status: 400 });
    const bad = grantInputError(body, istDateKey());
    if (bad) return NextResponse.json({ error: bad }, { status: 400 });
    const category = body.category as OtherLeaveCategory;
    const fromDate = body.fromDate as string;
    const toDate = body.toDate as string;
    if (!(await canGrantFor(db, collegeId, session, uid))) {
      return NextResponse.json({ error: "You can only enable a leave type for people in your own department." }, { status: 403 });
    }
    const identity = await resolveEmployeeIdentity(db, collegeId, uid);
    if (!identity) return NextResponse.json({ error: "Employee record not found. It may have been deleted." }, { status: 404 });
    if (category === "MATERNITY") {
      const refused = await maternityRefusal(db, collegeId, uid);
      if (refused) return NextResponse.json({ error: refused }, { status: 400 });
    }
    const existing = await withState(db, collegeId, await grantsOfPerson(db, collegeId, uid));
    if (existing.some((g) => g.state === "AVAILABLE" && g.category === category && g.fromDate <= toDate && fromDate <= g.toDate)) {
      return NextResponse.json({ error: `${OTHER_LEAVE_CATEGORY_LABELS[category]} is already enabled for these dates.` }, { status: 409 });
    }
    const name = (await resolveUserName(db, collegeId, session.uid)) || session.email || session.role;
    const note = typeof body.note === "string" ? body.note.trim().slice(0, 300) : "";
    const ref = OTHER_GRANTS_COL(collegeId, db).doc();
    const grant: Omit<OtherLeaveGrant, "id"> = {
      collegeId, uid, name: identity.name, ...(identity.department ? { department: identity.department } : {}),
      category, fromDate, toDate, ...(note ? { note } : {}), status: "OPEN",
      enabledBy: session.uid, enabledByName: name, enabledByRole: session.role, createdAt: new Date().toISOString(),
    };
    await ref.set(grant);
    await writeAuditLogSafe(db, collegeId, { action: "OTHER_LEAVE_ENABLED", performedBy: session.uid, performedByName: name, targetId: ref.id, details: { uid, category, fromDate, toDate } });
    await notify(db, collegeId, uid, "OTHER_LEAVE_ENABLED", "Leave Type Enabled",
      `${OTHER_LEAVE_CATEGORY_LABELS[category]} is enabled for you from ${dmy(fromDate)} to ${dmy(toDate)}. Apply from Apply Leave.`, "/panel/leave").catch(() => undefined);
    return NextResponse.json({ id: ref.id }, { status: 201 });
  } catch (err) {
    return leaveRouteError(err, "leave/other-grants POST");
  }
}
