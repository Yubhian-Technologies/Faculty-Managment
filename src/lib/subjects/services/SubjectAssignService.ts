import type { Firestore } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";
import { getInChunks } from "@/lib/firestore/inQuery";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notConfiguredMessage } from "@/lib/college/taughtYears";
import { currentAcademicStartYear } from "@/lib/college/academicSession";
import { teachableYearsForDepartment } from "../teachableYears";
import { loadEffectiveTiming } from "@/lib/college/semester";
import { courseOwnershipError, semestersFrom } from "../courseOwnership";
import { normalizeSubjectCode } from "../subjectIdentity";
import { isNonTeachingSubject } from "../nonTeaching";
import { regulationYearNote } from "../regulationYearNote";
import { ASSIGN_MAX_CODES } from "../limits";
import { buildSubjectInstancePayload } from "./SubjectInstanceService";
import { SubjectRequestError, type SubjectActor } from "./SubjectMasterService";
import type { Course, CourseYearTiming, Department, Subject, SubjectSemesterAssignment } from "@/types";
import { semLabel } from "@/lib/academic/format";

// Assign by code: the ONLY way a master subject becomes a department's semester
// subject. The Office picks Course + Regulation + Department + Year + Semester,
// types or pastes Subject Codes, and every code is checked and assigned in one
// all-or-nothing step. Nothing here reads a file.

export { ASSIGN_MAX_CODES };

export type AssignCodeStatus =
  | "ASSIGN"            // will be (or was) assigned
  | "ALREADY_ASSIGNED"  // already in this department's semester - left exactly as it is
  | "NOT_FOUND"         // no subject with this code for the course + regulation
  | "INACTIVE"          // the subject exists but is deactivated
  | "AMBIGUOUS";        // more than one subject carries the code (legacy data) - run the duplicate audit

export interface AssignCodeResult {
  code: string;
  status: AssignCodeStatus;
  subjectId?: string;
  name?: string;
  message?: string;
}

export interface AssignByCodeRequest {
  collegeId: string;
  /** The department's own Course doc for the catalog course. */
  courseId: string;
  departmentId: string;
  regulation: string;
  year: number;
  semester: number;
  /** Codes in the order typed; that order becomes the subjects' display order in the semester. */
  codes: string[];
  actor?: SubjectActor;
}

export interface AssignByCodeResult {
  ok: boolean;
  mode: "validate" | "commit";
  plan: AssignCodeResult[];
  warnings: string[];
  counts: { toAssign: number; alreadyAssigned: number; problems: number; repeatedInList: number };
}

/** Splits what was typed or pasted into codes: any mix of newlines, commas, semicolons and spaces. */
export function parseCodeList(text: string): string[] {
  return text.split(/[\s,;]+/).map(normalizeSubjectCode).filter(Boolean);
}

export class SubjectAssignService {
  constructor(private db: Firestore = getAdminDb()) {}

