import type { CollectionReference, Firestore } from "firebase-admin/firestore";
import { getInChunks } from "@/lib/firestore/inQuery";
import { resolveRoleDefinitions } from "@/lib/labs/roles";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import type { Lab, LabPersonType, LabRoleDefinition, LabRoleSettings } from "@/types";

// Every Firestore read/write for labs lives here, so routes stay thin and the rest of lib/labs stays pure. Reads
// are shaped for cost: ONE `array-contains-any` query answers "labs this department may use" (owner or shared), and
// the people picker reads only the three fields it shows.

const college = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId);

export const labsCollection = (db: Firestore, collegeId: string): CollectionReference => college(db, collegeId).collection("labs");
export const labRoleSettingsCollection = (db: Firestore, collegeId: string): CollectionReference => college(db, collegeId).collection("labRoleSettings");
const slotsCollection = (db: Firestore, collegeId: string): CollectionReference => college(db, collegeId).collection("timetableSlots");

const asLab = (id: string, data: object): Lab => ({ id, sharedWith: [], visibleTo: [], staff: [], isActive: true, ...(data as Partial<Lab>) }) as Lab;
const byName = (a: Lab, b: Lab) => a.name.localeCompare(b.name);

export interface ListLabsOptions {
  /** Only labs these departments may use (owner or shared). Omit for every lab in the college. */
  departments?: readonly string[];
  includeInactive?: boolean;
}

export async function listLabs(db: Firestore, collegeId: string, opts: ListLabsOptions = {}): Promise<Lab[]> {
  const col = labsCollection(db, collegeId);
  const docs = opts.departments
    ? await getInChunks([...opts.departments], (chunk) => col.where("visibleTo", "array-contains-any", chunk))
    : (await col.get()).docs;
  // Filtering inactive here, not in the query, keeps every read on the single-field index (no composite to deploy).
  return docs.map((d) => asLab(d.id, d.data())).filter((l) => opts.includeInactive || l.isActive).sort(byName);
}

export async function getLab(db: Firestore, collegeId: string, labId: string): Promise<Lab | null> {
  const snap = await labsCollection(db, collegeId).doc(labId).get();
  return snap.exists ? asLab(snap.id, snap.data() as object) : null;
}

/** The labs with these ids (chunked). Ids that no longer exist are simply absent from the result. */
export async function getLabsByIds(db: Firestore, collegeId: string, ids: readonly string[]): Promise<Lab[]> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return [];
  const col = labsCollection(db, collegeId);
  const snaps = await db.getAll(...unique.map((id) => col.doc(id)));
  return snaps.filter((s) => s.exists).map((s) => asLab(s.id, s.data() as object));
}

/** The role list a department uses: saved, or the defaults. `isDefault` tells the screen it was never customised. */
export async function loadRoles(db: Firestore, collegeId: string, departmentId: string | null): Promise<{ roles: LabRoleDefinition[]; isDefault: boolean }> {
  if (!departmentId) return { roles: resolveRoleDefinitions(null), isDefault: true };
  const snap = await labRoleSettingsCollection(db, collegeId).doc(departmentId).get();
  const stored = snap.exists ? (snap.data() as Partial<LabRoleSettings>).roles : undefined;
  const usable = Array.isArray(stored) && stored.some((r) => r?.key && r?.label);
  return { roles: resolveRoleDefinitions(stored), isDefault: !usable };
}

/** Slots that point at a lab. `limit` keeps an "is it used at all" probe to a single document read. */
export async function slotsUsingLab(db: Firestore, collegeId: string, labId: string, limit?: number) {
  let q = slotsCollection(db, collegeId).where("labId", "==", labId);
  if (limit) q = q.limit(limit);
  return (await q.get()).docs;
}

export interface PersonOption {
  id: string;
  type: LabPersonType;
  name: string;
  department: string;
  employeeId: string;
}

const EXITED = new Set(["RESIGNED", "RETIRED"]);

/**
 * The real display name of each (type, id) pair, read in ONE batched fetch. A pair that does not exist (or whose
 * person has left) is absent from the result, so a forged or stale id can never be saved as a lab's staff.
 */
export async function resolvePeopleNames(db: Firestore, collegeId: string, refs: readonly { type: LabPersonType; id: string }[]): Promise<Map<string, string>> {
  const unique = Array.from(new Map(refs.map((r) => [`${r.type}|${r.id}`, r])).values());
  const out = new Map<string, string>();
  if (unique.length === 0) return out;
  const c = college(db, collegeId);
  const snaps = await db.getAll(
    ...unique.map((r) => c.collection(r.type === "FACULTY" ? "facultyMembers" : "supportingStaff").doc(r.id)),
    { fieldMask: ["legalName", "honorific", "status"] }
  );
  snaps.forEach((s, i) => {
    if (!s.exists) return;
    const f = s.data() as { legalName?: string; honorific?: string; status?: string };
    if (f.status && EXITED.has(f.status)) return;
    const name = unique[i].type === "FACULTY" ? facultyDisplayName(f) : (f.legalName ?? "").trim();
    if (name) out.set(`${unique[i].type}|${unique[i].id}`, name);
  });
  return out;
}

/**
 * Faculty and supporting staff of the given departments, as picker options. Reads only the fields it shows, skips
 * people who have left, and runs the two collections in parallel.
 */
export async function listPeople(db: Firestore, collegeId: string, departments: readonly string[]): Promise<PersonOption[]> {
  if (departments.length === 0) return [];
  const c = college(db, collegeId);
  const fields = ["legalName", "honorific", "department", "employeeId", "status"] as const;
  const [faculty, staff] = await Promise.all([
    getInChunks([...departments], (chunk) => c.collection("facultyMembers").where("department", "in", chunk).select(...fields)),
    getInChunks([...departments], (chunk) => c.collection("supportingStaff").where("department", "in", chunk).select(...fields)),
  ]);
  const toOption = (type: LabPersonType) => (d: { id: string; data(): object }): PersonOption | null => {
    const f = d.data() as { legalName?: string; honorific?: string; department?: string; employeeId?: string; status?: string };
    if (f.status && EXITED.has(f.status)) return null;
    const name = type === "FACULTY" ? facultyDisplayName(f) : (f.legalName ?? "").trim();
    return name ? { id: d.id, type, name, department: f.department ?? "", employeeId: f.employeeId ?? "" } : null;
  };
  return [...faculty.map(toOption("FACULTY")), ...staff.map(toOption("SUPPORTING_STAFF"))]
    .filter((p): p is PersonOption => p !== null)
    .sort((a, b) => a.name.localeCompare(b.name));
}
