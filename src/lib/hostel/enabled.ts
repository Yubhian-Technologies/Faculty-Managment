import type { Firestore } from "firebase-admin/firestore";

// Hostel (campus life management) is ON for every college by default.
// To restrict it, set HOSTEL_COLLEGES=<collegeId>[,<collegeId>...] (only those colleges), or
// HOSTEL_COLLEGES=NONE to switch it off everywhere (a one-minute kill switch). Unset, empty or ALL = every college.

export function hostelCollegeAllowed(collegeId: string, _name?: string, raw: string | undefined = process.env.HOSTEL_COLLEGES): boolean {
  const ids = (raw ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (ids.length === 0 || ids.includes("ALL")) return true;
  if (ids.includes("NONE")) return false;
  return ids.includes(collegeId);
}

const cache = new Map<string, { at: number; value: boolean }>();
async function cached(key: string, load: () => Promise<boolean>): Promise<boolean> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.value;
  const value = await load();
  cache.set(key, { at: Date.now(), value });
  return value;
}

export function hostelEnabledForCollege(db: Firestore, collegeId: string): Promise<boolean> {
  if (!collegeId) return Promise.resolve(false);
  return cached(`c:${collegeId}`, async () => {
    const snap = await db.collection("colleges").doc(collegeId).get();
    return snap.exists && hostelCollegeAllowed(collegeId, (snap.data() as { name?: string }).name);
  });
}

/** The colleges of a location that have hostel switched on. */
export async function hostelCollegesOfLocation(db: Firestore, locationId: string): Promise<{ id: string; name: string }[]> {
  const snap = await db.collection("colleges").where("locationId", "==", locationId).get();
  return snap.docs
    .map((d) => ({ id: d.id, name: (d.data() as { name?: string }).name ?? d.id }))
    .filter((c) => hostelCollegeAllowed(c.id, c.name));
}

export function hostelEnabledForLocation(db: Firestore, locationId: string): Promise<boolean> {
  if (!locationId) return Promise.resolve(false);
  return cached(`l:${locationId}`, async () => (await hostelCollegesOfLocation(db, locationId)).length > 0);
}

/** Menu items that belong to hostel; hidden wherever hostel is off. */
export function isHostelNavHref(href: string): boolean {
  return (
    href.startsWith("/administration/hostel") ||
    href.startsWith("/deputy-chief-warden") ||
    href.startsWith("/warden") ||
    href === "/hostel/students" ||
    href === "/hostel/incidents" ||
    href === "/hostel/budget" ||
    href === "/principal/hostel-students" ||
    href === "/student/hostel" ||
    href.startsWith("/student/hostel-")
  );
}

const startsAt = (path: string, root: string) => path === root || path.startsWith(`${root}/`);

/** Hostel PAGES (as opposed to menu items): a direct visit to one of these is sent away where hostel is off. The staff profile pages are not hostel. */
export function isHostelPagePath(path: string): boolean {
  if (startsAt(path, "/administration/hostel") || startsAt(path, "/principal/hostel-students")) return true;
  if (startsAt(path, "/student/hostel") || path.startsWith("/student/hostel-")) return true;
  if (startsAt(path, "/hostel/students") || startsAt(path, "/hostel/incidents")) return true;
  for (const root of ["/deputy-chief-warden", "/warden"]) {
    if (startsAt(path, root) && !startsAt(path, `${root}/profile`)) return true;
  }
  return false;
}
