export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { isStuckTransfer } from "@/lib/transferClaim";
import { facultyManageableDepartmentNames, getHodDepartmentScope } from "@/lib/departments/scope";
import { getDepartmentHeadUids, notify } from "@/lib/notify";
import { transferBlockers } from "@/lib/faculty/transfer";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { isTransferableStaff, staffNameOf, type StaffTransferRec, type StaffTransferRequest } from "@/lib/supportingStaff/transfer";

// HOD requests to move a Department staff member to another department (lib/supportingStaff/transfer.ts). Nothing changes
// until the target department's HOD accepts. Supporting staff have no teaching assignments or counselees, so there is no handover.
// GET  -> { staff, departments, sent, received }
// POST { staffId, toDepartmentId, reason } -> sends the request to the target department's HOD.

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
    const session = await requireCollegeMember("HOD");
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
    const names = facultyManageableDepartmentNames(scope);
    const [staffSnap, deptSnap, reqSnap] = await Promise.all([
      college.collection("supportingStaff").get(),
      college.collection("departments").get(),
      college.collection("supportingStaffTransferRequests").get(),
    ]);
    const staff = staffSnap.docs
      .map((d) => ({ id: d.id, s: d.data() as StaffTransferRec }))
      .filter(({ s }) => names.includes(s.department ?? "") && isTransferableStaff(s) && s.userUid !== session.uid)
      .map(({ id, s }) => ({ id, name: staffNameOf(s), department: s.department ?? "" }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const departments = deptSnap.docs.map((d) => ({ id: d.id, name: String(d.get("name") ?? "") })).filter((d) => d.name).sort((a, b) => a.name.localeCompare(b.name));
    const all = reqSnap.docs
      .map((d) => {
        const r = d.data() as Omit<StaffTransferRequest, "requestedAt"> & { requestedAt?: { toMillis?: () => number } };
        return { ...r, id: d.id, requestedAt: r.requestedAt?.toMillis?.() ?? 0, stuck: isStuckTransfer(d.data()) };
      })
      .sort((a, b) => b.requestedAt - a.requestedAt);
    return NextResponse.json({
      staff, departments,
      sent: all.filter((r) => names.includes(r.fromDepartment)).slice(0, 50),
      received: all.filter((r) => scope.ownDepartmentNames.includes(r.toDepartment) && r.status !== "CANCELLED").slice(0, 50),
    });
  } catch (err) {
    return fail(err, "supporting-staff/transfer-requests GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember("HOD");
    const body = (await readJsonBody(request)) as { staffId?: unknown; toDepartmentId?: unknown; reason?: unknown };
    const staffId = typeof body.staffId === "string" ? body.staffId.trim() : "";
    const toId = typeof body.toDepartmentId === "string" ? body.toDepartmentId.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
    if (!staffId) return NextResponse.json({ error: "Select a staff member." }, { status: 400 });
    if (!toId) return NextResponse.json({ error: "Select the department to move them to." }, { status: 400 });
    if (!reason) return NextResponse.json({ error: "Enter a reason." }, { status: 400 });

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const names = facultyManageableDepartmentNames(await getHodDepartmentScope(db, session.collegeId, session.uid));
    const [snap, toSnap] = await Promise.all([college.collection("supportingStaff").doc(staffId).get(), college.collection("departments").doc(toId).get()]);
    const rec = snap.data() as StaffTransferRec | undefined;
    if (!rec || !names.includes(rec.department ?? "")) return NextResponse.json({ error: "Staff member not found. They may not be in your department." }, { status: 404 });
    if (!toSnap.exists) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
    const name = staffNameOf(rec);
    const fromDepartment = rec.department ?? "";
    const toDepartment = String(toSnap.get("name") ?? "").trim();
    if (!isTransferableStaff(rec)) return NextResponse.json({ error: `${name} is resigned, retired or inactive, or belongs to an office unit instead of a department.` }, { status: 409 });
    if (!toDepartment || toDepartment.toLowerCase() === fromDepartment.toLowerCase()) return NextResponse.json({ error: `${name} is already in ${toDepartment || "that department"}.` }, { status: 409 });

    const blockers = await transferBlockers(db, session.collegeId, rec.userUid ?? null, fromDepartment, rec.departmentId);
    if (blockers.length) {
      return NextResponse.json({ error: `${name} holds a post in ${fromDepartment} (${blockers.map((b) => b.detail).filter(Boolean).join(", ")}). Change the post in Role Assignments first, then transfer.` }, { status: 409 });
    }
    const heads = await getDepartmentHeadUids(db, session.collegeId, toDepartment);
    if (heads.length === 0) return NextResponse.json({ error: `${toDepartment} has no HOD to accept the transfer. Assign one in Role Assignments first.` }, { status: 409 });
    const open = await college.collection("supportingStaffTransferRequests").where("staffId", "==", staffId).get();
    if (open.docs.some((d) => d.get("status") === "PENDING" || d.get("status") === "PROCESSING")) {
      return NextResponse.json({ error: `A transfer request for ${name} is already waiting.` }, { status: 409 });
    }

    const actor = ((await college.collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const doc: StaffTransferRequest = {
      staffId, staffName: name, fromDepartment, toDepartment, toDepartmentId: toId, reason,
      status: "PENDING", requestedBy: session.uid, requestedByName: actor, requestedAt: new Date(),
    };
    const ref = await college.collection("supportingStaffTransferRequests").add(doc);
    for (const uid of heads) {
      await notify(db, session.collegeId, uid, "STAFF_TRANSFERRED", "Transfer Request", `${actor || "The HOD"} asks to move ${name} from ${fromDepartment} to ${toDepartment}. Accept or reject it.`, "/hod/supporting-staff/transfer").catch(() => undefined);
    }
    await writeAuditLogSafe(db, session.collegeId, {
      action: "STAFF_TRANSFER_REQUESTED", performedBy: session.uid, performedByName: actor, targetId: staffId,
      details: { name, from: fromDepartment, to: toDepartment, reason },
    });
    return NextResponse.json({ ok: true, id: ref.id });
  } catch (err) {
    return fail(err, "supporting-staff/transfer-requests POST");
  }
}
