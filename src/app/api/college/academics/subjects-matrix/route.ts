export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { cachedCollectionDocs } from "@/lib/firestore/sharedReads";
import { getInChunks } from "@/lib/firestore/inQuery";
import { getHodDepartmentScope, canHodEditDepartmentId } from "@/lib/departments/scope";
import { subjectDepartmentBranches } from "@/lib/subjects/subjectDepartmentBranches";
import { subjectErrorResponse } from "@/lib/subjects/http";
import { categoryLabel } from "@/lib/subjects/categoryDefinitions";
import type { Course, Department, SubjectSemesterAssignment } from "@/types";
import type { SubjectMatrixRow } from "@/lib/subjects/report/subjectMatrixReport";

export async function GET(request: Request) {
  try {
    const session = await requireCollegeMember(
      "ACADEMICS",
      "PRINCIPAL",
      "VICE_PRINCIPAL",
      "SUPER_ADMIN",
      "HOD",
      "COLLEGE_OFFICE",
      "EXAM_CELL",
    );
    const { searchParams } = new URL(request.url);
    const catalogId = searchParams.get("catalogId")?.trim() || "";
    const courseId = searchParams.get("courseId")?.trim() || "";
    const regulation = searchParams.get("regulation")?.trim() || "";
    const yearParam = searchParams.get("year");
    const semesterParam = searchParams.get("semester");
    const departmentIdsParam = (searchParams.get("departmentIds") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);

    if (!catalogId && !courseId) {
      return NextResponse.json({ error: "Select a course first." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    const [collegeSnap, deptDocs, courseDocs, categorySnap] = await Promise.all([
      collegeRef.get(),
      cachedCollectionDocs(db, session.collegeId, "departments"),
      cachedCollectionDocs(db, session.collegeId, "courses"),
      collegeRef.collection("subjectCategories").get(),
    ]);

    const categoryLabels: Record<string, string> = {};
    for (const doc of categorySnap.docs) {
      const { code, fullForm } = doc.data() as { code?: string; fullForm?: string };
      if (code && fullForm) categoryLabels[code] = fullForm;
    }

    const collegeData = (collegeSnap.data() as { name?: string; logoUrl?: string } | undefined) ?? {};
    const deptById = new Map(
      deptDocs.map((d) => [d.id, { id: d.id, ...(d.data() as Omit<Department, "id">) }]),
    );

    // Resolve all Course docs belonging to the selected catalog programme (or single courseId).
    const courses = courseDocs.map((d) => ({ id: d.id, ...(d.data() as Omit<Course, "id">) }));
    const targetCourseIds = catalogId
      ? courses.filter((c) => c.catalogId === catalogId).map((c) => c.id)
      : [courseId];

    if (targetCourseIds.length === 0) {
      return NextResponse.json({
        college: { name: collegeData.name ?? "College", logoUrl: collegeData.logoUrl },
        rows: [],
      });
    }

    // Role scoping for HOD: own + sub-departments + branches where owned subjects are taught.
    let allowedHodDeptIds: Set<string> | null = null;
    if (session.role === "HOD") {
      const hodScope = await getHodDepartmentScope(db, session.collegeId, session.uid);
      const { branches } = await subjectDepartmentBranches(db, session.collegeId, session.uid, hodScope);
      allowedHodDeptIds = new Set<string>();
      for (const [id] of deptById) {
        if (canHodEditDepartmentId(hodScope, id)) allowedHodDeptIds.add(id);
      }
      for (const b of branches) allowedHodDeptIds.add(b.departmentId);
    }

    const assignmentSnaps = await getInChunks(targetCourseIds, (chunk) =>
      collegeRef.collection("subjectSemesterAssignments").where("courseId", "in", chunk),
    );

    const yearFilter = yearParam ? Number(yearParam) : null;
    const semFilter = semesterParam ? Number(semesterParam) : null;
    const deptFilter = departmentIdsParam.length > 0 ? new Set(departmentIdsParam) : null;

    const rows: SubjectMatrixRow[] = [];
    for (const snap of assignmentSnaps) {
      const a = snap.data() as SubjectSemesterAssignment;
      if (a.isActive === false) continue;
      if (regulation && (a.regulation ?? "").trim() !== regulation) continue;
      if (yearFilter != null && Number.isFinite(yearFilter) && a.year !== yearFilter) continue;
      if (semFilter != null && Number.isFinite(semFilter) && a.semester !== semFilter) continue;

      const deptId = a.departmentId ?? "";
      if (allowedHodDeptIds && !allowedHodDeptIds.has(deptId)) continue;
      if (deptFilter && !deptFilter.has(deptId)) continue;

      const deptName = deptById.get(deptId)?.name?.trim() || a.departmentName || "General";
      const l = Number(a.lectureHours ?? 0);
      const t = Number(a.tutorialHours ?? 0);
      const p = Number(a.practicalHours ?? 0);

      rows.push({
        id: snap.id,
        subjectId: a.subjectId,
        code: a.subjectCode ?? "",
        name: a.subjectName ?? "",
        shortCode: a.shortCode,
        departmentId: deptId,
        departmentName: deptName,
        year: Number(a.year ?? 0),
        semester: Number(a.semester ?? 0),
        regulation: a.regulation ?? "",
        courseName: a.courseName ?? "",
        category: a.category,
        customCategory: a.customCategory,
        categoryName: categoryLabel(a.category, a.customCategory, categoryLabels),
        type: a.type ?? "THEORY",
        lectureHours: l,
        tutorialHours: t,
        practicalHours: p,
        hoursPerWeek: Number(a.hoursPerWeek ?? l + t + p),
        credits: Number(a.credits ?? 0),
        internalMarks: a.internalMarks,
        externalMarks: a.externalMarks,
        totalMarks: a.totalMarks,
        serialNumber: a.serialNumber,
        isNonTeachingLoad: a.isNonTeachingLoad === true,
      });
    }

    return NextResponse.json({
      college: {
        name: collegeData.name ?? "College",
        logoUrl: collegeData.logoUrl,
      },
      rows,
    });
  } catch (err) {
    return subjectErrorResponse(err, "[college/academics/subjects-matrix GET]");
  }
}
