import type { Firestore } from "firebase-admin/firestore";
import { endMemberships } from "@/lib/functionalUnits/endMembership";
import { syncGatePassesOfStudents } from "@/lib/gatePasses/keepCurrent";
import { isStaleWrite, unchangedSince } from "@/lib/firestore/staleWrite";
import { FieldValue } from "firebase-admin/firestore";
import { getAdminAuth } from "@/lib/firebase/admin";
import { getHodDepartmentScope } from "@/lib/departments/scope";
import { canHodEditDepartmentYear, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { departmentHistoryEntry } from "@/lib/students/departmentHistory";
import { setStudentLoginActive } from "@/lib/students/provisionLogin";
import { invalidateSectionCountCache } from "@/lib/students/sectionCounts";
import { invalidateSectionRosterCache } from "@/lib/students/sectionRosterCache";
import { releaseClassRepresentative, restoreClassRepresentative, sectionOf } from "@/lib/students/sectionOfStudent";
import { detainedStay, leaveSectionUpdate, planDetain, planPlacement } from "@/lib/students/lifecycle";
import { loadEffectiveTiming, resolveCurrentSemester } from "@/lib/college/semester";
import { writeAuditLog } from "@/lib/audit/writeAuditLog";
import { batchNotify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import type { CourseYearTiming, Section, StudentRecord } from "@/types";

// The writes behind a student's lifecycle (api/college/students/[id]/lifecycle and the bulk route): DETAIN (flag;
// they stay in the section until the Class-Work End of the semester they are detained in, then leave its roster),
// LEAVE_SECTION (take a detained student out of the section now), PLACE (into a junior batch's section of the same
// year), DISCONTINUE, REINSTATE (Principal / VP only), REMOVE (undo a detention or a discontinuation as if it never
// happened; undoing a discontinuation is Principal / VP only like Reinstate). One student at a time; a refusal writes nothing.

export type LifecycleAction = "DETAIN" | "LEAVE_SECTION" | "PLACE" | "DISCONTINUE" | "REINSTATE" | "REMOVE";
export const LIFECYCLE_ACTIONS: LifecycleAction[] = ["DETAIN", "LEAVE_SECTION", "PLACE", "DISCONTINUE", "REINSTATE", "REMOVE"];

export interface LifecycleActor { collegeId: string; uid: string; role: string; name: string }

export type LifecycleResult = { ok: true; warning?: string; details?: Record<string, unknown> } | { ok: false; status: number; error: string };

/** Per-request memo (bulk runs share it): departments for the HOD scope check, timings, courses. */
export interface LifecycleCache {
  hodCheck?: (department: string, year: number) => boolean;
  timings: Map<string, CourseYearTiming | null>;
  catalogs: Map<string, string | undefined>;
}

export async function lifecycleCache(db: Firestore, actor: LifecycleActor): Promise<LifecycleCache> {
  const cache: LifecycleCache = { timings: new Map(), catalogs: new Map() };
  if (actor.role === "HOD") {
    const scope = await getHodDepartmentScope(db, actor.collegeId, actor.uid);
    const deptsSnap = await db.collection("colleges").doc(actor.collegeId).collection("departments").get();
    const all = deptsSnap.docs.map((d) => ({ id: d.id, ...(d.data() as object) })) as DepartmentYearRow[];
    cache.hodCheck = (department, year) => !!scope?.departmentName && canHodEditDepartmentYear(scope, all, department, year);
  }
  return cache;
}

async function timingOf(db: Firestore, collegeId: string, cache: LifecycleCache, courseId: string | undefined | null, year: number) {
  if (!courseId) return null;
  const key = `${courseId}_${year}`;
  if (!cache.timings.has(key)) cache.timings.set(key, await loadEffectiveTiming(db, collegeId, courseId, year));
  return cache.timings.get(key) ?? null;
}

async function catalogOf(collegeRef: FirebaseFirestore.DocumentReference, cache: LifecycleCache, courseId: string) {
  if (!cache.catalogs.has(courseId)) {
    const cs = await collegeRef.collection("courses").doc(courseId).get();
    cache.catalogs.set(courseId, (cs.data() as { catalogId?: string } | undefined)?.catalogId);
  }
  return cache.catalogs.get(courseId);
}

export async function applyLifecycle(
  db: Firestore,
  actor: LifecycleActor,
  cache: LifecycleCache,
  studentId: string,
  input: { action: LifecycleAction; reason?: string; targetSectionId?: string; now?: Date; dryRun?: boolean },
): Promise<LifecycleResult> {
  const { action } = input;
  if (action === "REINSTATE" && !["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"].includes(actor.role)) {
    return { ok: false, status: 403, error: "Only the Principal can reinstate a discontinued student." };
  }
  if (action === "REMOVE" && !["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"].includes(actor.role)) {
    // Detentions may be removed by whoever may detain; a discontinuation only by those who may reinstate (checked below).
    const pre = await db.collection("colleges").doc(actor.collegeId).collection("students").doc(studentId).get();
    if (pre.exists && (pre.data() as { status?: string }).status === "DISCONTINUED") {
      return { ok: false, status: 403, error: "Only the Principal can remove a discontinued student from the register." };
    }
  }
  const reason = (input.reason ?? "").trim().slice(0, 500);
  const collegeRef = db.collection("colleges").doc(actor.collegeId);
  const studentRef = collegeRef.collection("students").doc(studentId);
  const snap = await studentRef.get();
  if (!snap.exists) return { ok: false, status: 404, error: "Student not found. The record may have been deleted." };
  const student = { id: snap.id, ...snap.data() } as StudentRecord;
  if (cache.hodCheck && !cache.hodCheck(student.department, student.year)) {
    return { ok: false, status: 403, error: "This student is outside your department." };
  }

  const now = input.now ?? new Date();
  const batch = db.batch();
  let auditAction: string;
  let details: Record<string, unknown>;
  let loginActive: boolean | null = null;
  const notices: { uids: string[]; type: string; title: string; message: string; link?: string }[] = [];

  if (action === "DETAIN") {
    if (!reason) return { ok: false, status: 400, error: "Enter the reason for detaining the student." };
    const timing = await timingOf(db, actor.collegeId, cache, student.courseId, student.year);
    const stay = detainedStay(timing, now);
    const plan = planDetain(student, { now, reason, stay, semester: resolveCurrentSemester(timing, now) });
    if (!plan.ok) return { ok: false, status: 400, error: plan.reason };
    const section = await sectionOf(collegeRef, student);
    batch.update(studentRef, plan.update, ...unchangedSince(snap));
    if (stay.leaveNow && student.section) {
      const h = departmentHistoryEntry(db, actor.collegeId, studentId, student.department, "", student.year, now, student.section);
      batch.set(h.ref, h.data);
      // Out of the section at once: a Class Representative place there goes too.
      await releaseClassRepresentative(collegeRef, batch, student, now, section);
    }
    auditAction = "STUDENT_DETAINED";
    details = { year: student.year, section: student.section || "", reason, inSectionUntil: stay.until, leftSection: stay.leaveNow };
    const when = stay.leaveNow ? "They are no longer in the section's class list." : stay.until ? `They stay in the section until ${dmy(stay.until)} (Class-Work End).` : "";
    const who = `${student.name}${student.rollNumber ? ` (${student.rollNumber})` : ""}`;
    const staff = [section?.facultyInchargeUid, student.mentorUid].filter((u): u is string => !!u);
    if (staff.length) notices.push({ uids: staff, type: "STUDENT_DETAINED", title: "Student Detained", message: `${who} of Year ${student.year} ${student.section || ""} is detained: ${reason}. ${when}`.trim() });
    if (student.uid) notices.push({ uids: [student.uid], type: "STUDENT_DETAINED", title: "You Are Detained", message: `You are detained in Year ${student.year}: ${reason}. You will repeat the year with a junior batch. Your login stays open to view your records.` });
  } else if (action === "LEAVE_SECTION") {
    if (student.status !== "DETAINED") return { ok: false, status: 400, error: "Only a detained student can be taken out of the section here." };
    if (!student.section) return { ok: false, status: 400, error: "The student is already out of the section." };
    batch.update(studentRef, leaveSectionUpdate(now, student.labBatch), ...unchangedSince(snap));
    const h = departmentHistoryEntry(db, actor.collegeId, studentId, student.department, "", student.year, now, student.section);
    batch.set(h.ref, h.data);
    await releaseClassRepresentative(collegeRef, batch, student, now);
    auditAction = "STUDENT_DETAINED_LEFT_SECTION";
    details = { year: student.year, fromSection: student.section, early: true };
  } else if (action === "PLACE") {
    if (!input.targetSectionId) return { ok: false, status: 400, error: "Select the section the student will repeat the year in." };
    const targetSnap = await collegeRef.collection("sections").doc(input.targetSectionId).get();
    if (!targetSnap.exists) return { ok: false, status: 404, error: "Section not found. It may have been deleted." };
    const target = { id: targetSnap.id, ...(targetSnap.data() as object) } as Section;
    if (cache.hodCheck && !cache.hodCheck(target.department, target.year)) {
      return { ok: false, status: 403, error: "That section is outside your department." };
    }
    const targetTiming = await timingOf(db, actor.collegeId, cache, target.courseId, target.year);
    const plan = planPlacement(student, target, {
      targetSemester: resolveCurrentSemester(targetTiming, now),
      studentCatalogId: student.courseId ? await catalogOf(collegeRef, cache, student.courseId) : undefined,
      targetCatalogId: target.courseId ? await catalogOf(collegeRef, cache, target.courseId) : undefined,
      now,
    });
    if (!plan.ok) return { ok: false, status: 400, error: plan.reason };
    if (student.rollNumber) {
      const dup = await collegeRef.collection("students")
        .where("rollNumber", "==", student.rollNumber)
        .where("department", "==", target.department)
        .where("courseId", "==", target.courseId ?? "")
        .where("section", "==", target.name)
        .where("year", "==", target.year)
        .get();
      if (dup.docs.some((d) => d.id !== studentId)) return { ok: false, status: 400, error: "Regd. No already exists in the target section." };
    }
    batch.update(studentRef, plan.update, ...unchangedSince(snap));
    const history = departmentHistoryEntry(db, actor.collegeId, studentId, target.department, target.name, target.year, now, student.section || "");
    batch.set(history.ref, history.data);
    auditAction = "STUDENT_DETAINED_PLACED";
    details = { year: target.year, fromSection: student.section || student.detainedFromSection || "", toSection: target.name, toBatch: target.batch ?? "" };
    const staff = [target.facultyInchargeUid, student.mentorUid].filter((u): u is string => !!u);
    if (staff.length) notices.push({ uids: staff, type: "STUDENT_DETAINED_PLACED", title: "Repeating Student Joined", message: `${student.name}${student.rollNumber ? ` (${student.rollNumber})` : ""} repeats Year ${target.year} in section ${target.name}${target.batch ? ` (${target.batch})` : ""}.` });
    if (student.uid) notices.push({ uids: [student.uid], type: "STUDENT_DETAINED_PLACED", title: "Your New Section", message: `You repeat Year ${target.year} in section ${target.name}${target.batch ? ` (${target.batch})` : ""}.` });
  } else if (action === "DISCONTINUE") {
    if (student.status === "DISCONTINUED") return { ok: false, status: 400, error: "The student is already discontinued." };
    if (student.status === "GRADUATED") return { ok: false, status: 400, error: "A graduated student can't be discontinued." };
    if (!reason) return { ok: false, status: 400, error: "Enter the reason the student is discontinued." };
    batch.update(studentRef, {
      status: "DISCONTINUED",
      discontinuedAt: now,
      discontinuedReason: reason,
      // Where they were, kept so the record (and a reinstatement) still knows.
      discontinuedFrom: {
        department: student.department, secondaryDepartment: student.secondaryDepartment ?? null,
        section: student.section || student.detainedFromSection || "", year: student.year, courseId: student.courseId ?? null, labBatch: student.labBatch ?? "",
      },
      // Out of every class: rosters are built from section membership.
      section: "",
      labBatch: "",
      // The mentor is released (kept for the record).
      ...(student.mentorUid ? {
        mentorBeforeDiscontinue: { uid: student.mentorUid, name: student.mentorName ?? "" },
        mentorUid: FieldValue.delete(), mentorName: FieldValue.delete(), mentorAssignedBy: FieldValue.delete(), mentorAssignedAt: FieldValue.delete(),
      } : {}),
      updatedAt: now,
    }, ...unchangedSince(snap));
    const history = departmentHistoryEntry(db, actor.collegeId, studentId, student.department, "", student.year, now, student.section || "");
    batch.set(history.ref, history.data);
    // A Class Representative picked from the section is dropped from it.
    await releaseClassRepresentative(collegeRef, batch, student, now);
    loginActive = false;
    auditAction = "STUDENT_DISCONTINUED";
    details = { fromYear: student.year, fromSection: student.section || "", reason, mentorReleased: !!student.mentorUid };
  } else if (action === "REMOVE") {
    const gone = FieldValue.delete();
    if (student.status === "DETAINED") {
      const left = !student.section;
      const upd: Record<string, unknown> = {
        status: "REGULAR", updatedAt: now,
        detainedAt: gone, detainedReason: gone, detainedFromYear: gone, detainedFromSection: gone, detainedFromDepartment: gone,
        detainedFromSecondaryDepartment: gone, detainedFromCourseId: gone, detainedFromBatch: gone, detainedUntil: gone, detainedOutAt: gone,
        labBatchBeforeExit: gone, classRepBeforeExit: gone, detainedSemester: gone,
      };
      let restored = !left;
      if (left && student.detainedFromSection) {
        const home = await sectionOf(collegeRef, {
          ...student, section: student.detainedFromSection, year: student.detainedFromYear ?? student.year,
          department: student.detainedFromDepartment || student.department, secondaryDepartment: student.detainedFromSecondaryDepartment ?? null,
          courseId: student.detainedFromCourseId ?? student.courseId,
        } as StudentRecord);
        if (home) {
          Object.assign(upd, {
            section: student.detainedFromSection, year: student.detainedFromYear ?? student.year,
            department: student.detainedFromDepartment || student.department, secondaryDepartment: student.detainedFromSecondaryDepartment ?? null,
            courseId: student.detainedFromCourseId ?? student.courseId ?? null,
            ...(student.detainedFromBatch ? { batch: student.detainedFromBatch } : {}),
            ...(student.labBatchBeforeExit ? { labBatch: student.labBatchBeforeExit } : {}),
          });
          await restoreClassRepresentative(collegeRef, batch, student, now);
          const h = departmentHistoryEntry(db, actor.collegeId, studentId, String(upd.department), student.detainedFromSection, Number(upd.year), now, "");
          batch.set(h.ref, h.data);
          restored = true;
        }
      }
      batch.update(studentRef, upd, ...unchangedSince(snap));
      auditAction = "STUDENT_DETAINED_REMOVED";
      details = { year: student.year, section: student.detainedFromSection || student.section || "", restoredToSection: restored };
      if (!restored) {
        details.warning = "Detention removed, but their old section no longer exists - place them in a section from the Students page.";
      }
    } else if (student.status === "DISCONTINUED") {
      const from = student.discontinuedFrom;
      const wasDetained = !!student.detainedAt && !student.detainedPlacedAt;
      const home = !wasDetained && from?.section ? await sectionOf(collegeRef, { ...student, section: from.section, year: from.year, department: from.department, secondaryDepartment: from.secondaryDepartment, courseId: from.courseId ?? undefined } as StudentRecord) : null;
      batch.update(studentRef, {
        status: wasDetained ? "DETAINED" : "REGULAR", updatedAt: now,
        discontinuedAt: gone, discontinuedReason: gone, discontinuedFrom: gone, mentorBeforeDiscontinue: gone, reinstatedAt: gone, classRepBeforeExit: gone,
        ...(from?.department ? { department: from.department } : {}),
        ...(from?.year ? { year: from.year } : {}),
        ...(from?.courseId ? { courseId: from.courseId } : {}),
        secondaryDepartment: from?.secondaryDepartment ?? null,
        ...(home ? { section: from!.section, labBatch: from!.labBatch || "" } : {}),
        ...(student.mentorBeforeDiscontinue?.uid ? { mentorUid: student.mentorBeforeDiscontinue.uid, mentorName: student.mentorBeforeDiscontinue.name ?? "" } : {}),
      }, ...unchangedSince(snap));
      if (home) {
        const h = departmentHistoryEntry(db, actor.collegeId, studentId, from!.department, from!.section, from!.year, now, "");
        batch.set(h.ref, h.data);
        await restoreClassRepresentative(collegeRef, batch, student, now);
      }
      loginActive = true;
      auditAction = "STUDENT_DISCONTINUED_REMOVED";
      details = { year: from?.year ?? student.year, section: from?.section || "", restoredToSection: !!home, backToDetained: wasDetained };
      if (!home && !wasDetained) details.warning = "Discontinuation removed, but their old section could not be restored - place them in a section from the Students page.";
    } else {
      return { ok: false, status: 400, error: "Only a detained or discontinued student can be removed from this register." };
    }
  } else {
    if (student.status !== "DISCONTINUED") return { ok: false, status: 400, error: "Only a discontinued student can be reinstated." };
    const from = student.discontinuedFrom;
    batch.update(studentRef, {
      status: "REGULAR",
      reinstatedAt: now,
      // Back on the rolls but not in a class: the HOD/office places them again.
      ...(from?.department ? { department: from.department } : {}),
      ...(from?.year ? { year: from.year } : {}),
      ...(from?.courseId ? { courseId: from.courseId } : {}),
      secondaryDepartment: from?.secondaryDepartment ?? null,
      updatedAt: now,
    }, ...unchangedSince(snap));
    loginActive = true;
    auditAction = "STUDENT_REINSTATED";
    details = { reason };
  }

  // A check run (bulk preview): every rule above passed; nothing is written.
  if (input.dryRun) return { ok: true, details };
  try {
    await batch.commit();
  } catch (err) {
    if (isStaleWrite(err)) return { ok: false, status: 409, error: "Unable to save: this student's record changed just now. Reload and try again." };
    throw err;
  }
  await invalidateSectionCountCache(actor.collegeId);
  invalidateSectionRosterCache(actor.collegeId);
  await syncGatePassesOfStudents(db, actor.collegeId, [studentId]); // today's gate pass follows the student's status and section
  if (auditAction === "STUDENT_DISCONTINUED") {
    await endMemberships(db, actor.collegeId, [`S_${studentId}`], { uid: actor.uid, name: actor.name }, "DISCONTINUED");
  }

  let warning: string | undefined;
  if (loginActive !== null && student.uid) {
    try {
      await setStudentLoginActive(db, await getAdminAuth(), actor.collegeId, student.uid, loginActive);
    } catch (err) {
      console.error("[lifecycleServer] login update failed", err);
      warning = "The student was updated, but their login could not be switched. Try again.";
    }
  }
  for (const n of notices) await batchNotify(db, actor.collegeId, n.uids.filter((u) => u !== actor.uid), n.type, n.title, n.message, n.link);
  await writeAuditLog(db, actor.collegeId, {
    action: auditAction,
    performedBy: actor.uid,
    performedByName: actor.name,
    targetId: studentId,
    details: { name: student.name, rollNumber: student.rollNumber, ...details },
  });
  const detailWarning = typeof details.warning === "string" ? details.warning : undefined;
  warning = warning ?? detailWarning;
  return { ok: true, ...(warning ? { warning } : {}) };
}
