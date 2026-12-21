import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminDb } from "@/lib/firebase/admin";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { getInChunks } from "@/lib/firestore/inQuery";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { notify } from "@/lib/notify";
import { SubjectCatalogValidator, type SubjectRowInput } from "../validation/SubjectValidator";
import { customCategoriesFrom, resolveImportCategory } from "../importCategory";
import { claimSubjectKeys, keyDocId, type SubjectKeyClaim, type SubjectKeyConflict } from "../subjectKeys";
import { normalizeSubjectCode, normalizeSubjectName } from "../subjectIdentity";
import { codeBlockedBy, isNonTeachingSubject } from "../nonTeaching";
import { planTeachingHoursSync, type HoursTarget } from "../hoursCascade";
import { MASTER_IMPORT_MAX_ROWS } from "../limits";
import { OWNER_DEPARTMENTS_MAX, ownerDepartmentRefs } from "../ownerDepartment";
import { OWN_BRANCH_PAPERS_MAX, ownBranchPaperBlockers } from "../ownBranchPapers";
import { RENAME_STEPS, renameJobsCol, type RenameJob } from "../rename";
import { cleanSubjectParts, isPartKey, partBranchLabel, partsOf, type PartKey, type SubjectPart } from "../parts";
import type { Subject, SubjectSemesterAssignment } from "@/types";

// The one place a master subject is created, edited or removed. A master
// subject belongs to a Course Catalog course + Regulation and nothing else - no
// department, year or semester (those are an instance, made by assign-by-code).
//
// Identity, inside one catalog course + regulation:
//   - Subject Code is unique.
//   - Subject Name is NOT required to be unique: the same title legitimately
//     recurs under a different code (e.g. "Engineering Physics" in Sem 1 and
//     Sem 2, or a lab sharing its theory subject's name) - a repeated name only
//     gets a warning, never blocks the row.
//   - Code cannot change once the subject is assigned anywhere: a
//     recoded subject is a NEW subject.
// Uniqueness (code) is enforced twice: against the subjects already saved (so it
// holds for data that predates the lock docs) and by lock docs claimed in the
// same transaction as the write (so two concurrent saves cannot both win).

export { MASTER_IMPORT_MAX_ROWS };

export type SubjectActor = { uid: string; name?: string };

/** A request that cannot be served as asked; the route maps `status` straight to the response. */
export class SubjectRequestError extends Error {
  constructor(message: string, readonly status: 400 | 403 | 404 | 409 | 422 = 400) {
    super(message);
  }
}

export interface MasterImportFailure {
  row: number;
  code: string;
  error: string;
  /** Set when `error` is specifically "this category isn't defined" - lets the dialog offer to add it. */
  kind?: "unknown-category" | "duplicate";
  value?: string;
  suggestion?: string;
}

export interface MasterImportResult {
  /** Rows saved (commit) or rows that would be saved (dry run). 0 whenever anything failed. */
  created: number;
  failed: MasterImportFailure[];
  warnings: { row: number; code: string; warning: string }[];
  createdRows: { row: number; subjectId: string; code: string }[];
}

export interface CourseScope {
  course: { id: string; name: string; catalogId?: string; departmentId?: string };
  /** catalogId when the course has one (sibling departments' Course docs share it), else the courseId. */
  scopeId: string;
  groupCourseIds: string[];
  regulations: string[];
}

type SubjectDoc = Subject & { id: string };

const COLLEGE = "colleges";
/** Subjects given a Subject Department in one request (one write batch). */
export const OWNER_DEPARTMENT_MAX = 400;

export class SubjectMasterService {
  constructor(private db: Firestore = getAdminDb()) {}

  private college(collegeId: string) {
    return this.db.collection(COLLEGE).doc(collegeId);
  }

  // ── scope ───────────────────────────────────────────────────────────────
  async loadScope(collegeId: string, courseId: string, regulation: string): Promise<CourseScope> {
    const college = this.college(collegeId);
    const courseSnap = await college.collection("courses").doc(courseId).get();
    if (!courseSnap.exists) throw new SubjectRequestError("Course not found.", 404);
    const course = courseSnap.data() as { name: string; catalogId?: string; departmentId?: string; isActive?: boolean };
    if (course.isActive === false) throw new SubjectRequestError("This course is inactive.");

    let regulations: string[] = [];
    let groupCourseIds = [courseId];
    if (course.catalogId) {
      const [catalogSnap, groupSnap] = await Promise.all([
        college.collection("courseCatalog").doc(course.catalogId).get(),
        college.collection("courses").where("catalogId", "==", course.catalogId).get(),
      ]);
      regulations = (catalogSnap.data() as { regulations?: string[] } | undefined)?.regulations ?? [];
      groupCourseIds = Array.from(new Set([courseId, ...groupSnap.docs.map((d) => d.id)]));
    }
    if (regulations.length === 0) throw new SubjectRequestError(`${course.name} has no regulations configured in the Course Catalog.`);
    if (!regulation?.trim()) throw new SubjectRequestError("Select a regulation first.");
    if (!regulations.includes(regulation.trim())) {
      throw new SubjectRequestError(`Regulation ${regulation} isn't assigned to ${course.name} (available: ${regulations.join(", ")}).`);
    }
    return { course: { id: courseId, name: course.name, catalogId: course.catalogId, departmentId: course.departmentId }, scopeId: course.catalogId || courseId, groupCourseIds, regulations };
  }

  /** Every subject saved for this catalog course + regulation, whichever department's Course doc it was filed under. */
  private async loadExisting(collegeId: string, scope: CourseScope, regulation: string): Promise<SubjectDoc[]> {
    const docs = await getInChunks(scope.groupCourseIds, (chunk) => this.college(collegeId).collection("subjects").where("courseId", "in", chunk));
    return docs
      .map((d) => ({ ...(d.data() as Subject), id: d.id }))
      .filter((s) => (s.regulation ?? "").trim() === regulation.trim());
  }

