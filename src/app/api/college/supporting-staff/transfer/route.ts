export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { transferBlockers } from "@/lib/faculty/transfer";
import { executeStaffTransfer, isTransferableStaff, staffNameOf, type StaffTransferRec } from "@/lib/supportingStaff/transfer";

// Supporting Staff transfer (College Office / Principal / VP): moves one Department staff member to another department.
// GET  -> { staff: [active Department staff with their department + transfer history], departments }
// POST { staffId, toDepartmentId, reason, effectiveDate?, dryRun? } -> only the person's link to their department changes
//   (lib/supportingStaff/transfer.ts). 409 TRANSFER_BLOCKED while they hold a post in the department they are leaving.
// The same rules as the faculty transfer (api/college/faculty/transfer).

const ROLES = ["COLLEGE_OFFICE", "PRINCIPAL", "VICE_PRINCIPAL"] as const;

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
    const session = await requireCollegeMember(...ROLES);
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const [staffSnap, deptSnap] = await Promise.all([college.collection("supportingStaff").get(), college.collection("departments").get()]);
    const staff = staffSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as StaffTransferRec) }))
      .filter(isTransferableStaff)
      .map((s) => ({
        id: s.id, name: staffNameOf(s), department: s.department ?? "", designation: s.designation ?? "", employeeId: s.employeeId ?? "",
        contact: [s.mobileNo, s.collegeEmail, s.email].filter(Boolean).join(" "), history: s.departmentHistory ?? [],
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const departments = deptSnap.docs.map((d) => ({ id: d.id, name: String(d.get("name") ?? "") })).filter((d) => d.name).sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ staff, departments });
  } catch (err) {
    return fail(err, "supporting-staff/transfer GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const body = (await readJsonBody(request)) as { staffId?: unknown; toDepartmentId?: unknown; reason?: unknown; effectiveDate?: unknown; dryRun?: unknown };
    const staffId = typeof body.staffId === "string" ? body.staffId.trim() : "";
    const toId = typeof body.toDepartmentId === "string" ? body.toDepartmentId.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    const today = istDateKey(new Date());
    const rawDate = typeof body.effectiveDate === "string" ? body.effectiveDate.trim() : "";
    if (rawDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) return NextResponse.json({ error: "Enter a valid Date of Transfer (YYYY-MM-DD)." }, { status: 400 });
    if (rawDate && rawDate > today) return NextResponse.json({ error: "Date of Transfer cannot be in the future." }, { status: 400 });
    const effectiveDate = rawDate || today;
    if (!staffId) return NextResponse.json({ error: "Select a staff member." }, { status: 400 });
    if (!toId) return NextResponse.json({ error: "Select the department to move them to." }, { status: 400 });

    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const [snap, toSnap] = await Promise.all([college.collection("supportingStaff").doc(staffId).get(), college.collection("departments").doc(toId).get()]);
    if (!snap.exists) return NextResponse.json({ error: "Staff member not found. The record may have been deleted." }, { status: 404 });
    if (!toSnap.exists) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
    const rec = snap.data() as StaffTransferRec;
    const name = staffNameOf(rec) || "This person";
    const toName = String(toSnap.get("name") ?? "").trim();
    const fromName = (rec.department ?? "").trim();
    if (!isTransferableStaff(rec)) {
      return NextResponse.json({ error: `${name} is resigned, retired or inactive, or belongs to an office unit instead of a department. Only active Department staff can be transferred.` }, { status: 409 });
    }
    if (!toName || toName.toLowerCase() === fromName.toLowerCase()) return NextResponse.json({ error: `${name} is already in ${toName || "that department"}.` }, { status: 409 });

    const blockers = await transferBlockers(db, session.collegeId, rec.userUid ?? null, fromName, rec.departmentId);
    if (body.dryRun === true) return NextResponse.json({ blockers });
    if (blockers.length) {
      return NextResponse.json({ error: `${name} holds a post in ${fromName} (${blockers.map((b) => b.detail).filter(Boolean).join(", ")}). They belong to that department, so change the post in Role Assignments first, then transfer.`, code: "TRANSFER_BLOCKED", blockers }, { status: 409 });
    }
    if (!reason) return NextResponse.json({ error: "Enter a reason." }, { status: 400 });

    const actor = ((await college.collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    await executeStaffTransfer({
      db, collegeId: session.collegeId, staffId, from: { department: fromName }, to: { department: toName, departmentId: toId },
      effectiveDate, reason, actor: { uid: session.uid, name: actor },
    });
    return NextResponse.json({ ok: true, from: fromName, to: toName, effectiveFrom: effectiveDate });
  } catch (err) {
    if (err instanceof Error && err.message === "CHANGED") return NextResponse.json({ error: "Someone changed this meanwhile. Reload and try again." }, { status: 409 });
    return fail(err, "supporting-staff/transfer POST");
  }
}
