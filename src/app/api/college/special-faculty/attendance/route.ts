export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { istDateKey } from "@/lib/attendance/istTime";
import { failSportsApi } from "@/lib/sports/server";
import type { AttendanceRecord, SpecialFacultyMember } from "@/types";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "HOD", "SUPER_ADMIN", "COLLEGE_OFFICE");
    const date = new URL(request.url).searchParams.get("date") || istDateKey(new Date());
    const db = getAdminDb();

    const membersSnap = await db.collection("colleges").doc(session.collegeId).collection("specialFaculty").get();
    const members = membersSnap.docs
      .map((d) => ({ ...(d.data() as SpecialFacultyMember), id: d.id }))
      .sort((a, b) => (a.name ?? "").localeCompare(b.name ?? ""));

    const recordSnaps = members.length
      ? await db.getAll(
          ...members
            .filter((m) => !!m.userUid)
            .map((m) => db.collection("colleges").doc(session.collegeId).collection("attendanceRecords").doc(`${m.userUid}_${date}`))
        )
      : [];

    const byUid = new Map<string, AttendanceRecord>();
    for (const snap of recordSnaps) {
      if (snap.exists) {
        const data = snap.data() as AttendanceRecord;
        if (data.facultyId) byUid.set(data.facultyId, data);
      }
    }

    const rows = members.map((m) => {
      const rec = m.userUid ? byUid.get(m.userUid) : undefined;
      return {
        facultyId: m.id,
        userUid: m.userUid,
        name: m.name,
        email: m.email,
        mobileNo: m.mobileNo,
        departmentName: m.departmentName,
        designation: m.designation,
        status: m.status,
        attendanceStatus: rec?.status ?? "NOT_MARKED",
        checkInTime: rec?.checkIn ?? null,
        checkOutTime: rec?.checkOut ?? null,
        isWithinGeofence: rec?.checkInVerified ?? null,
        checkOutWithinGeofence: rec?.checkOutVerified ?? null,
        checkOutType: rec?.earlyCheckOut ? "EARLY" : rec?.checkOut ? "REGULAR" : null,
      };
    });

    return NextResponse.json({ date, rows });
  } catch (err) {
    return failSportsApi(err, "college/special-faculty/attendance GET");
  }
}