  // ── create / bulk import ────────────────────────────────────────────────
  /**
   * Validates `records` and, unless `dryRun`, saves them all in ONE transaction. Any problem
   * with any row means nothing is saved; the result lists every row that has one.
   */
  async importMany(p: {
    collegeId: string;
    courseId: string;
    regulation: string;
    records: SubjectRowInput[];
    dryRun?: boolean;
    actor?: SubjectActor;
  }): Promise<MasterImportResult> {
    const { collegeId, courseId, records } = p;
    const regulation = p.regulation.trim();
    if (records.length === 0) throw new SubjectRequestError("No records provided.");
    if (records.length > MASTER_IMPORT_MAX_ROWS) {
      throw new SubjectRequestError(`Maximum ${MASTER_IMPORT_MAX_ROWS} subjects per import. Split the file (for example by year).`);
    }
    const scope = await this.loadScope(collegeId, courseId, regulation);
    const [existing, categoriesSnap] = await Promise.all([
      this.loadExisting(collegeId, scope, regulation),
      this.college(collegeId).collection("subjectCategories").get(),
    ]);
    const customCategories = customCategoriesFrom(categoriesSnap.docs.map((d) => d.data()));

    // Several subjects may hold one code only when every one of them is non-teaching (nonTeaching.ts), so an
    // existing code keeps ALL its owners: a teaching subject is blocked by any, a non-teaching one only by a teaching owner.
    const codes = new Map<string, SubjectDoc[]>();
    for (const s of existing) {
      const k = normalizeSubjectCode(s.code);
      codes.set(k, [...(codes.get(k) ?? []), s]);
    }
    const names = new Map(existing.map((s) => [normalizeSubjectName(s.name), s]));
    const fileCodes = new Map<string, { row: number; nonTeaching: boolean }>();
    const fileNames = new Map<string, number>();

    const failed: MasterImportFailure[] = [];
    const warnings: MasterImportResult["warnings"] = [];
    const ready: { row: number; ref: DocumentReference; doc: Omit<Subject, "id"> }[] = [];
    const now = new Date();
    const subjects = this.college(collegeId).collection("subjects");

    records.forEach((raw, i) => {
      const row = i + 2; // spreadsheet row: header is row 1
      const codeLabel = raw.code?.toString().trim().toUpperCase() || "-";
      const fail = (error: string, extra: Partial<MasterImportFailure> = {}) => failed.push({ row, code: codeLabel, error, ...extra });

      if (raw.regulation?.toString().trim() && raw.regulation.toString().trim() !== regulation) {
        return fail(`Row is for regulation "${raw.regulation}" but ${regulation} is selected.`);
      }
      const v = SubjectCatalogValidator.validateRow({ ...raw, regulation }, { regulation });
      for (const w of v.warnings) warnings.push({ row, code: codeLabel, warning: w });
      if (!v.isValid || !v.data) return fail(v.errors.join("; "));
      const d = v.data;

      const categoryRaw = raw.category?.toString().trim() ?? "";
      const resolved = resolveImportCategory(categoryRaw, customCategories);
      if (resolved.kind === "unknown") {
        return fail(`Category "${categoryRaw}" isn't defined.${resolved.suggestion ? ` Did you mean ${resolved.suggestion}?` : ""} Add it under Academics > Categories.`, {
          kind: "unknown-category", value: categoryRaw, suggestion: resolved.suggestion,
        });
      }
      d.category = resolved.category;

      const nameKey = normalizeSubjectName(d.name);
      const problems: string[] = [];
      const nonTeaching = isNonTeachingSubject({ type: d.type, excludeFromTeachingLoad: raw.excludeFromTeachingLoad === true });
      const codeOwner = (codes.get(d.code) ?? []).find((o) => codeBlockedBy({ nonTeaching }, { nonTeaching: isNonTeachingSubject(o) }));
      if (codeOwner) problems.push(`Code ${d.code} is already used by "${codeOwner.name}" for ${regulation}.`);
      // A repeated name is only a heads-up: the same title legitimately recurs under a
      // different code (e.g. a subject taught across two semesters, or a lab named after
      // its theory subject), so it never blocks the row.
      const nameOwner = names.get(nameKey);
      if (nameOwner) warnings.push({ row, code: codeLabel, warning: `The name "${d.name}" is already used by code ${nameOwner.code} for ${regulation}.` });
      const fileCode = fileCodes.get(d.code);
      if (fileCode != null && codeBlockedBy({ nonTeaching }, fileCode)) problems.push(`Code ${d.code} is repeated (also on row ${fileCode.row}).`);
      const rowOfName = fileNames.get(nameKey);
      if (rowOfName != null) warnings.push({ row, code: codeLabel, warning: `The name "${d.name}" is repeated (also on row ${rowOfName}).` });
      if (fileCode == null) fileCodes.set(d.code, { row, nonTeaching });
      fileNames.set(nameKey, fileNames.get(nameKey) ?? row);
      if (problems.length > 0) return fail(problems.join(" "), { kind: "duplicate" });

      ready.push({
        row,
        ref: subjects.doc(),
        doc: {
          collegeId,
          ...(scope.course.catalogId ? { catalogId: scope.course.catalogId } : {}),
          courseId,
          courseName: scope.course.name,
          regulation,
          category: d.category,
          ...(d.customCategory ? { customCategory: d.customCategory } : {}),
          name: d.name,
          nameKey,
          code: d.code,
          ...(d.shortCode ? { shortCode: d.shortCode } : {}),
          hoursPerWeek: d.hoursPerWeek,
          ...(d.totalHoursPerSemester != null ? { totalHoursPerSemester: d.totalHoursPerSemester } : {}),
          lectureHours: d.lectureHours,
          tutorialHours: d.tutorialHours,
          practicalHours: d.practicalHours,
          credits: d.credits,
          type: d.type,
          ...(d.internalMarks != null ? { internalMarks: d.internalMarks } : {}),
          ...(d.externalMarks != null ? { externalMarks: d.externalMarks } : {}),
          ...(d.totalMarks != null ? { totalMarks: d.totalMarks } : {}),
          ...(raw.excludeFromTeachingLoad === true ? { isNonTeachingLoad: true, excludeFromResume: true } : {}),
          isActive: true,
          createdAt: now as unknown as Subject["createdAt"],
          updatedAt: now as unknown as Subject["updatedAt"],
        },
      });
    });

    const plannedRows = ready.map((r) => ({ row: r.row, subjectId: r.ref.id, code: r.doc.code }));
    if (failed.length > 0) return { created: 0, failed, warnings, createdRows: [] };
    if (p.dryRun) return { created: ready.length, failed, warnings, createdRows: plannedRows };

    // Chunked so a file near MASTER_IMPORT_MAX_ROWS never asks one Firestore
    // transaction for more than its ~500-write ceiling (2 writes/subject: the
    // doc + its code lock, so 150 rows = 300 writes/chunk).
    // Each chunk independently claims its own locks and commits atomically;
    // a conflict in chunk N>1 means chunks before it already landed - the
    // message says so, since "nothing was imported" would be false then.
    const CHUNK_SIZE = 150;
    const createdRows: MasterImportResult["createdRows"] = [];
    for (let i = 0; i < ready.length; i += CHUNK_SIZE) {
      const chunk = ready.slice(i, i + CHUNK_SIZE);
      const chunkNumber = Math.floor(i / CHUNK_SIZE) + 1;
      // A non-teaching subject takes no code lock: its code may be shared with other non-teaching subjects.
      const claims: SubjectKeyClaim[] = chunk.filter((r) => !isNonTeachingSubject(r.doc)).map((r) => (
        { field: "code" as const, scope: scope.scopeId, regulation, value: r.doc.code, subjectId: r.ref.id }
      ));
      let conflicts: SubjectKeyConflict[] = [];
      await this.db.runTransaction(async (tx) => {
        conflicts = await claimSubjectKeys(tx, this.db, collegeId, claims);
        if (conflicts.length > 0) return;
        for (const r of chunk) tx.set(r.ref, r.doc);
      });
      if (conflicts.length > 0) {
        // Only "code" claims are made in this loop (name is no longer locked - see the
        // class-level comment), so every conflict here is a code conflict.
        const rowOf = new Map(chunk.map((r) => [r.ref.id, r.row] as const));
        const partial = chunkNumber > 1
          ? ` Rows already saved (the first ${createdRows.length} of ${ready.length}) stay saved - only the rest need re-importing.`
          : " Nothing was imported.";
        return {
          created: createdRows.length,
          warnings,
          createdRows,
          failed: conflicts.map((c) => ({
            row: rowOf.get(c.claim.subjectId) ?? 0,
            code: normalizeSubjectCode(c.claim.value),
            error: `Code ${normalizeSubjectCode(c.claim.value)} was just saved by someone else as ${c.ownerCode} (${c.ownerName}).${partial}`,
          })),
        };
      }
      for (const r of chunk) createdRows.push({ row: r.row, subjectId: r.ref.id, code: r.doc.code });
    }

    await writeAuditLogSafe(this.db, collegeId, {
      action: createdRows.length === 1 ? "SUBJECT_CREATED" : "SUBJECTS_IMPORTED",
      performedBy: p.actor?.uid ?? "unknown",
      performedByName: p.actor?.name,
      targetId: createdRows.length === 1 ? createdRows[0].subjectId : courseId,
      details: { courseId, courseName: scope.course.name, regulation, count: createdRows.length, codes: createdRows.slice(0, 50).map((r) => r.code) },
    });
    return { created: createdRows.length, failed, warnings, createdRows };
  }