  async run(req: AssignByCodeRequest, mode: "validate" | "commit"): Promise<AssignByCodeResult> {
    const { collegeId, courseId, departmentId, year, semester } = req;
    const regulation = req.regulation.trim();
    if (!regulation) throw new SubjectRequestError("Select a regulation first.");
    if (!Number.isInteger(year) || year < 1) throw new SubjectRequestError("Select a year.");
    if (!Number.isInteger(semester) || semester < 1) throw new SubjectRequestError("Select a semester.");

    // Repeats in the list are ignored (and counted), not errors: pasting a code twice is harmless.
    const seen = new Set<string>();
    const codes: string[] = [];
    let repeated = 0;
    for (const c of req.codes.map(normalizeSubjectCode).filter(Boolean)) {
      if (seen.has(c)) { repeated++; continue; }
      seen.add(c);
      codes.push(c);
    }
    if (codes.length === 0) throw new SubjectRequestError("Enter at least one subject code.");
    if (codes.length > ASSIGN_MAX_CODES) throw new SubjectRequestError(`Maximum ${ASSIGN_MAX_CODES} codes at a time.`);

    const college = this.db.collection("colleges").doc(collegeId);
    const [courseSnap, deptsSnap] = await Promise.all([
      college.collection("courses").doc(courseId).get(),
      college.collection("departments").get(),
    ]);
    if (!courseSnap.exists) throw new SubjectRequestError("Course not found.", 404);
    const course = { ...(courseSnap.data() as Course), id: courseId, durationYears: Number((courseSnap.data() as Course).durationYears) || 0 };
    if (course.isActive === false) throw new SubjectRequestError("This course is inactive.");
    const departments = deptsSnap.docs.map((d) => ({ ...(d.data() as Department), id: d.id }));
    const department = departments.find((d) => d.id === departmentId);
    if (!department) throw new SubjectRequestError("Department not found.", 404);

    const [sameCatalogSnap, catalogSnap, timingSnap] = await Promise.all([
      course.catalogId ? college.collection("courses").where("catalogId", "==", course.catalogId).get() : Promise.resolve(null),
      course.catalogId ? college.collection("courseCatalog").doc(course.catalogId).get() : Promise.resolve(null),
      year <= course.durationYears ? college.collection("courseYearTimings").doc(`${courseId}_year${year}`).get() : Promise.resolve(null),
    ]);
    const sameCatalog = sameCatalogSnap ? sameCatalogSnap.docs.map((d) => ({ ...(d.data() as Course), id: d.id })) : [course];
    const catalog = catalogSnap?.exists ? (catalogSnap.data() as { regulations?: string[]; regulationBatches?: Record<string, string> }) : undefined;

    // Everything about WHERE the subjects go must hold before a single code is looked at.
    const ownership = courseOwnershipError(course, department, departments, sameCatalog);
    if (ownership) throw new SubjectRequestError(ownership);
    const regulations = catalog?.regulations ?? [];
    if (regulations.length === 0) throw new SubjectRequestError(`${course.name} has no regulations configured in the Course Catalog.`);
    if (!regulations.includes(regulation)) {
      throw new SubjectRequestError(`Regulation ${regulation} isn't assigned to ${course.name} (available: ${regulations.join(", ")}).`);
    }
    if (year > course.durationYears) throw new SubjectRequestError(`${course.name} runs ${course.durationYears} year${course.durationYears === 1 ? "" : "s"}; Year ${year} doesn't exist.`);
    const teachable = teachableYearsForDepartment(course, department, departments);
    if (teachable.length === 0) throw new SubjectRequestError(notConfiguredMessage(department.name, year, course.name));
    if (!teachable.includes(year)) {
      throw new SubjectRequestError(`"${department.name}" isn't scoped to teach ${course.name} in Year ${year} - check its Years Taught.`);
    }
    // A branch of a shared first year has no timing of its own - the year's semesters are set once on
    // the department that manages it. Every other screen resolves it that way (loadEffectiveTiming), so
    // asking only for this exact course's document wrongly reported "no semesters configured".
    let configured = semestersFrom(timingSnap?.exists ? (timingSnap.data() as Partial<CourseYearTiming>) : undefined);
    if (configured.length === 0) {
      configured = semestersFrom((await loadEffectiveTiming(this.db, collegeId, courseId, year)) ?? undefined);
    }
    if (!configured.includes(semester)) {
      throw new SubjectRequestError(
        configured.length === 0
          ? `Year ${year} of ${course.name} has no semesters configured in Course-Year Timings.`
          : `Semester ${semLabel(semester, year)} doesn't belong to Year ${year} of ${course.name} (its semesters: ${configured.map((c) => semLabel(c, year)).join(", ")}).`,
      );
    }

    const warnings: string[] = [];
    const yearNote = regulationYearNote(catalog?.regulationBatches ?? {}, regulation, year, currentAcademicStartYear());
    if (yearNote) warnings.push(yearNote);

    // Resolve codes -> subjects: only docs carrying a typed code are read, then narrowed to this catalog course + regulation.
    const groupIds = new Set(sameCatalog.map((c) => c.id));
    const found = await getInChunks(codes, (chunk) => college.collection("subjects").where("code", "in", chunk));
    const byCode = new Map<string, (Subject & { id: string })[]>();
    for (const d of found) {
      const s = { ...(d.data() as Subject), id: d.id };
      if ((s.regulation ?? "").trim() !== regulation || !s.courseId || !groupIds.has(s.courseId)) continue;
      const k = normalizeSubjectCode(s.code);
      byCode.set(k, [...(byCode.get(k) ?? []), s]);
    }

    // Non-teaching subjects may share a code (nonTeaching.ts): each copy is a separate master, and the one this
    // semester doesn't hold yet is taken. A code shared with any teaching subject is still ambiguous.
    const sharedNonTeaching = new Map<string, (Subject & { id: string })[]>();
    const plan: AssignCodeResult[] = codes.map((code) => {
      const hits = byCode.get(code) ?? [];
      if (hits.length === 0) return { code, status: "NOT_FOUND", message: `No subject with code ${code} for ${course.name} · ${regulation}. Add it under Subjects first.` };
      if (hits.length > 1 && hits.every((h) => isNonTeachingSubject(h))) {
        // Deactivated copies are only offered when no active one is left.
        const active = hits.filter((h) => h.isActive !== false);
        sharedNonTeaching.set(code, [...(active.length > 0 ? active : hits)].sort((a, b) => a.id.localeCompare(b.id)));
      } else if (hits.length > 1) {
        return { code, status: "AMBIGUOUS", message: `${hits.length} subjects share code ${code} for ${regulation}. Fix the duplicate under Subjects first.` };
      }
      const s = sharedNonTeaching.get(code)?.[0] ?? hits[0];
      if (s.isActive === false) return { code, status: "INACTIVE", subjectId: s.id, name: s.name, message: `${s.name} is deactivated. Reactivate it under Subjects first.` };
      return { code, status: "ASSIGN", subjectId: s.id, name: s.name };
    });

    // Already in this department's semester? (also the pre-semester-key legacy id)
    const toCheck = plan.filter((p) => p.status === "ASSIGN");
    if (toCheck.length > 0) {
      const instances = college.collection("subjectSemesterAssignments");
      // Every copy of a shared non-teaching code is looked at; the first one this semester doesn't hold yet is taken.
      const candidatesOf = (p: AssignCodeResult) => sharedNonTeaching.get(p.code)?.map((s) => s.id) ?? [p.subjectId!];
      const perCode = toCheck.map(candidatesOf);
      const refs = perCode.flatMap((ids) => ids.flatMap((sid) => [instances.doc(`${sid}_${departmentId}_${semester}`), instances.doc(`${sid}_${departmentId}`)]));
      const snaps = await this.db.getAll(...refs);
      let at = 0;
      toCheck.forEach((p, i) => {
        const ids = perCode[i];
        const free = ids.find((_, j) => {
          const current = snaps[at + j * 2];
          const legacy = snaps[at + j * 2 + 1];
          const liveCurrent = current.exists && (current.data() as { isActive?: boolean }).isActive !== false;
          const liveLegacy = legacy.exists && (legacy.data() as { semester?: number; isActive?: boolean }).semester === semester && (legacy.data() as { isActive?: boolean }).isActive !== false;
          return !(liveCurrent || liveLegacy);
        });
        at += ids.length * 2;
        if (free == null) { p.status = "ALREADY_ASSIGNED"; p.message = "Already in this semester - left as it is."; return; }
        if (free !== p.subjectId) {
          const picked = sharedNonTeaching.get(p.code)?.find((s) => s.id === free);
          p.subjectId = free;
          if (picked) p.name = picked.name;
        }
      });
    }

    const counts = {
      toAssign: plan.filter((p) => p.status === "ASSIGN").length,
      alreadyAssigned: plan.filter((p) => p.status === "ALREADY_ASSIGNED").length,
      problems: plan.filter((p) => p.status === "NOT_FOUND" || p.status === "INACTIVE" || p.status === "AMBIGUOUS").length,
      repeatedInList: repeated,
    };
    const ok = counts.problems === 0;
    if (!ok || mode === "validate") return { ok, mode, plan, warnings, counts };

    if (counts.toAssign > 0) await this.commit(req, { course, department, plan });
    return { ok, mode, plan, warnings, counts };
  }

