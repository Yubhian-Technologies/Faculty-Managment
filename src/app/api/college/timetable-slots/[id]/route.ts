export const dynamic = "force-dynamic";

import { isProgramme } from "@/lib/programmes/rules";
import { stampTimetableAdminUpdate } from "@/lib/timetable/adminStamp";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { hodOwnsYear } from "@/lib/departments/hodYear";
import { isTimetableIncharge } from "@/lib/departments/timetableIncharge";
import { deleteTimetableSlotAtomically } from "@/lib/timetable/deleteSlot";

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

    if (isProgramme(snap.data() as { programme?: unknown })) {
      return NextResponse.json({ error: "Unable to remove this period here. Remove it on the Honors / Minors tab of Subject Allocation." }, { status: 409 });
    }

    // An elective batch's period sits in every section of the batch: removing it removes them all atomically.
    const elective = snap.data() as { electiveGroupId?: string; electiveBatch?: string; subjectId?: string; academicYear?: string; day?: string; periodNumber?: number; semester?: number | null };
    const siblingIds = elective.electiveGroupId && elective.electiveBatch
      ? (await db.collection("colleges").doc(session.collegeId).collection("timetableSlots").where("electiveGroupId", "==", elective.electiveGroupId).get()).docs
          .filter((d) => d.id !== id && d.get("electiveBatch") === elective.electiveBatch && d.get("subjectId") === elective.subjectId
            && (d.get("academicYear") ?? null) === (elective.academicYear ?? null) && d.get("day") === elective.day
            && d.get("periodNumber") === elective.periodNumber && (d.get("semester") ?? null) === (elective.semester ?? null))
          .map((d) => d.id)
      : [];

    const outcome = await deleteTimetableSlotAtomically(db, session.collegeId, id, siblingIds, session.uid);
    if (!outcome.ok) {
      return NextResponse.json({ error: outcome.error }, { status: outcome.status });
    }

    await Promise.all(
      outcome.deletedSectionIds.map((sId) => stampTimetableAdminUpdate(db, session.collegeId, sId, session)),
    );
    return NextResponse.json({ success: true });
  } catch (err) {
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[timetable-slots/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
