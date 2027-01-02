export const dynamic = "force-dynamic";

import { badBodyResponse, readJsonBody } from "@/lib/http/readJsonBody";
import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { FieldValue } from "firebase-admin/firestore";
import { requirePasswordConfirm } from "@/lib/auth/passwordConfirm";

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    // Courses themselves (catalogId/isActive) stay Principal/VP/Super Admin
    // only, same as course-catalog/[id]/route.ts's own split - Academics
    // may only attach a syllabus document, never re-point or deactivate the
    // course itself.
    const session = await requireCollegeMember("PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "ACADEMICS");
    const { id } = await params;
    const body = (await readJsonBody(request)) as {
      catalogId?: string;
      isActive?: boolean;
      syllabusUrls?: Record<string, string>;
    };

    if (session.role === "ACADEMICS" && (body.catalogId != null || body.isActive != null)) {
      return NextResponse.json(
        { error: "Only the Principal, Vice Principal or College Admin can change a course's details. Academics can attach its syllabus." },
        { status: 403 }
      );
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);
    const ref = collegeRef.collection("courses").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });

    const updates: Record<string, unknown> = { updatedAt: new Date() };

    // Re-pointing a course to a different catalog entry re-derives its
    // name/code/duration from the catalog - never from free-typed input.
    if (body.catalogId != null) {
      const catalogSnap = await collegeRef.collection("courseCatalog").doc(body.catalogId).get();
      if (!catalogSnap.exists) {
        return NextResponse.json({ error: "Selected course is not in the catalog" }, { status: 400 });
      }
      const catalog = catalogSnap.data() as { name: string; code: string; durationYears: number };
      const departmentId = (snap.data() as { departmentId?: string }).departmentId;

      const dupe = await collegeRef.collection("courses")
        .where("departmentId", "==", departmentId)
        .where("catalogId", "==", body.catalogId)
        .limit(2)
        .get();
      if (dupe.docs.some((d) => d.id !== id)) {
        return NextResponse.json({ error: "This course is already added to the department" }, { status: 409 });
      }

      updates.catalogId = body.catalogId;
      updates.name = catalog.name;
      updates.code = catalog.code;
      updates.durationYears = Number(catalog.durationYears);
    }

    if (body.isActive != null) updates.isActive = body.isActive;

    // Merged key-by-key (dot-notation) - a single-regulation syllabus
    // upload must never wipe out another regulation's already-uploaded
    // syllabus, same reasoning as regulationDocumentUrls on
    // course-catalog/[id]/route.ts.
    if (body.syllabusUrls != null) {
      for (const [reg, url] of Object.entries(body.syllabusUrls)) {
        updates[`syllabusUrls.${reg}`] = url;
      }
    }

    await ref.update(updates);
    return NextResponse.json({ success: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[courses/[id] PATCH]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await requireCollegeMember("PRINCIPAL", "SUPER_ADMIN");
    // A critical delete: the person's own password again (lib/auth/passwordConfirm.ts).
    const passwordRefused = await requirePasswordConfirm(request, session.uid);
    if (passwordRefused) return passwordRefused;
    const { id } = await params;

    const db = getAdminDb();
    const ref = db.collection("colleges").doc(session.collegeId).collection("courses").doc(id);
    const snap = await ref.get();
    if (!snap.exists) return NextResponse.json({ error: "Record not found. It may have been deleted." }, { status: 404 });

    const collegeRefForChecks = db.collection("colleges").doc(session.collegeId);
    const [sectionsUsingCourse, subjectsUsingCourse, instancesUsingCourse] = await Promise.all([
      collegeRefForChecks.collection("sections").where("courseId", "==", id).limit(1).get(),
      collegeRefForChecks.collection("subjects").where("courseId", "==", id).limit(1).get(),
      collegeRefForChecks.collection("subjectSemesterAssignments").where("courseId", "==", id).limit(1).get(),
    ]);
    if (!sectionsUsingCourse.empty) {
      return NextResponse.json(
        { error: "Cannot delete a course that has sections. Remove its sections first." },
        { status: 409 }
      );
    }
    // A course with no Sections yet can still already have Master Subjects
    // (and department instances made from them) defined against it - deleting
    // it out from under those would orphan every one of them (courseId
    // pointing at nothing). Same reasoning as the Sections check above, just
    // for the two other collections that key off courseId.
    if (!subjectsUsingCourse.empty) {
      return NextResponse.json(
        { error: "Cannot delete a course that has subjects. Remove its subjects first." },
        { status: 409 }
      );
    }
    if (!instancesUsingCourse.empty) {
      return NextResponse.json(
        { error: "Cannot delete a course that has subjects assigned to a department's semester. Unassign them first." },
        { status: 409 }
      );
    }

    const timingsSnap = await db
      .collection("colleges")
      .doc(session.collegeId)
      .collection("courseYearTimings")
      .where("courseId", "==", id)
      .get();
    const batch = db.batch();
    timingsSnap.docs.forEach((d) => batch.delete(d.ref));
    batch.delete(ref);

    // Clean up the owning department's per-catalog cross-listing override for
    // this course (Department.courseScopes[catalogId]) - creating a course
    // seeds this from the department's flat secondaryDepartments (see
    // courses/route.ts POST), and nothing ever cleared it back out on
    // delete. Left behind, it keeps granting the SAME cross-listing/feed
    // access (fedYears, resolveDepartmentCourseScope) for a catalog
    // programme the department no longer even offers - e.g. a shared-first-
    // year department's stray M.Tech override silently surviving after its
    // (sectionless, so deletable) M.Tech course was removed, invisible in
    // the Department page's own UI (which only shows scopes with a live
    // Course doc) but still live in every scope-resolution code path.
    const courseData = snap.data() as { departmentId?: string; catalogId?: string };
    if (courseData.departmentId && courseData.catalogId) {
      const deptRef = db.collection("colleges").doc(session.collegeId).collection("departments").doc(courseData.departmentId);
      const deptSnap = await deptRef.get();
      if (deptSnap.exists) {
        batch.update(deptRef, {
          [`courseScopes.${courseData.catalogId}`]: FieldValue.delete(),
          updatedAt: new Date(),
        });
      }
    }

    await batch.commit();

    return NextResponse.json({ success: true });
  } catch (err) {
    const badBody = badBodyResponse(err);
    if (badBody) return badBody;
    if (err instanceof Error && (err.message === "UNAUTHORIZED" || err.message === "NO_COLLEGE_CONTEXT")) {
      return NextResponse.json({ error: "You do not have access, or your session has expired. Sign in again to continue." }, { status: 401 });
    }
    console.error("[courses/[id] DELETE]", err);
    return NextResponse.json({ error: "Unable to complete the request. Try again; if it continues, contact the administrator." }, { status: 500 });
  }
}
