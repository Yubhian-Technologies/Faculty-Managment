export const dynamic = "force-dynamic";

import { expireFacultySlots } from "@/lib/timetable/facultySlots";
import { stampTimetableAdminUpdate } from "@/lib/timetable/adminStamp";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { hodOwnsYear } from "@/lib/departments/hodYear";
import { isTimetableIncharge } from "@/lib/departments/timetableIncharge";
import { hasOpenDraftToday, OPEN_DRAFT_DELETE_MESSAGE } from "@/lib/studentAttendance/openDraft";

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // VICE_PRINCIPAL included to match the sibling draft/publish routes -
    // see timetable-slots/route.ts POST's own comment for why.
    const session = await requireCollegeMember("HOD", "PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "PANEL_MEMBER", "COLLEGE_STAFF");
    const { id } = await params;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("timetableSlots").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });

    const slot = snap.data() as { department?: string; courseId?: string; year?: number } | undefined;

    if (session.role === "HOD") {
      const scope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      if (!slot?.department || !(await hodOwnsYear(db, session.collegeId, scope, slot))) {
        return NextResponse.json({ error: "That timetable slot is not in your department" }, { status: 403 });
      }
    } else if (session.role === "PANEL_MEMBER" || session.role === "COLLEGE_STAFF") {
      const ok = slot?.courseId && slot.year != null
        ? await isTimetableIncharge(db, session.collegeId, session.uid, slot.courseId, slot.year)
        : false;
      if (!ok) {
        return NextResponse.json({ error: "You are not the Timetable Incharge for this course and year." }, { status: 403 });
      }
    }

    // A faculty member with this exact period open today would be left unable to save it.
    const slotKey = snap.data() as { assignmentId?: string; periodNumber?: number };
    if (slotKey.assignmentId && await hasOpenDraftToday(db, session.collegeId, slotKey.assignmentId, slotKey.periodNumber)) {
      return NextResponse.json({ error: OPEN_DRAFT_DELETE_MESSAGE }, { status: 409 });
    }

    // An elective batch's period sits in every section of the batch: removing it removes them all (same group, batch, day, period).
    const elective = snap.data() as { electiveGroupId?: string; electiveBatch?: string; day?: string; periodNumber?: number; semester?: number | null };
    const siblings = elective.electiveGroupId && elective.electiveBatch
      ? (await db.collection("colleges").doc(session.collegeId).collection("timetableSlots").where("electiveGroupId", "==", elective.electiveGroupId).get()).docs
          .filter((d) => d.id !== id && d.get("electiveBatch") === elective.electiveBatch && d.get("day") === elective.day
            && d.get("periodNumber") === elective.periodNumber && (d.get("semester") ?? null) === (elective.semester ?? null))
      : [];
    for (const sib of siblings) {
      const key = sib.data() as { assignmentId?: string; periodNumber?: number };
      if (key.assignmentId && await hasOpenDraftToday(db, session.collegeId, key.assignmentId, key.periodNumber)) {
        return NextResponse.json({ error: OPEN_DRAFT_DELETE_MESSAGE }, { status: 409 });
      }
    }

    await ref.delete();
    await stampTimetableAdminUpdate(db, session.collegeId, (snap.data() as { sectionId?: string } | undefined)?.sectionId, session);
    for (const sib of siblings) {
      await sib.ref.delete();
      await stampTimetableAdminUpdate(db, session.collegeId, sib.get("sectionId"), session);
    }
    expireFacultySlots(session.collegeId);
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[timetable-slots/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
