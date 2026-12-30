import type { Firestore } from "firebase-admin/firestore";
import { istDay } from "@/lib/college/semesterDates";
import { departmentHistoryEntry } from "@/lib/students/departmentHistory";
import { detainedStay, dueToLeaveSection, leaveSectionUpdate } from "@/lib/students/lifecycle";
import { loadEffectiveTiming } from "@/lib/college/semester";
import type { CourseYearTiming } from "@/types";
import { invalidateSectionCountCache } from "@/lib/students/sectionCounts";
import { invalidateSectionRosterCache } from "@/lib/students/sectionRosterCache";
import { releaseClassRepresentative } from "@/lib/students/sectionOfStudent";
import { writeAuditLog } from "@/lib/audit/writeAuditLog";
import type { StudentRecord } from "@/types";

// Daily (api/cron/semester-close): a detained student stays in their section until the Class-Work End of the
// semester they were detained in (StudentRecord.detainedUntil); the day after, they leave the section - out of its
// roster, attendance, marks sheets and strength - until they are placed in a junior batch. Their department, year
// and everything already recorded stay. Idempotent: a student already out of the section is not due again.
// Students detained before `detainedUntil` existed get it worked out from their semester on the day they were
// detained (the same rule as a new detention) and stored first.

const toDate = (v: unknown): Date | null => {
  if (v instanceof Date) return v;
  if (v && typeof (v as { toDate?: () => Date }).toDate === "function") return (v as { toDate: () => Date }).toDate();
  return null;
};

export async function releaseDetainedStudents(db: Firestore, collegeId: string, now: Date = new Date(), opts: { dryRun?: boolean } = {}): Promise<{ id: string; name: string; rollNumber?: string; section: string; until: string }[]> {
  const today = istDay(now);
  const collegeRef = db.collection("colleges").doc(collegeId);
  const snap = await collegeRef.collection("students").where("status", "==", "DETAINED").get();
  const students = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StudentRecord, "id">) }));
  // Older detentions: no `detainedUntil` field at all.
  const timings = new Map<string, CourseYearTiming | null>();
  const stamps: { id: string; until: string | null }[] = [];
  for (const s of students) {
    if (!s.section || "detainedUntil" in s) continue;
    const at = toDate(s.detainedAt) ?? now;
    let timing: CourseYearTiming | null = null;
    if (s.courseId) {
      const key = `${s.courseId}_${s.year}`;
      if (!timings.has(key)) timings.set(key, await loadEffectiveTiming(db, collegeId, s.courseId, s.year));
      timing = timings.get(key) ?? null;
    }
    const stay = detainedStay(timing, at);
    const until = stay.leaveNow ? istDay(at) : stay.until;
    s.detainedUntil = until;
    stamps.push({ id: s.id, until });
  }
  if (!opts.dryRun && stamps.length) {
    const batch = db.batch();
    for (const st of stamps) batch.update(collegeRef.collection("students").doc(st.id), { detainedUntil: st.until });
    await batch.commit();
  }
  const due = students.filter((s) => dueToLeaveSection(s, today));
  const out = due.map((s) => ({ id: s.id, name: s.name, rollNumber: s.rollNumber, section: s.section, until: s.detainedUntil as string }));
  if (opts.dryRun || due.length === 0) return out;
  for (let i = 0; i < due.length; i += 200) {
    const batch = db.batch();
    for (const s of due.slice(i, i + 200)) {
      batch.update(collegeRef.collection("students").doc(s.id), leaveSectionUpdate(now, s.labBatch));
      const h = departmentHistoryEntry(db, collegeId, s.id, s.department, "", s.year, now, s.section);
      batch.set(h.ref, h.data);
    }
    await batch.commit();
  }
  // Each on its own write: two Class Representatives of one section leaving the same day must not overwrite each other.
  for (const s of due) {
    const b = db.batch();
    if (await releaseClassRepresentative(collegeRef, b, s, now)) await b.commit();
  }
  await invalidateSectionCountCache(collegeId);
  invalidateSectionRosterCache(collegeId);
  for (const s of due) {
    await writeAuditLog(db, collegeId, {
      action: "STUDENT_DETAINED_LEFT_SECTION", performedBy: "system", performedByName: "Daily sweep", targetId: s.id,
      details: { name: s.name, rollNumber: s.rollNumber, year: s.year, fromSection: s.section, classWorkEnd: s.detainedUntil },
    });
  }
  return out;
}
