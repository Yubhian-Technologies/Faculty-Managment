import { cachedValue } from "@/lib/firestore/sharedReads";
import { cleanOfficeUnits, isOfficeUnitName } from "./officeUnits";

type Db = FirebaseFirestore.Firestore;

export const officeUnitsRef = (db: Db, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("officeUnits");

/** The college's own office units (IQAC, Accounts ...), read fresh - the settings page and every save. */
export async function loadOfficeUnits(db: Db, collegeId: string): Promise<string[]> {
  const snap = await officeUnitsRef(db, collegeId).get();
  const stored = snap.exists ? (snap.data() as { units?: unknown }).units : [];
  const cleaned = cleanOfficeUnits(Array.isArray(stored) ? stored : [], []);
  return cleaned.ok ? cleaned.units : [];
}

/** The same list kept 60 s per server instance, for the places that read it on every request (attendance marking). */
export function collegeOfficeUnits(db: Db, collegeId: string): Promise<string[]> {
  return cachedValue(`officeUnits/${collegeId}`, 60_000, () => loadOfficeUnits(db, collegeId));
}

/**
 * Does this department name have an HOD above it? An office unit (Exam Cell, IQAC ...) does not: its staff's leave and
 * permission requests skip the HOD step and go to the Principal, exactly like a centrally managed person's. An empty name
 * has none either; an academic department does.
 */
export async function departmentHasHod(db: Db, collegeId: string, department: string | null | undefined): Promise<boolean> {
  if (!department?.trim()) return false;
  return !isOfficeUnitName(department, await collegeOfficeUnits(db, collegeId));
}