  // ── edit ────────────────────────────────────────────────────────────────
  async update(p: { collegeId: string; id: string; patch: Record<string, unknown>; actor?: SubjectActor }): Promise<{ cascaded: { instances: number; teachingAssignments: number } }> {
    const { collegeId, id, patch } = p;
    const college = this.college(collegeId);
    const ref = college.collection("subjects").doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new SubjectRequestError("Subject not found.", 404);
    const cur = { ...(snap.data() as Subject), id };
    const isMaster = !!cur.courseId;

    const has = (k: string) => Object.prototype.hasOwnProperty.call(patch, k) && patch[k] !== undefined;
    const pick = <T,>(k: string, fallback: T): unknown => (has(k) ? patch[k] : fallback);
    const loadFlag = has("excludeFromTeachingLoad") ? patch.excludeFromTeachingLoad === true : null;

    // Validate the subject as it WOULD be after the edit - the same rulebook as create.
    const merged: SubjectRowInput = {
      name: pick("name", cur.name) as string,
      code: pick("code", cur.code) as string,
      shortCode: pick("shortCode", cur.shortCode ?? "") as string,
      category: pick("category", cur.category ?? "") as string,
      customCategory: pick("customCategory", cur.customCategory ?? "") as string,
      type: pick("type", cur.type) as string,
      lectureHours: pick("lectureHours", cur.lectureHours ?? 0) as number,
      tutorialHours: pick("tutorialHours", cur.tutorialHours ?? 0) as number,
      practicalHours: pick("practicalHours", cur.practicalHours ?? 0) as number,
      totalHoursPerSemester: pick("totalHoursPerSemester", cur.totalHoursPerSemester ?? "") as number,
      credits: pick("credits", cur.credits) as number,
      internalMarks: pick("internalMarks", cur.internalMarks ?? "") as number,
      externalMarks: pick("externalMarks", cur.externalMarks ?? "") as number,
      totalMarks: pick("totalMarks", cur.totalMarks ?? "") as number,
    };
    // A legacy, pre-restructuring subject has no L/T/P of its own; keep editing it by its weekly hours.
    if (!isMaster && cur.lectureHours == null && !has("lectureHours")) {
      merged.lectureHours = cur.hoursPerWeek ?? 0; merged.tutorialHours = 0; merged.practicalHours = 0;
    }
    const v = SubjectCatalogValidator.validateRow(merged);
    if (!v.isValid || !v.data) throw new SubjectRequestError(v.errors.join("; "));
    const d = v.data;

    if (has("category")) {
      const categoriesSnap = await college.collection("subjectCategories").get();
      const resolved = resolveImportCategory(String(patch.category).trim(), customCategoriesFrom(categoriesSnap.docs.map((x) => x.data())));
      if (resolved.kind === "unknown") throw new SubjectRequestError(`Category "${patch.category}" isn't defined. Add it under Academics > Categories.`);
      d.category = resolved.category;
    }

    const codeChanged = normalizeSubjectCode(d.code) !== normalizeSubjectCode(cur.code);
    const nameChanged = normalizeSubjectName(d.name) !== normalizeSubjectName(cur.name);
    const identityChanged = codeChanged || nameChanged;
    const regulation = (cur.regulation ?? "").trim();

    // Instances of this subject (every department's semester copy).
    const [instancesSnap, taProbe] = await Promise.all([
      college.collection("subjectSemesterAssignments").where("subjectId", "==", id).get(),
      college.collection("teachingAssignments").where("subjectId", "==", id).limit(1).get(),
    ]);
    const inUse = !instancesSnap.empty || !taProbe.empty;

    if (identityChanged && inUse) {
      throw new SubjectRequestError(
        "This subject is already assigned to a semester, so its Code and Name can't change - results and timetables are tied to them. Create a new subject with the new code and assign that instead.",
        409,
      );
    }
    if (has("isActive") && patch.isActive === false && cur.isActive !== false && !instancesSnap.empty) {
      throw new SubjectRequestError("This subject is still assigned to a semester. Unassign it everywhere first, then deactivate it.", 409);
    }

    // Uniqueness against what is already saved (the lock docs below close the race).
    // Name is deliberately not checked here - the same title legitimately recurs
    // under a different code (see the class-level comment).
    // Non-teaching subjects (nonTeaching.ts) may share a code with each other; a teaching subject's code stays unique.
    // Turning a non-teaching subject into a teaching one therefore re-checks its (unchanged) code too.
    const wasNonTeaching = isNonTeachingSubject(cur);
    const isNonTeaching = isNonTeachingSubject({ type: d.type, isNonTeachingLoad: loadFlag ?? cur.isNonTeachingLoad === true });
    const becomesTeaching = wasNonTeaching && !isNonTeaching;
    const becomesNonTeaching = !wasNonTeaching && isNonTeaching;
    let scopeId = cur.catalogId || cur.courseId || "";
    if (isMaster && (codeChanged || becomesTeaching)) {
      const scope = await this.loadScopeForExisting(collegeId, cur);
      scopeId = scope.scopeId;
      const others = (await this.loadExisting(collegeId, scope, regulation)).filter((s) => s.id !== id);
      const hit = others.find((s) => normalizeSubjectCode(s.code) === d.code && codeBlockedBy({ nonTeaching: isNonTeaching }, { nonTeaching: isNonTeachingSubject(s) }));
      if (hit) throw new SubjectRequestError(`Code ${d.code} is already used by "${hit.name}" for ${regulation}.`, 409);
    }

    const now = new Date();
    const updates: Record<string, unknown> = {
      name: d.name, nameKey: normalizeSubjectName(d.name), code: d.code,
      shortCode: d.shortCode ?? FieldValue.delete(),
      category: d.category,
      customCategory: d.customCategory ?? FieldValue.delete(),
      type: d.type,
      lectureHours: d.lectureHours, tutorialHours: d.tutorialHours, practicalHours: d.practicalHours,
      hoursPerWeek: d.hoursPerWeek,
      totalHoursPerSemester: d.totalHoursPerSemester,
      credits: d.credits,
      ...(d.internalMarks != null ? { internalMarks: d.internalMarks } : { internalMarks: FieldValue.delete() }),
      ...(d.externalMarks != null ? { externalMarks: d.externalMarks } : { externalMarks: FieldValue.delete() }),
      ...(d.totalMarks != null ? { totalMarks: d.totalMarks } : { totalMarks: FieldValue.delete() }),
      updatedAt: now,
    };
    if (has("altShortCode")) {
      const alt = String(patch.altShortCode ?? "").trim().toUpperCase();
      updates.altShortCode = alt || FieldValue.delete();
    }
    if (has("isActive")) updates.isActive = patch.isActive === true;
    if (loadFlag != null) {
      Object.assign(updates, loadFlag ? { isNonTeachingLoad: true, excludeFromResume: true } : { isNonTeachingLoad: FieldValue.delete(), excludeFromResume: FieldValue.delete() });
    }

    // What the semester copies (and the teaching assignments hanging off them) must follow.
    const hoursChanged = d.hoursPerWeek !== (cur.hoursPerWeek ?? 0)
      || d.lectureHours !== (cur.lectureHours ?? 0) || d.tutorialHours !== (cur.tutorialHours ?? 0) || d.practicalHours !== (cur.practicalHours ?? 0);
    const creditsChanged = d.credits !== cur.credits;
    const mirror: Record<string, unknown> = {
      shortCode: updates.shortCode, category: updates.category,
      customCategory: updates.customCategory, type: updates.type, totalHoursPerSemester: updates.totalHoursPerSemester,
      ...(has("altShortCode") ? { altShortCode: updates.altShortCode } : {}),
      ...(loadFlag != null ? { isNonTeachingLoad: updates.isNonTeachingLoad, excludeFromResume: updates.excludeFromResume } : {}),
    };

    const instances = instancesSnap.docs.map((x) => ({ ref: x.ref, ...(x.data() as SubjectSemesterAssignment) }));
    let sync: { ref: DocumentReference; hoursPerWeek: number }[] = [];
    if (hoursChanged && instances.length > 0) {
      const targets: HoursTarget[] = instances
        .filter((i) => !!i.departmentId)
        .map((i) => ({ departmentId: i.departmentId!, semester: i.semester, year: i.year, hoursPerWeek: d.hoursPerWeek, hoursChanged: true }));
      const plan = await planTeachingHoursSync(this.db, collegeId, id, targets);
      if (plan.error) throw new SubjectRequestError(plan.error, 409);
      sync = plan.sync;
    }

    // The master (with its locks, when its identity moved) commits first; copies follow.
    if (isMaster && (identityChanged || becomesTeaching || becomesNonTeaching)) {
      // A non-teaching subject holds no code lock (its code may be shared); a teaching one holds exactly one.
      const claims: SubjectKeyClaim[] = [];
      if (!isNonTeaching && (codeChanged || becomesTeaching)) claims.push({ field: "code", scope: scopeId, regulation, value: d.code, subjectId: id });
      const oldLockRef = college.collection("subjectKeys").doc(keyDocId({ field: "code", scope: scopeId, regulation, value: cur.code }));
      let conflicts: SubjectKeyConflict[] = [];
      await this.db.runTransaction(async (tx) => {
        // Read the old lock before any write; it is released only when this subject owns it (a shared code's lock may be another's).
        const oldLock = codeChanged || becomesNonTeaching ? await tx.get(oldLockRef) : null;
        conflicts = await claimSubjectKeys(tx, this.db, collegeId, claims);
        if (conflicts.length > 0) return;
        tx.update(ref, updates);
        if (oldLock?.exists && oldLock.get("subjectId") === id) tx.delete(oldLockRef);
        // Deletes a legacy name lock left over from before name-uniqueness was relaxed; a no-op if none exists.
        if (nameChanged) tx.delete(college.collection("subjectKeys").doc(keyDocId({ field: "name", scope: scopeId, regulation, value: cur.name })));
      });
      if (conflicts.length > 0) {
        const c = conflicts[0];
        throw new SubjectRequestError(`That code was just taken by ${c.ownerCode} (${c.ownerName}).`, 409);
      }
    } else {
      await ref.update(updates);
    }

    const batch = new ChunkedBatch(this.db);
    for (const i of instances) {
      const patchInst: Record<string, unknown> = { ...mirror, updatedAt: now };
      if (hoursChanged || creditsChanged) {
        Object.assign(patchInst, {
          lectureHours: d.lectureHours, tutorialHours: d.tutorialHours, practicalHours: d.practicalHours,
          hoursPerWeek: d.hoursPerWeek, credits: d.credits,
        });
      }
      batch.update(i.ref, patchInst);
    }
    for (const s of sync) batch.update(s.ref, { hoursPerWeek: s.hoursPerWeek, updatedAt: now });
    if (loadFlag != null && !taProbe.empty) {
      const tas = await college.collection("teachingAssignments").where("subjectId", "==", id).get();
      const flagPatch = loadFlag ? { isNonTeachingLoad: true, excludeFromResume: true } : { isNonTeachingLoad: FieldValue.delete(), excludeFromResume: FieldValue.delete() };
      for (const t of tas.docs) {
        if (t.get("isPast") === true || t.get("semesterStatus") === "ENDED") continue;
        batch.update(t.ref, { ...flagPatch, updatedAt: now });
      }
    }
    await batch.commit();

    await writeAuditLogSafe(this.db, collegeId, {
      action: "SUBJECT_UPDATED",
      performedBy: p.actor?.uid ?? "unknown",
      performedByName: p.actor?.name,
      targetId: id,
      details: { code: cur.code, name: cur.name, regulation, changed: Object.keys(patch) },
    });
    return { cascaded: { instances: instances.length, teachingAssignments: sync.length } };
  }

