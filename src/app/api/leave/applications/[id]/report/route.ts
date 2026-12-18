export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { canAccessLeaveProfile } from "@/lib/leave/access";
import { BALANCES_COL, REQUESTS_COL, balanceDocId } from "@/lib/leave/balanceEngine";
import { resolveEmployeeIdentity } from "@/lib/leave/identity";
import { isoDateKey } from "@/lib/leave/dayCounter";
import { istDateKey } from "@/lib/attendance/istTime";
import { dmy } from "@/lib/utils";
import type { LeaveApplicationReport } from "@/lib/pdf/leaveApplicationTemplate";
import type { LeaveBalance, LeaveRequest } from "@/types/leave";

type Stamp = { toDate(): Date; toMillis(): number };
const millis = (t: unknown) => (t as Stamp | undefined)?.toMillis?.() ?? 0;
const decidedAt = (r: LeaveRequest) =>
  Math.max(millis(r.hodAction?.at), millis(r.principalAction?.at), millis(r.managementAction?.at)) || millis(r.updatedAt);
const yearOf = (r: LeaveRequest) => (r.fromDate as unknown as Stamp).toDate().getFullYear();
const STATUS_LABELS = { ACCEPTED: "Approved", PENDING: "Pending", DECLINED: "Rejected" };
const deducted = (r: LeaveRequest) => Math.max(0, r.totalDays - (r.lopDays ?? 0));

// Data for the printed Leave Application form of ONE approved leave (the leave register's download). Read only.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL");
    const db = getAdminDb();
    const collegeId = session.collegeId;

    const snap = await REQUESTS_COL(collegeId, db).doc(id).get();
    if (!snap.exists) return NextResponse.json({ error: "Leave request not found. It may have been deleted." }, { status: 404 });
    const req = { id: snap.id, ...snap.data() } as LeaveRequest;

    if (!(await canAccessLeaveProfile(db, collegeId, session.role, session.uid, req.uid))) {
      return NextResponse.json({ error: "You do not have access to this action." }, { status: 403 });
    }
    if (req.status !== "APPROVED") {
      return NextResponse.json({ error: "The leave application is available once the leave is approved." }, { status: 409 });
    }
    if (req.pendingPeriodSubstitutions?.length) {
      return NextResponse.json({ error: "The leave application is available once every work adjustment is accepted." }, { status: 409 });
    }

    const collegeRef = db.collection("colleges").doc(collegeId);
    const year = yearOf(req);
    const codes = ["EL", "SL", "CL"] as const;
    const [collegeSnap, facultySnap, userSnap, identity, requestsSnap, balanceSnaps] = await Promise.all([
      collegeRef.get(),
      collegeRef.collection("facultyMembers").where("userUid", "==", req.uid).limit(1).get(),
      collegeRef.collection("users").doc(req.uid).get(),
      resolveEmployeeIdentity(db, collegeId, req.uid),
      REQUESTS_COL(collegeId, db).where("uid", "==", req.uid).get(),
      db.getAll(...codes.map((c) => BALANCES_COL(collegeId, db).doc(balanceDocId(req.uid, c, year)))),
    ]);

    const college = collegeSnap.data() as { name?: string; locationId?: string } | undefined;
    const location = college?.locationId ? (await db.collection("locations").doc(college.locationId).get()).data() : undefined;
    type Person = { designation?: string; mobileNo?: string; phone?: string };
    const faculty = facultySnap.docs[0]?.data() as Person | undefined;
    const user = userSnap.data() as Person | undefined;

    // The balance as it stood for THIS leave: today's figure, with every leave approved after it added back.
    const decided = decidedAt(req);
    const later = requestsSnap.docs
      .map((d) => ({ id: d.id, ...d.data() }) as LeaveRequest)
      .filter((r) => r.id !== req.id && r.status === "APPROVED" && yearOf(r) === year && decidedAt(r) > decided);
    const credit: LeaveApplicationReport["credit"] = { EL: null, SL: null, CL: null };
    const balance: LeaveApplicationReport["balance"] = { EL: null, SL: null, CL: null };
    codes.forEach((code, i) => {
      const b = balanceSnaps[i].data() as LeaveBalance | undefined;
      if (!b) return;
      const addBack = later.filter((r) => r.leaveTypeCode === code).reduce((n, r) => n + deducted(r), 0);
      const after = Math.max(0, (b.entitled ?? 0) - (b.used ?? 0) + addBack);
      balance[code] = after;
      credit[code] = after + (req.leaveTypeCode === code ? deducted(req) : 0);
    });

    const dateOf = (t: unknown) => dmy(isoDateKey((t as Stamp).toDate()));
    const adjustments = [...(req.periodSubstitutions ?? [])]
      .sort((a, b) => a.date.localeCompare(b.date) || a.periodNumber - b.periodNumber)
      .map((p) => ({
        name: p.substituteFacultyName,
        date: dmy(p.date),
        period: [`P${p.periodNumber}`, p.sectionName].filter(Boolean).join(" - "),
        // The substitute's own answer; a period nobody was asked about (set by the HOD) stands with the approved leave.
        status: STATUS_LABELS[
          req.adjustmentRequests
            ?.filter((a) => a.kind === "SUBSTITUTE" && a.assigneeFacultyId === p.substituteFacultyId)
            .flatMap((a) => a.periods ?? [])
            .find((x) => x.date === p.date && x.timetableSlotId === p.timetableSlotId)?.status ?? "ACCEPTED"
        ],
      }));
    const approver = (a: LeaveRequest["principalAction"]) => (a?.action === "APPROVED" ? a.byName : "");

    const report: LeaveApplicationReport = {
      collegeName: college?.name ?? "",
      place: (location as { name?: string } | undefined)?.name ?? "",
      date: req.createdAt ? dmy(istDateKey((req.createdAt as unknown as Stamp).toDate())) : "",
      name: req.employeeName || identity?.name || "",
      designation: faculty?.designation || user?.designation || "",
      department: req.department || identity?.department || "",
      phone: faculty?.mobileNo || faculty?.phone || user?.mobileNo || user?.phone || "",
      from: dateOf(req.fromDate),
      to: dateOf(req.toDate),
      days: req.totalDays,
      purpose: req.reason ?? "",
      adjustments,
      credit,
      balance,
      principalName: approver(req.principalAction),
    };
    return NextResponse.json({ report });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[leave/applications/[id]/report GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
