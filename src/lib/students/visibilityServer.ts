import type { Firestore } from "firebase-admin/firestore";
import { expireSharedTagsNow, sharedCached } from "@/lib/cache/sharedCache";
import { LIBRARY_LIST_FIELDS, projectStudentsForRole } from "@/lib/students/listProjection";
import { DATA_FIELDS, columnOf, hiddenKeysOf, redactStudent, storedHidden, type HiddenByColumn } from "@/lib/students/visibility";

// Server side of Student Data Visibility (rules in visibility.ts). The setting is one document per college, shared by
// every server instance for a minute and expired by the save. A read that fails throws: a restriction must never be
// skipped because the setting could not be read.

const TTL_MS = 60_000;
const tag = (collegeId: string) => `studentVisibility:${collegeId}`;

export const visibilityRef = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("studentDataVisibility");

export interface VisibilitySetting { hidden: HiddenByColumn; version?: number; updatedByName?: string; updatedAtMs?: number }

export async function loadVisibilitySetting(db: Firestore, collegeId: string): Promise<VisibilitySetting | null> {
  const stored = await sharedCached<{ setting: VisibilitySetting | null }>(
    `studentVisibility|${collegeId}`, TTL_MS,
    async () => ({ setting: ((await visibilityRef(db, collegeId).get()).data() as VisibilitySetting | undefined) ?? null }),
    [tag(collegeId)], { localMs: 0 },
  );
  return stored.setting?.hidden ? { ...stored.setting, hidden: storedHidden(stored.setting) } : null;
}

export async function expireVisibilitySetting(collegeId: string): Promise<void> {
  await expireSharedTagsNow([tag(collegeId)]);
}

/** The fields hidden from this role, or null when the setting does not apply (not saved, or a role that sees all). */
export async function hiddenKeysFor(db: Firestore, collegeId: string, role: string): Promise<Set<string> | null> {
  const column = columnOf(role);
  if (!column) return null;
  const setting = await loadVisibilitySetting(db, collegeId);
  return setting ? hiddenKeysOf(setting.hidden[column] ?? []) : null;
}

/** One record for this role, as a screen that showed the whole record until now. */
export async function visibleRecord<T extends object>(db: Firestore, collegeId: string, role: string, student: T): Promise<T> {
  const hidden = await hiddenKeysFor(db, collegeId, role);
  return hidden ? redactStudent(student, hidden) : student;
}

const CONFIGURABLE = DATA_FIELDS.flatMap((f) => f.keys);

/** The list rule of this role: the saved choice, or listProjection.ts while none is saved. */
export async function studentListProjector(db: Firestore, collegeId: string, role: string) {
  const hidden = await hiddenKeysFor(db, collegeId, role);
  return <T extends object>(students: T[]): Partial<T>[] => {
    if (!hidden) return projectStudentsForRole(role, students);
    if (role !== "LIBRARY") return students.map((s) => redactStudent(s, hidden) as Partial<T>);
    // Library keeps its identity-only row, plus whatever the Principal opened to it.
    const keep = [...LIBRARY_LIST_FIELDS, ...CONFIGURABLE.filter((k) => !hidden.has(k))];
    return students.map((s) => {
      const source = s as Record<string, unknown>;
      return Object.fromEntries(keep.filter((k) => k in source).map((k) => [k, source[k]])) as Partial<T>;
    });
  };
}