  private async loadScopeForExisting(collegeId: string, s: SubjectDoc): Promise<CourseScope> {
    return this.loadScope(collegeId, s.courseId!, s.regulation ?? "");
  }

  // ── rename an assigned subject (new Code / Name everywhere) ───────────────
  /**
   * Renames a master subject that may already be in use: checks the new code is free in its course + regulation,
   * renames it (claiming the new code's lock; the old code is kept in `previousCodes` so results files that still
   * use it are matched), and starts a rename job that brings every copy of the name / code up to date
   * (lib/subjects/rename.ts). `preview` only counts what would change.
   */
  async beginRename(p: { collegeId: string; id: string; name: string; code: string; preview?: boolean; actor: SubjectActor }): Promise<
    { preview: true; counts: { key: string; label: string; count: number | null }[] } | { preview: false; jobId: string }
  > {
    const { collegeId, id } = p;
    const college = this.college(collegeId);
    const ref = college.collection("subjects").doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new SubjectRequestError("Subject not found.", 404);
    const cur = { ...(snap.data() as Subject), id };
    if (!cur.courseId) throw new SubjectRequestError("Only Curriculum subjects (a course + regulation) can be renamed here.");
    const name = String(p.name ?? "").replace(/\s+/g, " ").trim();
    const code = String(p.code ?? "").trim().toUpperCase();
    // Same rules as creating one (name / code shape), with the subject's other values.
    const v = SubjectCatalogValidator.validateRow({
      name, code, shortCode: cur.shortCode ?? "", category: cur.category ?? "", customCategory: cur.customCategory ?? "", type: cur.type,
      lectureHours: cur.lectureHours ?? 0, tutorialHours: cur.tutorialHours ?? 0, practicalHours: cur.practicalHours ?? 0,
      totalHoursPerSemester: cur.totalHoursPerSemester ?? ("" as unknown as number), credits: cur.credits,
      internalMarks: cur.internalMarks ?? ("" as unknown as number), externalMarks: cur.externalMarks ?? ("" as unknown as number), totalMarks: cur.totalMarks ?? ("" as unknown as number),
    });
    const fieldErrors = (v.errors ?? []).filter((e) => /name|code/i.test(e));
    if (fieldErrors.length) throw new SubjectRequestError(fieldErrors.join("; "));
    const codeChanged = normalizeSubjectCode(code) !== normalizeSubjectCode(cur.code);
    const nameChanged = normalizeSubjectName(name) !== normalizeSubjectName(cur.name) || name !== cur.name;
    if (!codeChanged && !nameChanged) throw new SubjectRequestError("The name and code are the same as now.");

    const scope = await this.loadScopeForExisting(collegeId, cur);
    const regulation = (cur.regulation ?? "").trim();
    const nonTeaching = isNonTeachingSubject(cur);
    if (codeChanged) {
      const siblings = await getInChunks(scope.groupCourseIds, (chunk) => college.collection("subjects").where("courseId", "in", chunk));
      // A non-teaching subject may take a code another non-teaching subject already uses (nonTeaching.ts).
      const clash = siblings.find((d) => d.id !== id && normalizeSubjectCode(d.get("code")) === normalizeSubjectCode(code) && String(d.get("regulation") ?? "").trim() === regulation
        && codeBlockedBy({ nonTeaching }, { nonTeaching: isNonTeachingSubject(d.data() as Subject) }));
      if (clash) throw new SubjectRequestError(`Code ${code} is already used by ${clash.get("name")} in this course and regulation.`, 409);
    }
    const ctx = { db: this.db, collegeId, subjectId: id, to: { name, code }, groupCourseIds: scope.groupCourseIds };
    if (p.preview) {
      const counts = await Promise.all(RENAME_STEPS.map(async (st) => ({ key: st.key, label: st.label, count: st.count ? await st.count(ctx) : null })));
      return { preview: true, counts };
    }

    const jobRef = renameJobsCol(this.db, collegeId).doc();
    const now = new Date();
    const claims: SubjectKeyClaim[] = codeChanged && !nonTeaching ? [{ field: "code", scope: scope.scopeId, regulation, value: code, subjectId: id }] : [];
    const oldLockRef = college.collection("subjectKeys").doc(keyDocId({ field: "code", scope: scope.scopeId, regulation, value: cur.code }));
    let conflicts: SubjectKeyConflict[] = [];
    await this.db.runTransaction(async (tx) => {
      // Read before any write; the old lock is released only when this subject owns it (a shared code's lock may be another's).
      const oldLock = codeChanged ? await tx.get(oldLockRef) : null;
      conflicts = await claimSubjectKeys(tx, this.db, collegeId, claims);
      if (conflicts.length > 0) return;
      tx.update(ref, {
        name, code, updatedAt: now,
        ...(codeChanged ? { previousCodes: [...new Set([...(cur.previousCodes ?? []), cur.code])].filter((c) => normalizeSubjectCode(c) !== normalizeSubjectCode(code)) } : {}),
        ...(nameChanged ? { previousNames: [...new Set([...(cur.previousNames ?? []), cur.name])].filter((n) => n !== name) } : {}),
        renamedAt: now.toISOString(), renamedByName: p.actor.name ?? "",
      });
      if (oldLock?.exists && oldLock.get("subjectId") === id) tx.delete(oldLockRef);
      const job: Omit<RenameJob, "id"> = {
        subjectId: id, from: { name: cur.name, code: cur.code }, to: { name, code }, groupCourseIds: scope.groupCourseIds,
        status: "RUNNING", stepIndex: 0, cursor: null, updated: {}, startedByUid: p.actor.uid, startedByName: p.actor.name ?? "", startedAt: now.toISOString(),
      };
      tx.set(jobRef, job);
    });
    if (conflicts.length > 0) throw new SubjectRequestError(`That code was just taken by ${conflicts[0].ownerCode} (${conflicts[0].ownerName}).`, 409);
    await writeAuditLogSafe(this.db, collegeId, {
      action: "SUBJECT_RENAMED", performedBy: p.actor.uid, performedByName: p.actor.name, targetId: id,
      details: { from: `${cur.code} ${cur.name}`, to: `${code} ${name}`, regulation, jobId: jobRef.id },
    });
    return { preview: false, jobId: jobRef.id };
  }

