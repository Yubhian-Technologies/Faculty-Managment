export const dynamic = "force-dynamic";

import { NextResponse } from "next/server";
import { requireCollegeMember } from "@/lib/auth/verifySession";
import { getAdminDb } from "@/lib/firebase/admin";
import { cachedCollectionDocs } from "@/lib/firestore/sharedReads";
import { getHodDepartmentScope, canHodEditDepartmentId } from "@/lib/departments/scope";
import { subjectDepartmentBranches } from "@/lib/subjects/subjectDepartmentBranches";
import { subjectErrorResponse } from "@/lib/subjects/http";
import type { Department, Section, Subject, SubjectSemesterAssignment, TeachingAssignment } from "@/types";

export interface SubjectCurriculumRow {
  id: string;
  departmentId: string;
  departmentName: string;
  secondaryDepartmentNames: string[];
  courseId: string;
  courseName: string;
  regulation: string;
  year: number;
  semester: number;
  lectureHours: number;
  tutorialHours: number;
  practicalHours: number;
  hoursPerWeek: number;
  credits: number;
}

export interface SubjectSectionFacultyRow {
  id: string;
  departmentName: string;
  year: number;
  semester: number;
  semesterLabel: string;
  sectionId: string;
  sectionName: string;
  batch: string;
  studentCount?: number;
  facultyId: string;
  facultyName: string;
  hoursPerWeek: number;
  part?: string;
  electiveBatch?: string;
  status: "ASSIGNED" | "UNASSIGNED";
}