  private async commit(req: AssignByCodeRequest, ctx: { course: Course & { id: string }; department: Department & { id: string }; plan: AssignCodeResult[] }) {
    const { collegeId, departmentId, semester, year } = req;
    const college = this.db.collection("colleges").doc(collegeId);
    const instances = college.collection("subjectSemesterAssignments");
    const subjects = college.collection("subjects");
    const fresh = ctx.plan.filter((p) => p.status === "ASSIGN");

    await this.db.runTransaction(async (tx) => {
      // The state the plan saw must still hold: masters active, nothing assigned in the meantime.
      const masterSnaps = await tx.getAll(...fresh.map((p) => subjects.doc(p.subjectId!)));
      const instanceRefs = fresh.map((p) => instances.doc(`${p.subjectId}_${departmentId}_${semester}`));
      const instanceSnaps = await tx.getAll(...instanceRefs);
      // Narrow serial lookup to this department + semester (top 1 by serialNumber) instead of scanning the entire course.
      const tailSnap = await tx.get(
        instances
          .where("departmentId", "==", departmentId)
          .where("semester", "==", semester)
          .orderBy("serialNumber", "desc")
          .limit(1),
      );
      masterSnaps.forEach((m, i) => {
        if (!m.exists || (m.data() as Subject).isActive === false) throw new SubjectRequestError(`${fresh[i].code} was removed or deactivated while assigning. Nothing was saved.`, 409);
      });
      instanceSnaps.forEach((s, i) => {
        if (s.exists && (s.data() as SubjectSemesterAssignment).isActive !== false) {
          throw new SubjectRequestError(`${fresh[i].code} was assigned by someone else while assigning. Nothing was saved.`, 409);
        }
      });
      // New subjects go after whatever the semester already holds, in the order typed.
      const tailDoc = tailSnap.docs[0]?.data() as SubjectSemesterAssignment | undefined;
      const base = tailDoc?.serialNumber ?? 0;
      const now = new Date();
      fresh.forEach((p, i) => {
        const prior = instanceSnaps[i];
        const payload = buildSubjectInstancePayload({ ...(masterSnaps[i].data() as Subject), id: p.subjectId! }, {
          collegeId,
          subjectId: p.subjectId!,
          courseId: ctx.course.id,
          departmentId,
          departmentName: ctx.department.name,
          year,
          semester,
          createdAt: prior.exists ? (prior.data() as { createdAt?: unknown }).createdAt ?? now : now,
          now,
          serialNumber: base + i + 1,
        });
        tx.set(instanceRefs[i], payload);
      });
    });

    await writeAuditLogSafe(this.db, collegeId, {
      action: "SUBJECTS_ASSIGNED",
      performedBy: req.actor?.uid ?? "unknown",
      performedByName: req.actor?.name,
      targetId: departmentId,
      details: { courseId: ctx.course.id, course: ctx.course.name, department: ctx.department.name, regulation: req.regulation, year, semester, codes: fresh.map((p) => p.code) },
    });
  }
}