  // ── subject department ──────────────────────────────────────────────────
  /**
   * Changes the Subject Departments of master subjects - the department(s) that look after them
   * (syllabus, question bank / paper approval; with two, either HOD decides):
   *   SET     replace with `departmentIds` (0 = none: each branch looks after it again)
   *   ADD     add `departmentIds` to what each subject has
   *   REMOVE  take `departmentIds` off each subject
   * A subject may have at most OWNER_DEPARTMENTS_MAX; one that would go over refuses the whole
   * request (nothing written). Only these fields are written; semester copies, teaching
   * assignments and the timetable are untouched.
   */
  async setOwnerDepartments(p: { collegeId: string; subjectIds: string[]; mode: "SET" | "ADD" | "REMOVE"; departmentIds: string[]; actor?: SubjectActor }): Promise<{ updated: number }> {
    const ids = [...new Set(p.subjectIds.map((x) => String(x ?? "").trim()).filter(Boolean))];
    if (ids.length === 0) throw new SubjectRequestError("Pick at least one subject.");
    if (ids.length > OWNER_DEPARTMENT_MAX) throw new SubjectRequestError(`At most ${OWNER_DEPARTMENT_MAX} subjects at a time.`);
    if (!["SET", "ADD", "REMOVE"].includes(p.mode)) throw new SubjectRequestError("Unknown change.");
    const deptIds = [...new Set(p.departmentIds.map((x) => String(x ?? "").trim()).filter(Boolean))];
    if (p.mode !== "SET" && deptIds.length === 0) throw new SubjectRequestError("Pick a department.");
    if (deptIds.length > OWNER_DEPARTMENTS_MAX) throw new SubjectRequestError(`A subject can have at most ${OWNER_DEPARTMENTS_MAX} Subject Departments.`);
    const college = this.college(p.collegeId);

    const deptSnaps = deptIds.length ? await this.db.getAll(...deptIds.map((id) => college.collection("departments").doc(id))) : [];
    const depts = new Map<string, string>();
    for (const d of deptSnaps) {
      // A department being removed may already be gone - that is fine.
      if (!d.exists) { if (p.mode === "REMOVE") continue; throw new SubjectRequestError("Department not found.", 404); }
      const name = String((d.data() as { name?: string }).name ?? "").trim();
      if (!name && p.mode !== "REMOVE") throw new SubjectRequestError("That department has no name.");
      depts.set(d.id, name);
    }

    const snaps = await this.db.getAll(...ids.map((id) => college.collection("subjects").doc(id)));
    const missing = snaps.filter((s) => !s.exists).length;
    if (missing) throw new SubjectRequestError(`${missing} of the subjects weren't found - reload and try again.`, 404);
    if (snaps.some((s) => !(s.data() as Subject).courseId)) throw new SubjectRequestError("Only Curriculum subjects (a course + regulation) can be given a Subject Department.");

    const plans = snaps.map((s) => {
      const cur = s.data() as Subject;
      const before = ownerDepartmentRefs(cur);
      let next: { id: string; name: string }[];
      if (p.mode === "SET") next = deptIds.map((id) => ({ id, name: depts.get(id)! }));
      else if (p.mode === "ADD") next = [...before, ...deptIds.filter((id) => !before.some((b) => b.id === id)).map((id) => ({ id, name: depts.get(id)! }))];
      else next = before.filter((b) => !deptIds.includes(b.id));
      // Refresh the saved names of the departments kept.
      next = next.map((d) => ({ id: d.id, name: depts.get(d.id) || d.name }));
      return { snap: s, cur, before, next };
    });
    const over = plans.find((x) => x.next.length > OWNER_DEPARTMENTS_MAX);
    if (over) throw new SubjectRequestError(`${over.cur.code} would have more than ${OWNER_DEPARTMENTS_MAX} Subject Departments - remove one first.`);

    const same = (a: { id: string; name: string }[], b: { id: string; name: string }[]) => a.length === b.length && a.every((x, i) => x.id === b[i].id && x.name === b[i].name);
    const changed = plans.filter((x) => !same(x.before, x.next) || !!x.cur.ownerDepartmentId);
    const now = new Date();
    const batch = this.db.batch();
    for (const x of changed) {
      batch.update(x.snap.ref, {
        ...(x.next.length
          ? { ownerDepartments: x.next, ownerDepartmentIds: x.next.map((d) => d.id) }
          : { ownerDepartments: FieldValue.delete(), ownerDepartmentIds: FieldValue.delete() }),
        // The single field from before lists existed is folded into the list.
        ownerDepartmentId: FieldValue.delete(), ownerDepartmentName: FieldValue.delete(),
        updatedAt: now,
      });
    }
    if (changed.length) await batch.commit();
    for (const x of changed) {
      if (same(x.before, x.next)) continue;
      await writeAuditLogSafe(this.db, p.collegeId, {
        action: "SUBJECT_DEPARTMENT_CHANGED",
        performedBy: p.actor?.uid ?? "unknown",
        performedByName: p.actor?.name,
        targetId: x.snap.id,
        details: { code: x.cur.code, name: x.cur.name, regulation: x.cur.regulation, from: x.before.map((d) => d.name), to: x.next.map((d) => d.name) },
      });
    }
    return { updated: changed.filter((x) => !same(x.before, x.next)).length };
  }

