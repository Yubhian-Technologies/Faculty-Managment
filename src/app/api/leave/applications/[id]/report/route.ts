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
import { toRoman } from "@/lib/academic/format";
import { semesterOfYear } from "@/lib/students/principalView";
import { pickOwnAssignment } from "@/lib/classAdjustments/rules";
import type { LeaveApplicationReport } from "@/lib/pdf/leaveApplicationTemplate";
import { LEAVE_TYPE_LABELS, type LeaveBalance, type LeaveRequest } from "@/types/leave";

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
    // Same roles as the leave request itself: the approvers, and any faculty / staff login for their OWN leave
    // (canAccessLeaveProfile below lets a person through only to their own record, or to the people they oversee).
    const session = await requireCollegeMember(
      "PANEL_MEMBER", "HOD", "PRINCIPAL", "VICE_PRINCIPAL", "COLLEGE_OFFICE", "COLLEGE_STAFF", "SPECIAL_FACULTY",
      "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D", "LIBRARY", "HOSTEL", "PD", "EXAM_CELL", "WEBMASTER", "HR",
      "THEATRE_ADMIN", "PLACEMENT_DEPT"
    );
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
    const subs = [...(req.periodSubstitutions ?? [])].sort((a, b) => a.date.localeCompare(b.date) || a.periodNumber - b.periodNumber);
    // Class (year - course - semester - branch - section), and who covers it with their department and own subject.
    const slotIds = [...new Set(subs.map((p) => p.timetableSlotId).filter(Boolean))];
    const sectionIds = [...new Set(subs.map((p) => p.sectionId).filter(Boolean))];
    const subIds = [...new Set(subs.map((p) => p.substituteFacultyId).filter(Boolean))];
    const [slotSnaps, sectionSnaps, subFacultySnaps, subAssignSnaps] = await Promise.all([
      slotIds.length ? db.getAll(...slotIds.map((i) => collegeRef.collection("timetableSlots").doc(i))) : [],
      sectionIds.length ? db.getAll(...sectionIds.map((i) => collegeRef.collection("sections").doc(i))) : [],
      subIds.length ? db.getAll(...subIds.map((i) => collegeRef.collection("facultyMembers").doc(i))) : [],
      Promise.all(subIds.map((i) => collegeRef.collection("teachingAssignments").where("facultyId", "==", i).get())),
    ]);
    const slotOf = new Map(slotSnaps.filter((x) => x.exists).map((x) => [x.id, x.data() as { semester?: number | null; year?: number }]));
    const sectionOf = new Map(sectionSnaps.filter((x) => x.exists).map((x) => [x.id, x.data() as { name?: string; year?: number; courseName?: string; department?: string }]));
    const deptOf = new Map(subFacultySnaps.filter((x) => x.exists).map((x) => [x.id, String((x.data() as { department?: string }).department ?? "")]));
    type Own = { sectionId?: string; isPast?: boolean; subjectName?: string; subjectType?: string };
    const ownOf = new Map(subIds.map((id, i) => [id, subAssignSnaps[i].docs.map((d) => d.data() as Own).filter((a) => !a.isPast)]));
    const classLabel = (p: (typeof subs)[number]) => {
      const sec = sectionOf.get(p.sectionId);
      const slot = slotOf.get(p.timetableSlotId);
      const year = Number(slot?.year ?? sec?.year) || 0;
      const sem = slot?.semester ? semesterOfYear(Number(slot.semester)) : 0;
      return [year ? toRoman(year) : "", sec?.courseName ?? "", sem ? `${toRoman(sem)} Sem` : "", sec?.department ?? "", sec?.name ?? p.sectionName ?? ""].filter(Boolean).join(" - ");
    };
    const adjustments = subs
      .map((p) => ({
        name: p.substituteFacultyName,
        date: dmy(p.date),
        className: classLabel(p),
        subject: p.subjectName ?? "",
        time: [p.startTime, p.endTime].filter(Boolean).join(" to "),
        toDepartment: deptOf.get(p.substituteFacultyId) ?? "",
        // The covering faculty's own subject in that section; when they only take attendance there (they do not teach
        // the section, or it is a lab) the period stays under the original faculty's subject.
        toSubject: pickOwnAssignment((ownOf.get(p.substituteFacultyId) ?? []).filter((a) => a.sectionId === p.sectionId && a.subjectType !== "PRACTICAL"))?.subjectName ?? (p.subjectName ?? ""),
        period: `P${p.periodNumber}`,
        // The substitute's own answer; a period nobody was asked about (set by the HOD) stands with the approved leave.
        status: STATUS_LABELS[
          req.adjustmentRequests
            ?.filter((a) => a.kind === "SUBSTITUTE" && a.assigneeFacultyId === p.substituteFacultyId)
            .flatMap((a) => a.periods ?? [])
            .find((x) => x.date === p.date && x.timetableSlotId === p.timetableSlotId)?.status ?? "ACCEPTED"
        ],
      }));
    // Who gave the final approval (the highest tier that approved) and their designation.
    const finalTier = ([["management", req.managementAction, "Management"], ["principal", req.principalAction, "Principal"], ["hod", req.hodAction, "Head of the Department"]] as const)
      .find(([, a]) => a?.action === "APPROVED");
    const finalAction = finalTier?.[1];
    let approvedByDesignation = finalTier?.[2] ?? "";
    if (finalAction?.by) {
      const [fm, um] = await Promise.all([
        collegeRef.collection("facultyMembers").where("userUid", "==", finalAction.by).limit(1).get(),
        collegeRef.collection("users").doc(finalAction.by).get(),
      ]);
      approvedByDesignation = (fm.docs[0]?.data() as Person | undefined)?.designation || (um.data() as Person | undefined)?.designation || approvedByDesignation;
    }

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
      leaveCategory: req.leaveTypeCode ? LEAVE_TYPE_LABELS[req.leaveTypeCode] ?? req.leaveTypeCode : "Other",
      leaveAddress: req.placeOfVisit ?? "",
      adjustments,
      credit,
      balance,
      approvedByName: finalAction?.byName ?? "",
      approvedByDesignation,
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
