export const dynamic = "force-dynamic";

import { personDays } from "@/lib/attendance/suspendedDay";
import { loadSuspendedDays } from "@/lib/attendance/suspendedDayServer";
import { findUsersSnapshot } from "@/lib/roles/findUsersByRoles";
import { NextResponse } from "next/server";
import { requireManagement } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { closeMissedCheckouts, toAttendanceDate } from "@/lib/attendance/closeMissedCheckouts";
import { earliestRegistration, phoneRegistrations } from "@/lib/attendance/phoneRegistrations";
import { fillMissingDays } from "@/lib/attendance/fillMissingDays";
import { holidayNamesByDepartment } from "@/lib/leave/holidaysCount";
import { istMonthBounds, getISTParts } from "@/lib/attendance/istTime";
import { getWorkingDayWeightsForRole } from "@/lib/attendance/workingDays";
import type { AttendanceRecord, AttendanceSummary } from "@/types";

// MANAGEMENT is read-only - this route only implements GET.
// Same shape as GET /api/management/colleges/[collegeId]/principal-attendance,
// just resolved by that college's VICE_PRINCIPAL user instead of PRINCIPAL -
// see that route for the full rationale.
export async function GET(request: Request, { params }: { params: Promise<{ collegeId: string }> }) {
  try {
    await requireManagement();
    const { collegeId } = await params;
    const { searchParams } = new URL(request.url);
    const nowIST = getISTParts();
    const year = parseInt(searchParams.get("year") ?? String(nowIST.year), 10);
    const month = parseInt(searchParams.get("month") ?? String(nowIST.month), 10);

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(collegeId);

    const vpSnap = await findUsersSnapshot(db, collegeId, ["VICE_PRINCIPAL"], { exact: true });
    if (vpSnap.empty) {
      return NextResponse.json({ vicePrincipalName: null, registered: false, summary: null, records: [] });
    }
    const vpDoc = vpSnap.docs[0];
    const vpUid = vpDoc.id;
    const vpData = vpDoc.data() as { name?: string; department?: string; faceEmbedding?: number[]; faceRegisteredAt?: FirebaseFirestore.Timestamp };
    const vicePrincipalName = vpData.name ?? "";
    const phoneAt = (await phoneRegistrations(db, collegeId)).get(vpUid);
    const registered = (Array.isArray(vpData.faceEmbedding) && vpData.faceEmbedding.length > 0) || phoneAt !== undefined;
    const registeredAt = earliestRegistration(vpData.faceRegisteredAt?.toDate(), phoneAt);

    const summaryId = `${vpUid}_${year}_${month}`;
    const summarySnap = await collegeRef.collection("attendanceSummaries").doc(summaryId).get();
    const summary: (AttendanceSummary & { id: string }) | null = summarySnap.exists
      ? ({ id: summarySnap.id, ...summarySnap.data() } as AttendanceSummary & { id: string })
      : null;

    const recordsSnap = await collegeRef.collection("attendanceRecords").where("facultyId", "==", vpUid).get();

    const { monthStart, monthEnd } = istMonthBounds(year, month);

    const records: (AttendanceRecord & { id: string; ref: FirebaseFirestore.DocumentReference; resolvedDate: Date | null })[] = recordsSnap.docs
      .map((d) => {
        const data = d.data() as AttendanceRecord;
        return { ...data, id: d.id, ref: d.ref, resolvedDate: toAttendanceDate(data.date) };
      })
      .filter((rec) => rec.resolvedDate !== null && rec.resolvedDate >= monthStart && rec.resolvedDate < monthEnd)
      .sort((a, b) => (a.resolvedDate?.getTime() ?? 0) - (b.resolvedDate?.getTime() ?? 0));

    await closeMissedCheckouts(db, records);

    const workingDayDates = new Set(
      (await getWorkingDayWeightsForRole(db, collegeId, monthStart, monthEnd, "VICE_PRINCIPAL")).keys()
    );

    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- destructured only to omit ref/resolvedDate from the real records
    const realRecords = records.map(({ ref: _ref, resolvedDate: _resolvedDate, ...rec }) => rec);
    const filledRecords = fillMissingDays(realRecords, monthStart, monthEnd, registeredAt, {
      collegeId, facultyId: vpUid, facultyName: vicePrincipalName, department: vpData.department ?? "",
    }, new Date(), workingDayDates, (await holidayNamesByDepartment(db, collegeId, monthStart, monthEnd))(vpData.department), personDays(await loadSuspendedDays(db, collegeId), vpUid));

    return NextResponse.json({
      vicePrincipalName,
      registered,
      summary,
      records: filledRecords,
    });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[management/colleges/vice-principal-attendance GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