  /**
   * Turns "taught in parts" on (two parts: name, units, department) or off (`parts: null`) for one master subject.
   * The parts' departments become its Subject Departments. When a FROZEN syllabus exists the parts must cover
   * exactly its units. Audited.
   */
  async setParts(p: { collegeId: string; subjectId: string; parts: unknown; actor?: SubjectActor }): Promise<{ parts: SubjectPart[] | null }> {
    const college = this.college(p.collegeId);
    const ref = college.collection("subjects").doc(String(p.subjectId ?? ""));
    const snap = p.subjectId ? await ref.get() : null;
    if (!snap?.exists) throw new SubjectRequestError("Subject not found. It may have been deleted.", 404);
    const cur = snap.data() as Subject;
    if (!cur.courseId) throw new SubjectRequestError("Only Curriculum subjects (a course + regulation) can be taught in parts.");
    const before = partsOf(cur);

    if (p.parts === null) {
      if (!before) return { parts: null };
      await ref.update({ parts: FieldValue.delete(), partFirst: FieldValue.delete(), updatedAt: new Date() });
      await writeAuditLogSafe(this.db, p.collegeId, {
        action: "SUBJECT_PARTS_CHANGED", performedBy: p.actor?.uid ?? "unknown", performedByName: p.actor?.name, targetId: snap.id,
        details: { code: cur.code, name: cur.name, from: before.map((x) => `${x.name} ${x.units.join(",")}`), to: [] },
      });
      return { parts: null };
    }

    const [deptSnap, syllabusSnap] = await Promise.all([
      college.collection("departments").get(),
      college.collection("subjectSyllabus").doc(snap.id).get(),
    ]);
    const departments = new Map(deptSnap.docs.map((d) => [d.id, String((d.data() as { name?: string }).name ?? "").trim()] as const).filter(([, n]) => !!n));
    const syl = syllabusSnap.exists ? (syllabusSnap.data() as { status?: string; units?: unknown[] }) : null;
    const unitCount = syl?.status === "FROZEN" && Array.isArray(syl.units) ? syl.units.length : null;
    const { parts, error } = cleanSubjectParts(p.parts, departments, unitCount);
    if (error) throw new SubjectRequestError(error);
    // Mid papers already started for a part keep its name and units: changing them would orphan that work.
    if (before) {
      const same = (a: SubjectPart, b: SubjectPart) => a.name === b.name && a.units.join(",") === b.units.join(",") && a.departmentId === b.departmentId;
      const changedLabels = before.filter((b) => !parts.some((x) => x.key === b.key && same(x, b))).map((b) => partBranchLabel(b));
      if (changedLabels.length) {
        const banks = await college.collection("midQuestionBanks").where("subjectId", "==", snap.id).get();
        const used = banks.docs.filter((d) => changedLabels.includes(String(d.get("branch") ?? "")) && !d.get("withdrawn"));
        if (used.length) throw new SubjectRequestError(`Mid papers are already being prepared for ${[...new Set(used.map((d) => String(d.get("branch"))))].join(", ")} - a part's name, units or department can't change now.`, 409);
      }
    }

    const owners: { id: string; name: string }[] = [];
    for (const x of parts) if (!owners.some((o) => o.id === x.departmentId)) owners.push({ id: x.departmentId, name: x.departmentName });
    // A part's department can't also be a branch with its own papers.
    const ownPapers = (cur.ownBranchPapers ?? []).filter((b) => !owners.some((o) => o.id === b.id));
    await ref.update({
      parts,
      ownerDepartments: owners, ownerDepartmentIds: owners.map((o) => o.id),
      ownerDepartmentId: FieldValue.delete(), ownerDepartmentName: FieldValue.delete(),
      ...(ownPapers.length !== (cur.ownBranchPapers ?? []).length
        ? (ownPapers.length ? { ownBranchPapers: ownPapers, ownBranchPaperIds: ownPapers.map((b) => b.id) } : { ownBranchPapers: FieldValue.delete(), ownBranchPaperIds: FieldValue.delete() })
        : {}),
      updatedAt: new Date(),
    });
    await writeAuditLogSafe(this.db, p.collegeId, {
      action: "SUBJECT_PARTS_CHANGED", performedBy: p.actor?.uid ?? "unknown", performedByName: p.actor?.name, targetId: snap.id,
      details: {
        code: cur.code, name: cur.name,
        from: (before ?? []).map((x) => `${x.name} ${x.units.join(",")} (${x.departmentName})`),
        to: parts.map((x) => `${x.name} ${x.units.join(",")} (${x.departmentName})`),
      },
    });
    return { parts };
  }

