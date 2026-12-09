import type { Firestore } from "firebase-admin/firestore";
import { classifyBulkUpdate, rollProblem, type BulkStudent, type BulkUpdateResult, type BulkUpdateRow } from "./bulkUpdate";
import { rollKey } from "./rollNumberUniqueness";
import { REGISTRY_COLLECTION } from "./rollIdentity";
import { studentRollDocId } from "./loginDefaults";

const IN_LIMIT = 30; // Firestore "in" takes at most 30 values

/**
 * Finds the students the file's Regd. Nos belong to and runs the classifier. Used by BOTH the preview and the apply
 * endpoint - apply calls it again on fresh data rather than trusting what the preview showed.
 *
 * Reads are targeted: `rollNumberUpper in [...]` (the upper-cased roll every newer record carries), then `rollNumber in
 * [...]` for records saved before that field existed. A Regd. No those queries do not find is then searched for in the
 * whole roster by its comparison key (letters and digits, any case), so a record stored as "24-PA1A0501" is still found
 * for "24PA1A0501" and is never mistaken for "no such student". Only that fallback scans the college, and only when
 * something was not found.
 */
export async function resolveBulkUpdate(
  db: Firestore,
  collegeId: string,
  rows: BulkUpdateRow[],
  fields: string[],
  fillOnly: boolean
): Promise<BulkUpdateResult[]> {
  const students = db.collection("colleges").doc(collegeId).collection("students");
  const usable = rows.filter((r) => !rollProblem(r.roll));
  const wanted = Array.from(new Set(usable.map((r) => rollKey(r.roll))));
  const byRoll = new Map<string, BulkStudent[]>();

  const add = (id: string, data: Record<string, unknown>) => {
    const k = rollKey(data.rollNumber);
    if (!k) return;
    const list = byRoll.get(k) ?? [];
    if (!list.some((s) => s.id === id)) list.push({ id, data });
    byRoll.set(k, list);
  };

  // The values to ask the index for: each typed roll, trimmed, as typed and upper-cased.
  const typed = Array.from(new Set(usable.flatMap((r) => { const t = r.roll.trim(); return [t, t.toUpperCase()]; })));
  for (let i = 0; i < typed.length; i += IN_LIMIT) {
    const part = typed.slice(i, i + IN_LIMIT);
    const [upper, exact] = await Promise.all([
      students.where("rollNumberUpper", "in", part).get(),
      students.where("rollNumber", "in", part).get(),
    ]);
    for (const d of [...upper.docs, ...exact.docs]) add(d.id, d.data() as Record<string, unknown>);
  }

  const missing = wanted.filter((k) => !byRoll.has(k));
  if (missing.length > 0) {
    const wantedSet = new Set(missing);
    const light = await students.select("rollNumber").get();
    const hits = light.docs.filter((d) => wantedSet.has(rollKey(d.get("rollNumber"))));
    for (let i = 0; i < hits.length; i += 100) {
      const full = await db.getAll(...hits.slice(i, i + 100).map((d) => d.ref));
      for (const d of full) if (d.exists) add(d.id, d.data() as Record<string, unknown>);
    }
  }

  // Regd. Nos still unknown here: is one held by a student of ANOTHER college? (Only to word the message - such a
  // student is never touched from this college.) Regd. Nos are unique across all colleges (studentUsernames registry).
  const otherCollegeRolls = new Set<string>();
  const unknown = wanted.filter((k) => !byRoll.has(k));
  if (unknown.length > 0) {
    const typedFor = new Map(usable.map((r) => [rollKey(r.roll), r.roll] as const));
    const claims = await db.getAll(...unknown.map((k) => db.collection(REGISTRY_COLLECTION).doc(studentRollDocId(typedFor.get(k) ?? k))));
    claims.forEach((c, i) => {
      const owner = c.exists && c.get("active") !== false ? (c.get("collegeId") as string | undefined) : undefined;
      if (owner && owner !== collegeId) otherCollegeRolls.add(unknown[i]);
    });
  }

  return classifyBulkUpdate({ rows, studentsByRoll: byRoll, otherCollegeRolls, fields, fillOnly });
}
