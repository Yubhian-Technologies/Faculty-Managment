export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { getDepartmentHeadUids, notify } from "@/lib/notify";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { rerouteOwnerRecords } from "@/lib/research/rerouteOwnerRecords";
import { canMarkStatus } from "@/lib/faculty/officeOnly";
import { retagPersonRecords, nextDepartmentHistory, transferBlockers, type DepartmentHistoryEntry } from "@/lib/faculty/transfer";

// Faculty transfer (College Office / Principal / VP): moves one faculty member to another department from today.
// GET  -> { faculty: [active people with their department + transfer history], departments }
// POST { facultyId, toDepartmentId, reason, dryRun? } -> only the person's link to their department changes
//   (lib/faculty/transfer.ts). 409 TRANSFER_BLOCKED while they hold a post in the department they are leaving.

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

type Fac = { name?: string; legalName?: string; honorific?: string; mobileNo?: string; collegeEmail?: string; email?: string; department?: string; departmentId?: string; designation?: string; employeeId?: string; userUid?: string; status?: string; departmentHistory?: DepartmentHistoryEntry[] };

export async function GET() {
  try {
    const session = await requireCollegeMember(...ROLES);
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const [facSnap, deptSnap] = await Promise.all([college.collection("facultyMembers").get(), college.collection("departments").get()]);
    const faculty = facSnap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Fac) }))
      .filter((f) => canMarkStatus(f.status))
      .map((f) => ({ id: f.id, name: facultyDisplayName(f) || f.name || "", department: f.department ?? "", designation: f.designation ?? "", employeeId: f.employeeId ?? "", contact: [f.mobileNo, f.collegeEmail, f.email].filter(Boolean).join(" "), history: f.departmentHistory ?? [] }))
      .sort((a, b) => a.name.localeCompare(b.name));
    const departments = deptSnap.docs.map((d) => ({ id: d.id, name: String(d.get("name") ?? "") })).filter((d) => d.name).sort((a, b) => a.name.localeCompare(b.name));
    return NextResponse.json({ faculty, departments });
  } catch (err) {
    return fail(err, "faculty/transfer GET");
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireCollegeMember(...ROLES);
    const body = (await readJsonBody(request)) as { facultyId?: unknown; toDepartmentId?: unknown; reason?: unknown; effectiveDate?: unknown; dryRun?: unknown };
    const facultyId = typeof body.facultyId === "string" ? body.facultyId.trim() : "";
    const toId = typeof body.toDepartmentId === "string" ? body.toDepartmentId.trim() : "";
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
    const today = istDateKey(new Date());
    const rawDate = typeof body.effectiveDate === "string" ? body.effectiveDate.trim() : "";
    if (rawDate && !/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
      return NextResponse.json({ error: "Enter a valid Date of Transfer (YYYY-MM-DD)." }, { status: 400 });
    }
    if (rawDate && rawDate > today) {
      return NextResponse.json({ error: "Date of Transfer cannot be in the future." }, { status: 400 });
    }
    const effectiveDate = rawDate || today;
    if (!facultyId) return NextResponse.json({ error: "Select a faculty member." }, { status: 400 });
    if (!toId) return NextResponse.json({ error: "Select the department to move them to." }, { status: 400 });
    const db = getAdminDb();
    const college = db.collection("colleges").doc(session.collegeId);
    const ref = college.collection("facultyMembers").doc(facultyId);
    const [snap, toSnap] = await Promise.all([ref.get(), college.collection("departments").doc(toId).get()]);
    if (!snap.exists) return NextResponse.json({ error: "Faculty member not found. The record may have been deleted." }, { status: 404 });
    if (!toSnap.exists) return NextResponse.json({ error: "Department not found. It may have been deleted." }, { status: 404 });
    const f = snap.data() as Fac;
    const toName = String(toSnap.get("name") ?? "").trim();
    const fromName = (f.department ?? "").trim();
    if (!canMarkStatus(f.status)) return NextResponse.json({ error: `${facultyDisplayName(f) || f.name || "This person"} is resigned, retired or inactive.` }, { status: 409 });
    if (!toName || toName.toLowerCase() === fromName.toLowerCase()) return NextResponse.json({ error: `${facultyDisplayName(f) || f.name || "This person"} is already in ${toName || "that department"}.` }, { status: 409 });
    const uid = f.userUid ?? null;
    const blockers = await transferBlockers(db, session.collegeId, uid, fromName, f.departmentId);
    if (body.dryRun === true) return NextResponse.json({ blockers });
    if (blockers.length) {
      return NextResponse.json({ error: `${facultyDisplayName(f) || f.name} holds a post in ${fromName} (${blockers.map((b) => b.detail).filter(Boolean).join(", ")}). They belong to that department, so change the post in Role Assignments first, then transfer.`, code: "TRANSFER_BLOCKED", blockers }, { status: 409 });
    }
    if (!reason) return NextResponse.json({ error: "Enter a reason." }, { status: 400 });

    const actor = ((await college.collection("users").doc(session.uid).get()).data() as { name?: string } | undefined)?.name ?? "";
    const userRef = uid ? college.collection("users").doc(uid) : null;
    await db.runTransaction(async (tx) => {
      const fresh = await tx.get(ref);
      const userSnap = userRef ? await tx.get(userRef) : null;
      const cur = fresh.data() as Fac;
      if ((cur.department ?? "").trim() !== fromName) throw new Error("CHANGED");
      const history = nextDepartmentHistory(cur.departmentHistory, { department: fromName, departmentId: cur.departmentId }, { department: toName, departmentId: toId }, effectiveDate, { byName: actor, reason });
      tx.update(ref, { department: toName, departmentId: toId, departmentHistory: history, orderRank: FieldValue.delete(), updatedAt: new Date() });
      if (userRef && userSnap?.exists) tx.update(userRef, { department: toName, ...(userSnap.get("departmentId") !== undefined ? { departmentId: toId } : {}), updatedAt: new Date() });
    });

    // Their attendance, leave and permissions move with them (originals kept in departmentBeforeTransfer).
    const retagged = uid ? await retagPersonRecords(db, session.collegeId, uid, fromName, toName).catch((e) => { console.error("[faculty/transfer retag]", e); return 0; }) : 0;
    // Their research records still waiting for review follow them: to the new department's R&D Coordinator.
    const research = uid ? await rerouteOwnerRecords(db, session.collegeId, uid).catch((e) => { console.error("[faculty/transfer research]", e); return 0; }) : 0;
    const message = `${facultyDisplayName(f) || f.name} moves from ${fromName} to ${toName} from ${effectiveDate}${reason ? ` (${reason})` : ""}. Their attendance, leave and permissions, earlier ones included, now show under ${toName}; nothing is deleted.${research ? ` ${research} research record${research === 1 ? "" : "s"} waiting for review now go to ${toName}'s R&D Coordinator.` : ""}`;
    if (uid) await notify(db, session.collegeId, uid, "FACULTY_TRANSFERRED", "Department Changed", message, "/panel/profile").catch(() => undefined);
    for (const dept of [fromName, toName]) {
      for (const hod of await getDepartmentHeadUids(db, session.collegeId, dept).catch(() => [] as string[])) {
        if (hod !== uid) await notify(db, session.collegeId, hod, "FACULTY_TRANSFERRED", "Faculty Transferred", message, "/hod/faculty").catch(() => undefined);
      }
    }
    await writeAuditLogSafe(db, session.collegeId, {
      action: "FACULTY_TRANSFERRED", performedBy: session.uid, performedByName: actor, targetId: facultyId,
      details: { name: facultyDisplayName(f) || f.name || "", researchRecordsMoved: research, recordsMovedToNewDepartment: retagged, from: fromName, to: toName, effectiveFrom: today, reason },
    });
    return NextResponse.json({ ok: true, from: fromName, to: toName, effectiveFrom: today });
  } catch (err) {
    if (err instanceof Error && err.message === "CHANGED") {
      return NextResponse.json({ error: "Someone changed this meanwhile. Reload and try again." }, { status: 409 });
    }
    return fail(err, "faculty/transfer POST");
  }
}
