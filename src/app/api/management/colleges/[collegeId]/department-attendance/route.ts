export const dynamic = "force-dynamic";

import { NOT_CHECKED_IN_REMARK } from "@/lib/attendance/pendingDay";
import { NextResponse } from "next/server";
import { requireManagement } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { arrangeFacultyRows } from "@/lib/faculty/facultyOrder";
import { closeMissedCheckouts, toAttendanceDate } from "@/lib/attendance/closeMissedCheckouts";
import { isSunday } from "@/lib/attendance/attendanceWindow";
import { earliestRegistration, phoneRegistrations } from "@/lib/attendance/phoneRegistrations";
import { unavailableFacultyUidsOrNone } from "@/lib/auth/readOnlyFacultyLookup";
import { istMidnightUTC, parseISTDateParam } from "@/lib/attendance/istTime";
import type { AttendanceRecord } from "@/types";
import { officeGroupSet } from "@/lib/faculty/officeOnly";

interface RosterEntry {
  uid: string;
  name: string;
  role: "PANEL_MEMBER" | "HOD";
  // Course id(s) this faculty has an explicit teaching assignment under,
  // matched by courseId (not the free-text courseName - see
  // /api/college/attendance/report for why). Empty when not yet
  // disambiguated - the caller includes them under any course rather than
  // hiding a real department member, same rule as the Principal's own
  // Attendance Report page uses.
  courseIds?: string[];
  // AttendanceStatus, or a synthetic value for "no record exists yet for the
  // day": "NOT_REGISTERED" (never registered their face) or "NOT_MARKED"
  // (registered, hasn't checked in *today* yet). A past day with no record
  // derives to ABSENT (or HOLIDAY on a Sunday) once on/after that person's
  // face-registration date - see /api/college/attendance/report for the
  // full rationale.
  status: string;
  checkIn: string | null;
  checkOut: string | null;
  checkInVerified: boolean;
  checkOutVerified: boolean;
  // HOD-granted exception for this specific day - see
  // /api/college/attendance/report and lib/attendance/lateStatus.ts.
  permittedCheckInTime: string | null;
  lateAfter?: string | null;
  registered: boolean;
  // The reason an HOD/Principal/VP wrote when manually marking/correcting
  // this record, or the auto-generated explanation when a day gets
  // corrected/derived to Absent - visible to Management here too, not just
  // the person's own view.
  remarks: string | null;
}

