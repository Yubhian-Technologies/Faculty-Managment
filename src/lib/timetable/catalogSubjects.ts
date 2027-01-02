import { createHash } from "node:crypto";
import { sharedCached, expireSharedTags } from "@/lib/cache/sharedCache";
import { getInChunks, whereIn } from "@/lib/firestore/inQuery";
import { curriculumSerials } from "@/lib/subjects/curriculumOrder";

// GET /api/college/timetable-slots hands every timetable page the subjects of the section's Course Catalog entry (so a slot's
// short code and Theory / Practical type resolve) and each subject's curriculum position. For one section that is every subject of
// all sibling departments' courses (about 530 documents) and every curriculum row of those subjects (about 1,200 documents) -
// read on EVERY call, although the section's own slots are about 100 documents and nothing about the catalog changed.
//
// The catalog part is the same for every user of the college and changes rarely (a subject edit or a curriculum assignment), so
// it is kept here, shared by every server instance. What belongs to the request - the section's slots, assignments, the week's
// substitutions, the subjects a slot names that are filed under another course - is still read per request.
//
// Key: college + the exact set of the catalog's course ids (a course joining or leaving the catalog is a different key, so
// membership needs no invalidation). Freshness: 5 minutes at most; the subject and curriculum writers expire it at once
// (`expireCatalogSubjects`, tag `subjects:{college}`). Display data only: no stored value is derived from it.

export const CATALOG_SUBJECTS_TTL_MS = 5 * 60_000;
export const catalogSubjectsTag = (collegeId: string): string => `subjects:${collegeId}`;

type Db = FirebaseFirestore.Firestore;
export type SubjectDoc = { id: string } & Record<string, unknown>;
/** subjectId -> the smallest curriculum position over every department (`all`) and per department. */
export type CatalogSerials = Record<string, { all: number; byDepartment: Record<string, number> }>;
export interface CatalogSubjects { subjects: SubjectDoc[]; serials: CatalogSerials }

/** Thrown inside the cached load when the curriculum positions could not be read: the subjects are still good, but the result must not be kept. */
class SerialsUnavailable extends Error {
  constructor(readonly partial: CatalogSubjects) { super("curriculum positions unavailable"); }
}

export const catalogKey = (collegeId: string, courseIds: readonly string[]): string =>
  `catalogSubjects|${collegeId}|${createHash("sha1").update([...courseIds].sort().join(",")).digest("hex")}`;

/** The same reads the route used to do on every call: the catalog's subjects, then the curriculum rows of those subjects. */
async function readLive(db: Db, collegeId: string, courseIds: readonly string[]): Promise<CatalogSubjects> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const docs = await getInChunks([...courseIds], (chunk) => collegeRef.collection("subjects").where("courseId", "in", chunk));
  const subjects: SubjectDoc[] = docs.map((d) => ({ id: d.id, ...(d.data() as object) }));
  const ids = [...new Set(subjects.map((s) => s.id).filter(Boolean))];
  const serials: CatalogSerials = {};
  try {
    if (ids.length) {
      const snap = await whereIn(collegeRef.collection("subjectSemesterAssignments"), "subjectId", ids).get();
      for (const d of snap.docs) {
        const a = d.data() as { subjectId?: string; serialNumber?: number; department?: string; isActive?: boolean };
        if (!a.subjectId || typeof a.serialNumber !== "number" || a.isActive === false) continue;
        const e = (serials[a.subjectId] ??= { all: Infinity, byDepartment: {} });
        e.all = Math.min(e.all, a.serialNumber);
        if (a.department) e.byDepartment[a.department] = Math.min(e.byDepartment[a.department] ?? Infinity, a.serialNumber);
      }
    }
  } catch {
    // The positions only order a list on screen: a failed read must not fail the page (it never did), and must not be kept.
    throw new SerialsUnavailable({ subjects, serials: {} });
  }
  return { subjects, serials };
}

/** The catalog's subjects and curriculum positions, read once per 5 minutes for the whole fleet. A failing cache falls back to reading. */
export async function loadCatalogSubjects(db: Db, collegeId: string, courseIds: readonly string[]): Promise<CatalogSubjects> {
  try {
    return await sharedCached(catalogKey(collegeId, courseIds), CATALOG_SUBJECTS_TTL_MS, () => readLive(db, collegeId, courseIds), [catalogSubjectsTag(collegeId)]);
  } catch (err) {
    if (err instanceof SerialsUnavailable) return err.partial;
    throw err;
  }
}

export const courseSubjectsKey = (collegeId: string, courseId: string): string => `courseSubjects|${collegeId}|${courseId}`;

/**
 * The subjects filed under ONE course (what the timetable editor's draft checks read on every drag / add / remove), kept for 5
 * minutes and expired by the same writers as the catalog copy (same tag). No curriculum positions. Plain data: a stored
 * date comes back as text, which nothing in the editor reads.
 */
export async function loadCourseSubjects(db: Db, collegeId: string, courseId: string): Promise<SubjectDoc[]> {
  const rows = await sharedCached(
    courseSubjectsKey(collegeId, courseId), CATALOG_SUBJECTS_TTL_MS,
    async () => (await db.collection("colleges").doc(collegeId).collection("subjects").where("courseId", "==", courseId).get())
      .docs.map((d) => ({ id: d.id, ...(d.data() as object) }) as SubjectDoc),
    [catalogSubjectsTag(collegeId)],
  );
  return rows.map((r) => ({ ...r }));
}

/** subjectId -> curriculum position for the department's view: its own assignment wins, else the smallest anywhere. */
function serialOf(entry: CatalogSerials[string] | undefined, department?: string): number | undefined {
  if (!entry || !Number.isFinite(entry.all)) return undefined;
  const own = department ? entry.byDepartment[department] : undefined;
  return own !== undefined ? own : entry.all;
}

/**
 * The `subjects` of the timetable response: the catalog's subjects, then the extra ones a slot names that are filed under
 * another course (read by id, per request), each with its `curriculumSerial` when it has one - exactly what
 * `withCurriculumSerial` produced over the whole list. The extras' positions are read live (a handful of subjects).
 */
export async function subjectsWithSerials(
  db: Db, collegeId: string, catalog: CatalogSubjects, extras: readonly SubjectDoc[], department?: string,
): Promise<(SubjectDoc & { curriculumSerial?: number })[]> {
  const extraSerials = extras.length
    ? await curriculumSerials(db.collection("colleges").doc(collegeId), extras.map((s) => s.id), department).catch(() => new Map<string, number>())
    : new Map<string, number>();
  return [...catalog.subjects, ...extras].map((s) => {
    const serial = extraSerials.has(s.id) ? extraSerials.get(s.id) : serialOf(catalog.serials[s.id], department);
    return serial !== undefined ? { ...s, curriculumSerial: serial } : s;
  });
}

/** Call after a subject or a curriculum row changed (after the write committed). Safe without awaiting. */
export function expireCatalogSubjects(collegeId: string): void {
  if (collegeId) expireSharedTags([catalogSubjectsTag(collegeId)]);
}