export interface SubjectDetailResponse {
  subject: {
    id: string;
    code: string;
    name: string;
    shortCode?: string;
    altShortCode?: string;
    courseName?: string;
    regulation?: string;
    academicYear?: string;
    category?: string;
    customCategory?: string;
    type: string;
    lectureHours: number;
    tutorialHours: number;
    practicalHours: number;
    hoursPerWeek: number;
    totalHoursPerSemester?: number | null;
    credits: number;
    internalMarks?: number;
    externalMarks?: number;
    totalMarks?: number;
    isNonTeachingLoad?: boolean;
    syllabusUrl?: string;
    syllabusFileName?: string;
    ownerDepartmentNames: string[];
  };
  curriculumAssignments: SubjectCurriculumRow[];
  sectionFacultyRows: SubjectSectionFacultyRow[];
  summary: {
    departmentCount: number;
    semesterCount: number;
    sectionCount: number;
    facultyCount: number;
    unassignedSectionCount: number;
  };
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ subjectId: string }> },
) {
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
    const { subjectId } = await context.params;
    const cleanId = subjectId?.trim();
    if (!cleanId) {
      return NextResponse.json({ error: "Subject ID is required." }, { status: 400 });
    }

    const db = getAdminDb();
    const collegeRef = db.collection("colleges").doc(session.collegeId);

    const [subjectSnap, semAssignSnap, teachingSnap, deptDocs, sectionSnap] = await Promise.all([
      collegeRef.collection("subjects").doc(cleanId).get(),
      collegeRef.collection("subjectSemesterAssignments").where("subjectId", "==", cleanId).get(),
      collegeRef.collection("teachingAssignments").where("subjectId", "==", cleanId).get(),
      cachedCollectionDocs(db, session.collegeId, "departments"),
      collegeRef.collection("sections").get(),
    ]);

    if (!subjectSnap.exists) {
      return NextResponse.json({ error: "Subject not found." }, { status: 404 });
    }

    const subj = subjectSnap.data() as Subject;
    const deptById = new Map(
      deptDocs.map((d) => [d.id, { id: d.id, ...(d.data() as Omit<Department, "id">) }]),
    );
    const deptIdByName = new Map<string, string>();
    for (const [id, d] of deptById) {
      if (d.name?.trim()) deptIdByName.set(d.name.trim().toLowerCase(), id);
    }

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

    const sectionById = new Map<string, Section & { isActive?: boolean }>();
    const activeSections: (Section & { isActive?: boolean })[] = [];
    for (const doc of sectionSnap.docs) {
      const sec = { id: doc.id, ...(doc.data() as Omit<Section, "id"> & { isActive?: boolean }) };
      sectionById.set(doc.id, sec);
      if (sec.isActive !== false) activeSections.push(sec);
    }

    const curriculumAssignments: SubjectCurriculumRow[] = [];
    for (const snap of semAssignSnap.docs) {
      const a = snap.data() as SubjectSemesterAssignment;
      if (a.isActive === false) continue;
      const deptId = a.departmentId ?? "";
      if (allowedHodDeptIds && deptId && !allowedHodDeptIds.has(deptId)) continue;

      const deptName = deptById.get(deptId)?.name?.trim() || a.departmentName || a.department || "General";
      const l = Number(a.lectureHours ?? subj.lectureHours ?? 0);
      const t = Number(a.tutorialHours ?? subj.tutorialHours ?? 0);
      const p = Number(a.practicalHours ?? subj.practicalHours ?? 0);

      curriculumAssignments.push({
        id: snap.id,
        departmentId: deptId,
        departmentName: deptName,
        secondaryDepartmentNames: a.secondaryDepartmentNames ?? [],
        courseId: a.courseId ?? subj.courseId ?? "",
        courseName: a.courseName ?? subj.courseName ?? "",
        regulation: a.regulation ?? subj.regulation ?? "",
        year: Number(a.year ?? 0),
        semester: Number(a.semester ?? 0),
        lectureHours: l,
        tutorialHours: t,
        practicalHours: p,
        hoursPerWeek: Number(a.hoursPerWeek ?? l + t + p),
        credits: Number(a.credits ?? subj.credits ?? 0),
      });
    }

    curriculumAssignments.sort(
      (a, b) =>
        a.departmentName.localeCompare(b.departmentName) ||
        a.year - b.year ||
        a.semester - b.semester,
    );

    // Map (deptName|year) -> fallback semester if teachingAssignment lacks semester
    const semByDeptYear = new Map<string, number>();
    for (const ca of curriculumAssignments) {
      const key = `${ca.departmentName.toLowerCase()}|${ca.year}`;
      if (!semByDeptYear.has(key)) semByDeptYear.set(key, ca.semester);
    }

    const sectionFacultyRows: SubjectSectionFacultyRow[] = [];
    const coveredSectionKeys = new Set<string>();

    for (const snap of teachingSnap.docs) {
      const ta = snap.data() as TeachingAssignment;
      if (ta.isPast === true || ta.crt === true) continue;

      const sec = ta.sectionId ? sectionById.get(ta.sectionId) : undefined;
      const deptName =
        (ta.departmentId ? deptById.get(ta.departmentId)?.name?.trim() : undefined) ||
        ta.department?.trim() ||
        sec?.department?.trim() ||
        "General";
      const resolvedDeptId = ta.departmentId || deptIdByName.get(deptName.toLowerCase()) || "";
      if (allowedHodDeptIds && resolvedDeptId && !allowedHodDeptIds.has(resolvedDeptId)) continue;

      const year = Number(ta.year ?? sec?.year ?? 0);
      const semNum =
        Number(ta.timetableSemester ?? ta.semester ?? semByDeptYear.get(`${deptName.toLowerCase()}|${year}`) ?? 0) || 0;
      const semLabel = ta.assignmentSemester?.trim() || (semNum > 0 ? `Sem ${semNum}` : "—");
      const sectionId = ta.sectionId ?? "";
      const sectionName = ta.sectionName?.trim() || sec?.name?.trim() || ta.section?.trim() || "—";

      if (sectionId) {
        coveredSectionKeys.add(`${sectionId}|${semNum}`);
        coveredSectionKeys.add(`${sectionId}|0`);
      }

      sectionFacultyRows.push({
        id: snap.id,
        departmentName: deptName,
        year,
        semester: semNum,
        semesterLabel: semLabel,
        sectionId,
        sectionName,
        batch: sec?.batch ?? "",
        studentCount: sec?.studentCount,
        facultyId: ta.facultyId ?? "",
        facultyName: ta.facultyName?.trim() || "Assigned Faculty",
        hoursPerWeek: Number(ta.hoursPerWeek ?? subj.hoursPerWeek ?? 0),
        part: ta.part,
        electiveBatch: ta.electiveBatch,
        status: "ASSIGNED",
      });
    }

    // Add unassigned sections from active sections matching curriculum dept + year
    for (const ca of curriculumAssignments) {
      const targetDepts =
        ca.secondaryDepartmentNames.length > 0
          ? new Set(ca.secondaryDepartmentNames.map((n) => n.trim().toLowerCase()))
          : new Set([ca.departmentName.trim().toLowerCase()]);

      for (const sec of activeSections) {
        if (ca.courseId && sec.courseId !== ca.courseId) continue;
        if (ca.year > 0 && sec.year !== ca.year) continue;
        const rawDept = (sec.department || "").trim().toLowerCase();
        const secBranches = (sec.secondaryDepartments ?? []).map((n) => n.trim().toLowerCase());
        if (!targetDepts.has(rawDept) && !secBranches.some((b) => targetDepts.has(b))) continue;

        if (coveredSectionKeys.has(`${sec.id}|${ca.semester}`) || coveredSectionKeys.has(`${sec.id}|0`)) {
          continue;
        }
        coveredSectionKeys.add(`${sec.id}|${ca.semester}`);

        sectionFacultyRows.push({
          id: `unassigned_${sec.id}_${ca.semester}`,
          departmentName: sec.department || ca.departmentName,
          year: sec.year,
          semester: ca.semester,
          semesterLabel: ca.semester > 0 ? `Sem ${ca.semester}` : "—",
          sectionId: sec.id,
          sectionName: sec.name,
          batch: sec.batch ?? "",
          studentCount: sec.studentCount,
          facultyId: "",
          facultyName: "Not Assigned",
          hoursPerWeek: ca.hoursPerWeek,
          status: "UNASSIGNED",
        });
      }
    }

    sectionFacultyRows.sort(
      (a, b) =>
        a.departmentName.localeCompare(b.departmentName) ||
        a.year - b.year ||
        a.semester - b.semester ||
        a.sectionName.localeCompare(b.sectionName) ||
        a.facultyName.localeCompare(b.facultyName),
    );

    const ownerDepartmentNames = (subj.ownerDepartmentIds ?? [])
      .map((id) => deptById.get(id)?.name?.trim())
      .filter((v): v is string => !!v);

    const l = Number(subj.lectureHours ?? 0);
    const t = Number(subj.tutorialHours ?? 0);
    const p = Number(subj.practicalHours ?? 0);

    const response: SubjectDetailResponse = {
      subject: {
        id: subjectSnap.id,
        code: subj.code ?? "",
        name: subj.name ?? "",
        shortCode: subj.shortCode,
        altShortCode: subj.altShortCode,
        courseName: subj.courseName,
        regulation: subj.regulation,
        academicYear: subj.academicYear,
        category: subj.category,
        customCategory: subj.customCategory,
        type: subj.type ?? "THEORY",
        lectureHours: l,
        tutorialHours: t,
        practicalHours: p,
        hoursPerWeek: Number(subj.hoursPerWeek ?? l + t + p),
        totalHoursPerSemester: subj.totalHoursPerSemester,
        credits: Number(subj.credits ?? 0),
        internalMarks: subj.internalMarks,
        externalMarks: subj.externalMarks,
        totalMarks: subj.totalMarks,
        isNonTeachingLoad: subj.isNonTeachingLoad,
        syllabusUrl: subj.syllabusUrl,
        syllabusFileName: subj.syllabusFileName,
        ownerDepartmentNames,
      },
      curriculumAssignments,
      sectionFacultyRows,
      summary: {
        departmentCount: new Set(curriculumAssignments.map((c) => c.departmentName)).size,
        semesterCount: new Set(curriculumAssignments.map((c) => `${c.year}-${c.semester}`)).size,
        sectionCount: new Set(sectionFacultyRows.map((r) => r.sectionId || `${r.departmentName}-${r.year}-${r.sectionName}`)).size,
        facultyCount: new Set(sectionFacultyRows.filter((r) => r.facultyId).map((r) => r.facultyId)).size,
        unassignedSectionCount: sectionFacultyRows.filter((r) => r.status === "UNASSIGNED").length,
      },
    };

    return NextResponse.json(response);
  } catch (err) {
    return subjectErrorResponse(err, "[college/academics/subjects/[subjectId] GET]");
  }
}