// MANAGEMENT is read-only - this route only implements GET.
// Same attendanceRecords/teachingAssignments/facultyMembers cross-reference
// and courseId-matching rule as /api/college/attendance/report (session-
// scoped, unreachable by Management), just resolved by an explicit collegeId
// + department name param, and restricted to that one department (HOD +
// Faculty only) instead of the whole college.
export async function GET(request: Request, { params }: { params: Promise<{ collegeId: string }> }) {
  try {
    await requireManagement();
    const { collegeId } = await params;
    const { searchParams } = new URL(request.url);
    const department = searchParams.get("department");
    if (!department) {
      return NextResponse.json({ error: "department is required" }, { status: 400 });
    }
    const { start, end, docSuffix } = parseISTDateParam(searchParams.get("date"));

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(collegeId);

    const usersSnap = await collegeRef.collection("users")
      .where("department", "==", department)
      .where("role", "in", ["PANEL_MEMBER", "HOD"])
      .get();

    const uidToRegisteredAt = new Map<string, Date | null>();
    // A registered phone counts like a face (phoneRegistrations.ts).
    const phones = await phoneRegistrations(db, collegeId);
    const unavailable = await unavailableFacultyUidsOrNone(db, collegeId);
    const officeGroup = (await officeGroupSet(db, collegeId)).uids; // College / Admin faculty: the College Office's alone
    const roster: RosterEntry[] = usersSnap.docs.filter((d) => !unavailable.has(d.id) && !officeGroup.has(d.id)).map((d) => {
      const u = d.data() as { name?: string; role?: string; faceEmbedding?: number[]; faceRegisteredAt?: FirebaseFirestore.Timestamp };
      const role: "PANEL_MEMBER" | "HOD" = u.role === "HOD" ? "HOD" : "PANEL_MEMBER";
      if (role === "HOD") uidToRegisteredAt.set(d.id, earliestRegistration(u.faceRegisteredAt?.toDate(), phones.get(d.id)));
      return {
        uid: d.id, name: u.name ?? "", role,
        status: "NOT_MARKED", checkIn: null, checkOut: null, checkInVerified: false, checkOutVerified: false,
        permittedCheckInTime: null,
        // HOD registers directly on this same users/{uid} doc; PANEL_MEMBER
        // registers on their facultyMembers doc instead (filled in below).
        registered: role === "HOD" ? (Array.isArray(u.faceEmbedding) && u.faceEmbedding.length > 0) || phones.has(d.id) : false,
        remarks: null,
      };
    });

    // Faculty id of each person on the roster - the id the department's arranged order is kept by.
    const uidToFacultyMemberId = new Map<string, string>();
    if (roster.length > 0) {
      const rosterByUid = new Map(roster.map((r) => [r.uid, r]));
      const recordsSnap = await collegeRef.collection("attendanceRecords")
        .where("department", "==", department)
        .get();

      // Two passes: first collect this date's matching records (with a ref,
      // so closeMissedCheckouts can persist any correction), then apply the
      // (possibly corrected) status onto the roster.
      const pending: {
        ref: FirebaseFirestore.DocumentReference;
        resolvedDate: Date | null;
        status: string;
        checkIn: string | null;
        checkOut: string | null;
        remarks: string | null;
        holidayWork?: unknown;
        suspendedDay?: string;
        checkInVerified: boolean;
        checkOutVerified: boolean;
        permittedCheckInTime: string | null;
        lateAfter?: string | null;
        entry: RosterEntry;
      }[] = [];

      for (const doc of recordsSnap.docs) {
        const rec = doc.data() as AttendanceRecord;
        if (!rosterByUid.has(rec.facultyId)) continue;
        const d = toAttendanceDate(rec.date);
        if (!d || d < start || d >= end) continue;
        pending.push({
          ref: doc.ref,
          resolvedDate: d,
          status: rec.status,
          checkIn: rec.checkIn ?? null,
          checkOut: rec.checkOut ?? null,
          remarks: rec.remarks ?? null,
          holidayWork: rec.holidayWork, suspendedDay: rec.suspendedDay,
          checkInVerified: !!rec.checkInVerified,
          checkOutVerified: !!rec.checkOutVerified,
          permittedCheckInTime: rec.permittedCheckInTime ?? null,
          lateAfter: (rec as { lateAfter?: string }).lateAfter ?? null,
          entry: rosterByUid.get(rec.facultyId)!,
        });
      }

      await closeMissedCheckouts(db, pending);

      for (const p of pending) {
        p.entry.status = p.status;
        p.entry.checkIn = p.checkIn;
        p.entry.checkOut = p.checkOut;
        p.entry.checkInVerified = p.checkInVerified;
        p.entry.checkOutVerified = p.checkOutVerified;
        p.entry.permittedCheckInTime = p.permittedCheckInTime;
        p.entry.lateAfter = p.lateAfter;
        p.entry.remarks = p.remarks;
      }

      const facultyMembersSnap = await collegeRef.collection("facultyMembers").where("department", "==", department).get();
      for (const doc of facultyMembersSnap.docs) {
        const fm = doc.data() as { userUid?: string; faceEmbedding?: number[]; faceRegisteredAt?: FirebaseFirestore.Timestamp };
        if (!fm.userUid) continue;
        uidToFacultyMemberId.set(fm.userUid, doc.id);
        uidToRegisteredAt.set(fm.userUid, earliestRegistration(fm.faceRegisteredAt?.toDate(), phones.get(fm.userUid)));
        if (rosterByUid.get(fm.userUid)?.role === "PANEL_MEMBER") {
          rosterByUid.get(fm.userUid)!.registered = (Array.isArray(fm.faceEmbedding) && fm.faceEmbedding.length > 0) || phones.has(fm.userUid);
        }
      }

      // "No record yet" defaults to NOT_MARKED above - refine it:
      //   - Never registered at all -> NOT_REGISTERED (most actionable).
      //   - A past date, on/after their registration date -> ABSENT (or
      //     HOLIDAY if that date is a Sunday). Before registration, or
      //     today, stays NOT_MARKED.
      const todayStart = istMidnightUTC(new Date());
      for (const entry of roster) {
        if (entry.status !== "NOT_MARKED") continue;
        if (!entry.registered) {
          entry.status = "NOT_REGISTERED";
          continue;
        }
        const registeredAt = uidToRegisteredAt.get(entry.uid) ?? null;
        const regStart = registeredAt ? istMidnightUTC(registeredAt) : null;
        if (start < todayStart && regStart && start >= regStart) {
          const holiday = isSunday(start);
          entry.status = holiday ? "HOLIDAY" : "NOT_CHECKED_IN";
          if (!holiday) entry.remarks = NOT_CHECKED_IN_REMARK;
        }
      }

      const teachingSnap = await collegeRef.collection("teachingAssignments").where("department", "==", department).get();
      const facultyMemberIdToCourseIds = new Map<string, Set<string>>();
      for (const doc of teachingSnap.docs) {
        const ta = doc.data() as { facultyId?: string; courseId?: string };
        if (!ta.facultyId || !ta.courseId) continue;
        if (!facultyMemberIdToCourseIds.has(ta.facultyId)) facultyMemberIdToCourseIds.set(ta.facultyId, new Set());
        facultyMemberIdToCourseIds.get(ta.facultyId)!.add(ta.courseId);
      }

      for (const entry of roster) {
        const facultyMemberId = uidToFacultyMemberId.get(entry.uid);
        const courseIds = facultyMemberId ? facultyMemberIdToCourseIds.get(facultyMemberId) : undefined;
        entry.courseIds = courseIds ? Array.from(courseIds).sort() : [];
      }
    }

    roster.sort((a, b) => a.name.localeCompare(b.name));
    // The department's arranged faculty order (Arrange Order on the HOD / Principal Staff Profiles page).
    const arrangedRoster = await arrangeFacultyRows(db, collegeId, roster, (r) => ({ department, facultyId: uidToFacultyMemberId.get(r.uid) }));
    return NextResponse.json({ date: docSuffix, roster: arrangedRoster });
  } catch (err) {
    if (err instanceof Error && err.message === "UNAUTHORIZED") {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[management/colleges/department-attendance GET]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