  /**
   * For a subject taught in parts: which part each section takes first (`first`: sectionId -> "A" | "B") and which
   * part each faculty row teaches (`assignmentParts`: teaching assignment id -> "A" | "B" | null). Only the entries
   * sent change. Every assignment must be one of this subject's. Audited.
   */
  async setPartPlan(p: { collegeId: string; subjectId: string; first: Record<string, unknown>; assignmentParts: Record<string, unknown>; actor?: SubjectActor }): Promise<{ sections: number; faculty: number }> {
    const college = this.college(p.collegeId);
    const ref = college.collection("subjects").doc(String(p.subjectId ?? ""));
    const snap = p.subjectId ? await ref.get() : null;
    if (!snap?.exists) throw new SubjectRequestError("Subject not found. It may have been deleted.", 404);
    const cur = snap.data() as Subject;
    if (!partsOf(cur)) throw new SubjectRequestError("Set the subject's two parts first.");

    const first: Record<string, PartKey> = {};
    for (const [sectionId, v] of Object.entries(p.first ?? {})) {
      if (!/^[A-Za-z0-9_-]{1,128}$/.test(sectionId)) throw new SubjectRequestError("Unknown section.");
      if (!isPartKey(v)) throw new SubjectRequestError("Pick which part each section takes first.");
      first[sectionId] = v;
    }
    const assignmentIds = Object.keys(p.assignmentParts ?? {});
    if (assignmentIds.length > 400 || Object.keys(first).length > 400) throw new SubjectRequestError("Too many changes at once.");
    for (const v of Object.values(p.assignmentParts ?? {})) if (v !== null && !isPartKey(v)) throw new SubjectRequestError("Pick the part each faculty member teaches.");
    const aSnaps = assignmentIds.length ? await this.db.getAll(...assignmentIds.map((id) => college.collection("teachingAssignments").doc(id))) : [];
    const { loadCompletedSemesterLockError } = await import("@/lib/teaching/assignmentSemester");
    for (const a of aSnaps) {
      if (!a.exists || (a.data() as { subjectId?: string }).subjectId !== snap.id) throw new SubjectRequestError("A teaching assignment was not found for this subject. Reload and try again.", 404);
      const lockError = await loadCompletedSemesterLockError(this.db, p.collegeId, a.data() as Record<string, unknown>);
      if (lockError) throw new SubjectRequestError(lockError, 409);
    }

    // A section's order decides which part's paper it writes in each Mid: once a part's paper is printed for this
    // subject, the order of the sections that wrote it can't change.
    const changedSections = Object.keys(first).filter((id) => (cur.partFirst?.[id] ?? "A") !== first[id]);
    if (changedSections.length) {
      const labels = new Set(partsOf(cur)!.map((x) => partBranchLabel(x)));
      const finals = (await college.collection("midPaperChoices").where("subjectId", "==", snap.id).get()).docs
        .filter((d) => labels.has(String(d.get("branch") ?? "")) && d.get("final"));
      if (finals.length) {
        const bankIds = [...new Set(finals.map((d) => String(d.get("bankId") ?? "")).filter(Boolean))];
        const banks = bankIds.length ? await this.db.getAll(...bankIds.map((id) => college.collection("midQuestionBanks").doc(id))) : [];
        const printed = new Set(banks.flatMap((b) => ((b.get("sections") ?? []) as { sectionId: string }[]).map((x) => x.sectionId)));
        const locked = changedSections.filter((id) => printed.has(id));
        if (locked.length) throw new SubjectRequestError(`A Mid paper is already printed for ${locked.length === 1 ? "one of these sections" : `${locked.length} of these sections`} - their order can't change now.`, 409);
      }
    }
    const batch = new ChunkedBatch(this.db);
    const now = new Date();
    if (Object.keys(first).length) {
      const update: Record<string, unknown> = { updatedAt: now };
      for (const [sectionId, v] of Object.entries(first)) update[`partFirst.${sectionId}`] = v;
      batch.update(ref, update);
    }
    for (const a of aSnaps) {
      const v = p.assignmentParts[a.id];
      batch.update(a.ref, { part: v === null ? FieldValue.delete() : v, updatedAt: now });
    }
    await batch.commit();
    await writeAuditLogSafe(this.db, p.collegeId, {
      action: "SUBJECT_PART_PLAN_CHANGED", performedBy: p.actor?.uid ?? "unknown", performedByName: p.actor?.name, targetId: snap.id,
      details: { code: cur.code, name: cur.name, first, assignmentParts: p.assignmentParts },
    });
    return { sections: Object.keys(first).length, faculty: aSnaps.length };
  }

