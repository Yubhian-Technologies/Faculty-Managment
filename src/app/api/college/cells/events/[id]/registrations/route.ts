export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { ApprovalError } from "@/lib/approvals";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { actingUser, failure, readJson } from "@/lib/http/collegeRoute";
import { listRegistrations, markAttendance, type AttendanceEntry } from "@/lib/cells/registrationService";

type Ctx = { params: Promise<{ id: string }> };

// Registration management: the list of registrations (GET: also the HOD, Principal and Vice Principal, view only; `canMark` / `canManage` say what this login may change; a department's coordinator gets only their department's students) and attendance (PATCH {entries: [{studentId, status, remark?}]}; status
// PRESENT | LATE | ABSENT, or null to clear), for the coordinator who raised the event and the forum's Faculty Head.
export async function GET(_request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const { id } = await params;
    return NextResponse.json(await listRegistrations(db, await actingUser(db, session), id));
  } catch (err) {
    return failure(err, "college/cells/events/[id]/registrations GET");
  }
}

export async function PATCH(request: Request, { params }: Ctx) {
  try {
    const session = await requireCollegeMember("PANEL_MEMBER");
    const db = getAdminDb();
    const { id } = await params;
    const body = (await readJson(request)) as { entries?: unknown; studentId?: unknown; checkedIn?: unknown };
    let entries: AttendanceEntry[];
    if (Array.isArray(body.entries)) {
      entries = body.entries.map((raw) => {
        const e = raw as { studentId?: unknown; status?: unknown; remark?: unknown };
        if (typeof e?.studentId !== "string" || !e.studentId) throw new ApprovalError("INVALID", "Choose a student.", 400);
        if (e.status !== null && e.status !== "PRESENT" && e.status !== "LATE" && e.status !== "ABSENT") throw new ApprovalError("INVALID", "Choose Present, Late or Absent.", 400);
        return { studentId: e.studentId, status: e.status, ...(typeof e.remark === "string" ? { remark: e.remark } : {}) };
      });
    } else if (typeof body.studentId === "string" && typeof body.checkedIn === "boolean") {
      entries = [{ studentId: body.studentId, status: body.checkedIn ? "PRESENT" : null }];
    } else throw new ApprovalError("INVALID", "Choose a student.", 400);
    const { saved } = await markAttendance(db, await actingUser(db, session), id, entries);
    return NextResponse.json({ ok: true, saved });
  } catch (err) {
    return failure(err, "college/cells/events/[id]/registrations PATCH");
  }
}
