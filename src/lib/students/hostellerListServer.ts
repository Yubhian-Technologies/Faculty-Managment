import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { storedHosteller } from "./hostellerSync";
import { changesOf, courseOf, HOSTELLER_LIST_YEARS, planHostellerList, type HostellerPlan, type HostellerScope, type ListStudent } from "./hostellerList";

// Reads and writes of the Hosteller List. Every apply is a "run" (studentBulkUpdates/{runId}) with one backup row per
// changed student, written in the SAME batch as the change, so the last run can be undone exactly. Only `hosteller`
// is ever written.

export const HOSTELLER_LIST_VIA = "Hosteller List";
const BATCH_STUDENTS = 200; // two writes each

export class HostellerListError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const college = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId);

export async function loadListStudents(db: Firestore, collegeId: string): Promise<ListStudent[]> {
  const snap = await college(db, collegeId)
    .collection("students")
    .select("rollNumber", "name", "course", "year", "department", "section", "status", "hosteller")
    .get();
  return snap.docs.map((d) => {
    const x = d.data() as Record<string, unknown>;
    return {
      id: d.id,
      roll: String(x.rollNumber ?? ""),
      name: String(x.name ?? ""),
      course: String(x.course ?? ""),
      year: Number(x.year) || 0,
      classLabel: [x.department, x.year ? `Year ${x.year}` : "", x.section].filter(Boolean).join(" · "),
      status: String(x.status ?? ""),
      hosteller: x.hosteller,
    };
  });
}

/** What the page shows before any file: each course + year (II - IV) with its present answers. */
export function summarise(students: ListStudent[]) {
  const groups = new Map<string, { course: string; year: number; students: number; hostellers: number; dayScholars: number; notSet: number }>();
  for (const s of students) {
    if (!HOSTELLER_LIST_YEARS.includes(s.year) || s.status === "DISCONTINUED" || s.status === "GRADUATED") continue;
    const course = courseOf(s);
    const id = `${course}|${s.year}`;
    const g = groups.get(id) ?? { course, year: s.year, students: 0, hostellers: 0, dayScholars: 0, notSet: 0 };
    groups.set(id, g);
    g.students++;
    const v = storedHosteller(s.hosteller);
    if (v === null) g.notSet++;
    else if (v) g.hostellers++;
    else g.dayScholars++;
  }
  return [...groups.values()].sort((a, b) => a.course.localeCompare(b.course) || a.year - b.year);
}

export interface HostellerRun {
  id: string;
  fileName: string;
  performedByName: string;
  appliedAt: number;
  toYes: number;
  toNo: number;
  undone: boolean;
}

export async function listRuns(db: Firestore, collegeId: string): Promise<HostellerRun[]> {
  const snap = await college(db, collegeId).collection("studentBulkUpdates").where("via", "==", HOSTELLER_LIST_VIA).get();
  return snap.docs
    .map((d) => {
      const x = d.data();
      return {
        id: d.id,
        fileName: String(x.fileName ?? ""),
        performedByName: String(x.performedByName ?? ""),
        appliedAt: Number(x.appliedAtMs) || 0,
        toYes: Number(x.toYes) || 0,
        toNo: Number(x.toNo) || 0,
        undone: !!x.undone,
      };
    })
    .sort((a, b) => b.appliedAt - a.appliedAt)
    .slice(0, 5);
}

export async function applyHostellerList(
  db: Firestore,
  collegeId: string,
  input: {
    rolls: string[];
    scope: HostellerScope;
    /** What the person confirmed. A different figure now means the records changed since the preview. */
    expected: { toYes: number; toNo: number };
    fileName: string;
    actor: { uid: string; name: string };
  }
): Promise<{ runId: string; plan: HostellerPlan }> {
  const plan = planHostellerList(await loadListStudents(db, collegeId), input.rolls, input.scope);
  if (plan.blocked.length > 0) {
    throw new HostellerListError("Unable to apply: a ticked course and year has no student from the list. Untick it or add its students to the file.", 409);
  }
  const changes = changesOf(plan);
  const toYes = changes.filter((c) => c.to).length;
  const toNo = changes.length - toYes;
  if (toYes !== input.expected.toYes || toNo !== input.expected.toNo) {
    throw new HostellerListError("Student records changed since the preview. Check the preview again.", 409);
  }
  if (changes.length === 0) throw new HostellerListError("Nothing to update. Every record already matches the list.", 400);

  const students = college(db, collegeId).collection("students");
  const runRef = college(db, collegeId).collection("studentBulkUpdates").doc();
  // Written first, so a run that stops half way is still listed and can be undone.
  await runRef.set({
    collegeId, via: HOSTELLER_LIST_VIA, fields: ["hosteller"], fileName: input.fileName, scope: input.scope,
    performedBy: input.actor.uid, performedByName: input.actor.name, appliedAtMs: Date.now(), toYes, toNo, undone: false,
  });
  for (let i = 0; i < changes.length; i += BATCH_STUDENTS) {
    const slice = changes.slice(i, i + BATCH_STUDENTS);
    const snaps = await db.getAll(...slice.map((c) => students.doc(c.studentId)));
    const batch = db.batch();
    slice.forEach((c, n) => {
      const snap = snaps[n];
      if (!snap.exists) return;
      const before = snap.data()?.hosteller;
      batch.update(snap.ref, { hosteller: c.to, updatedAt: new Date() });
      batch.set(runRef.collection("rows").doc(c.studentId), {
        studentId: c.studentId, rollNumber: c.roll, studentName: c.name,
        hadValue: before !== undefined, before: { hosteller: before ?? null }, after: { hosteller: c.to }, appliedAt: new Date(),
      });
    });
    await batch.commit();
  }
  return { runId: runRef.id, plan };
}

/** Puts back what the LAST run changed. A record edited since (no longer what the run wrote) is left alone. */
export async function undoHostellerRun(db: Firestore, collegeId: string, runId: string): Promise<{ restored: number; skipped: number }> {
  const latest = (await listRuns(db, collegeId)).find((r) => !r.undone);
  if (!latest || latest.id !== runId) throw new HostellerListError("Only the most recent run can be undone. Reload the page.", 409);
  const students = college(db, collegeId).collection("students");
  const runRef = college(db, collegeId).collection("studentBulkUpdates").doc(runId);
  const rows = (await runRef.collection("rows").get()).docs.map((d) => d.data());
  let restored = 0;
  let skipped = 0;
  for (let i = 0; i < rows.length; i += BATCH_STUDENTS) {
    const slice = rows.slice(i, i + BATCH_STUDENTS);
    const snaps = await db.getAll(...slice.map((r) => students.doc(String(r.studentId))));
    const batch = db.batch();
    slice.forEach((r, n) => {
      const snap = snaps[n];
      if (!snap.exists || storedHosteller(snap.data()?.hosteller) !== r.after.hosteller) { skipped++; return; }
      batch.update(snap.ref, { hosteller: r.hadValue ? r.before.hosteller : FieldValue.delete(), updatedAt: new Date() });
      restored++;
    });
    await batch.commit();
  }
  await runRef.set({ undone: true, undoneAtMs: Date.now() }, { merge: true });
  return { restored, skipped };
}