  /**
   * Sets which branches prepare and approve their OWN Mid papers for one subject (`ownBranchPapers`), although it
   * has a Subject Department: in those branches the branch's HOD assigns setters from the branch and approves.
   * Needs a Subject Department; a Subject Department itself can't be listed. Refused (nothing written) while a
   * branch being switched has setters assigned in an open deadline or a paper not yet approved.
   */
  async setOwnBranchPapers(p: { collegeId: string; subjectId: string; departmentIds: string[]; actor?: SubjectActor }): Promise<{ changed: boolean }> {
    const college = this.college(p.collegeId);
    const deptIds = [...new Set(p.departmentIds.map((x) => String(x ?? "").trim()).filter(Boolean))];
    if (deptIds.length > OWN_BRANCH_PAPERS_MAX) throw new SubjectRequestError(`At most ${OWN_BRANCH_PAPERS_MAX} branches.`);
    const ref = college.collection("subjects").doc(String(p.subjectId ?? ""));
    const snap = p.subjectId ? await ref.get() : null;
    if (!snap?.exists) throw new SubjectRequestError("Subject not found. It may have been deleted.", 404);
    const cur = snap.data() as Subject;
    const owners = ownerDepartmentRefs(cur);
    if (!owners.length && deptIds.length) throw new SubjectRequestError("Set the Subject Department first. Without one, every branch already prepares and approves its own papers.");
    if (deptIds.some((id) => owners.some((o) => o.id === id))) throw new SubjectRequestError("A Subject Department already approves its own branch's papers. Pick another branch.");

    const deptSnaps = deptIds.length ? await this.db.getAll(...deptIds.map((id) => college.collection("departments").doc(id))) : [];
    const next: { id: string; name: string }[] = [];
    for (const d of deptSnaps) {
      if (!d.exists) throw new SubjectRequestError("Department not found. It may have been deleted.", 404);
      const name = String((d.data() as { name?: string }).name ?? "").trim();
      if (!name) throw new SubjectRequestError("That department has no name.");
      next.push({ id: d.id, name });
    }
    const before = (cur.ownBranchPapers ?? []).filter((d) => d?.id);
    const switched = [
      ...next.filter((d) => !before.some((b) => b.id === d.id)).map((d) => d.name),
      ...before.filter((b) => !next.some((d) => d.id === b.id)).map((b) => b.name),
    ];
    const renamed = next.some((d) => before.some((b) => b.id === d.id && b.name !== d.name));
    if (!switched.length && !renamed) return { changed: false };

    if (switched.length) {
      const [aSnap, bSnap] = await Promise.all([
        college.collection("midBankAssignments").where("subjectId", "==", snap.id).get(),
        college.collection("midQuestionBanks").where("subjectId", "==", snap.id).get(),
      ]);
      const assignments = aSnap.docs.map((d) => d.data() as { branch: string; branches?: string[]; facultyIds?: string[]; deadlineId: string });
      const banks = bSnap.docs.map((d) => d.data() as { branch: string; branches?: string[]; deadlineId: string; withdrawn?: unknown; approval?: string });
      const deadlineIds = [...new Set([...assignments, ...banks].map((x) => x.deadlineId).filter(Boolean))];
      const dSnaps = deadlineIds.length ? await this.db.getAll(...deadlineIds.map((id) => college.collection("midBankDeadlines").doc(id))) : [];
      const deadlines = new Map(dSnaps.filter((d) => d.exists).map((d) => [d.id, d.data() as { deadline: string; midNumber?: number }]));
      const blockers = ownBranchPaperBlockers(switched, assignments, banks, deadlines);
      if (blockers.length) throw new SubjectRequestError(`Unable to change ${cur.code}. ${blockers.join(" ")}`, 409);
    }

    await ref.update({
      ...(next.length
        ? { ownBranchPapers: next, ownBranchPaperIds: next.map((d) => d.id) }
        : { ownBranchPapers: FieldValue.delete(), ownBranchPaperIds: FieldValue.delete() }),
      updatedAt: new Date(),
    });
    if (switched.length) {
      await writeAuditLogSafe(this.db, p.collegeId, {
        action: "SUBJECT_OWN_BRANCH_PAPERS_CHANGED",
        performedBy: p.actor?.uid ?? "unknown",
        performedByName: p.actor?.name,
        targetId: snap.id,
        details: { code: cur.code, name: cur.name, regulation: cur.regulation, subjectDepartments: owners.map((o) => o.name), from: before.map((d) => d.name), to: next.map((d) => d.name) },
      });
      // Tell the HODs on both sides: the Subject Department(s) and every branch switched over or back.
      const touched = [...owners.map((o) => o.id), ...next.map((d) => d.id), ...before.map((d) => d.id)];
      const hodSnaps = await this.db.getAll(...[...new Set(touched)].map((id) => college.collection("departments").doc(id)));
      const hodUids = [...new Set(hodSnaps.map((d) => String((d.data() as { hodUid?: string } | undefined)?.hodUid ?? "")).filter(Boolean))];
      const now = next.map((d) => d.name);
      const message = now.length
        ? `${now.join(", ")} now prepare${now.length === 1 ? "s" : ""} and approve${now.length === 1 ? "s" : ""} their own Mid papers for ${cur.name} (${cur.code}); ${owners.map((o) => o.name).join(" / ")} looks after the other branches.`
        : `${owners.map((o) => o.name).join(" / ")} again prepares and approves the Mid papers of every branch for ${cur.name} (${cur.code}).`;
      await Promise.all(hodUids.map((uid) => notify(this.db, p.collegeId, uid, "SUBJECT_OWN_BRANCH_PAPERS_CHANGED", "Mid Paper Approval Changed", message)));
    }
    return { changed: true };
  }

  /** Saves (or removes, `file: null`) a subject's syllabus document. Nothing else on the subject changes. */
  async setSyllabus(p: { collegeId: string; id: string; file: { url: string; fileName: string } | null; actor?: SubjectActor }): Promise<void> {
    const ref = this.college(p.collegeId).collection("subjects").doc(p.id);
    const snap = await ref.get();
    if (!snap.exists) throw new SubjectRequestError("Subject not found.", 404);
    const cur = snap.data() as Subject;
    const now = new Date();
    await ref.update(p.file
      ? { syllabusUrl: p.file.url, syllabusFileName: p.file.fileName, syllabusUpdatedAt: now, syllabusUpdatedByName: p.actor?.name ?? "", updatedAt: now }
      : { syllabusUrl: FieldValue.delete(), syllabusFileName: FieldValue.delete(), syllabusUpdatedAt: FieldValue.delete(), syllabusUpdatedByName: FieldValue.delete(), updatedAt: now });
    await writeAuditLogSafe(this.db, p.collegeId, {
      action: "SUBJECT_SYLLABUS_CHANGED",
      performedBy: p.actor?.uid ?? "unknown",
      performedByName: p.actor?.name,
      targetId: p.id,
      details: { code: cur.code, name: cur.name, regulation: cur.regulation, file: p.file?.fileName ?? null },
    });
  }

  // ── delete ──────────────────────────────────────────────────────────────
  /** Deletes a subject nothing refers to. Anything in use must be unassigned first (or the subject deactivated). */
  async remove(p: { collegeId: string; id: string; actor?: SubjectActor }): Promise<void> {
    const { collegeId, id } = p;
    const college = this.college(collegeId);
    const ref = college.collection("subjects").doc(id);
    const snap = await ref.get();
    if (!snap.exists) throw new SubjectRequestError("Subject not found.", 404);
    const s = snap.data() as Subject;

    const probes = await Promise.all(
      (["subjectSemesterAssignments", "teachingAssignments", "timetableSlots"] as const).map((c) =>
        college.collection(c).where("subjectId", "==", id).limit(1).get().then((r) => !r.empty),
      ),
    );
    const [assigned, taught, scheduled] = probes;
    if (assigned) throw new SubjectRequestError("This subject is still assigned to a department's semester. Unassign it everywhere first.", 409);
    if (taught) throw new SubjectRequestError("This subject still has teaching assignments. Remove or reassign them first.", 409);
    if (scheduled) throw new SubjectRequestError("This subject still has timetable periods. Remove them first.", 409);

    const batch = this.db.batch();
    batch.delete(ref);
    if (s.courseId) {
      const scopeId = s.catalogId || (await this.safeScopeId(collegeId, s.courseId));
      const regulation = (s.regulation ?? "").trim();
      // A shared (non-teaching) code's lock may belong to another subject: release it only when it is this one's.
      const codeLockRef = college.collection("subjectKeys").doc(keyDocId({ field: "code", scope: scopeId, regulation, value: s.code }));
      const codeLock = await codeLockRef.get();
      if (!codeLock.exists || !codeLock.get("subjectId") || codeLock.get("subjectId") === id) batch.delete(codeLockRef);
      batch.delete(college.collection("subjectKeys").doc(keyDocId({ field: "name", scope: scopeId, regulation, value: s.name })));
    }
    await batch.commit();
    await writeAuditLogSafe(this.db, collegeId, {
      action: "SUBJECT_DELETED",
      performedBy: p.actor?.uid ?? "unknown",
      performedByName: p.actor?.name,
      targetId: id,
      details: { code: s.code, name: s.name, regulation: s.regulation },
    });
  }

  private async safeScopeId(collegeId: string, courseId: string): Promise<string> {
    const c = await this.college(collegeId).collection("courses").doc(courseId).get();
    return (c.data() as { catalogId?: string } | undefined)?.catalogId || courseId;
  }
}
