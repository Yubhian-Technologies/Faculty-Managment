import { sharedCached, expireSharedTags } from "@/lib/cache/sharedCache";
import { formatDisplayName, effectiveDisplayNameSettings } from "@/lib/faculty/displayNameSettings";

// GET /api/college/faculty-display-names answered every call by reading the college's Display Name setting and EVERY faculty
// record that has a display surname (hundreds of documents), although the answer changes only when someone edits a display name
// or ticks a place in Settings > Website Display Name. The part that is the same for every caller - who has which display name -
// is kept here (shared by every server instance); the part that belongs to the caller (their own login's name, matched by their
// college email) is still worked out per request from it, so the response is unchanged.
//
// Server-side only: the directory holds each person's college email for that matching and is never sent to a browser as it is.
// Freshness: 10 minutes at most; the places that edit a display name, the setting, or create / link a login expire it at once
// (`expireDisplayNames`). Display names are display-only: a stored name is never changed by this.

export const DISPLAY_NAMES_TTL_MS = 10 * 60_000;
export const displayNamesTag = (collegeId: string): string => `facultyNames:${collegeId}`;

export interface DisplayNameEntry {
  /** The faculty record id. */
  id: string;
  /** The login it is linked to, when it is. */
  uid?: string;
  /** Lower-cased college email, for a login not linked by uid. */
  email?: string;
  shown: string;
}
/** `on` = the college ticked at least one place; otherwise nothing is read or listed. Entries keep the query's order. */
export interface DisplayNameDirectory { on: boolean; entries: DisplayNameEntry[] }

type Db = FirebaseFirestore.Firestore;

async function loadDirectory(db: Db, collegeId: string): Promise<DisplayNameDirectory> {
  const collegeRef = db.collection("colleges").doc(collegeId);
  const settings = effectiveDisplayNameSettings((await collegeRef.collection("settings").doc("displayName").get()).data());
  if (!Object.values(settings).some(Boolean)) return { on: false, entries: [] };
  const snap = await collegeRef.collection("facultyMembers").where("displaySurname", ">", "").get();
  const entries: DisplayNameEntry[] = [];
  for (const d of snap.docs) {
    const f = d.data() as { displaySurname?: string; displayName?: string; honorific?: string; userUid?: string; collegeEmail?: string };
    const surname = f.displaySurname?.trim();
    const name = f.displayName?.trim();
    if (!surname || !name) continue;
    const email = f.collegeEmail?.trim().toLowerCase();
    entries.push({ id: d.id, ...(f.userUid ? { uid: f.userUid } : {}), ...(email ? { email } : {}), shown: formatDisplayName(surname, name, f.honorific) });
  }
  return { on: true, entries };
}

/** The directory, shared by every server instance for 10 minutes (read once, not once per request). */
export function loadDisplayNameDirectory(db: Db, collegeId: string): Promise<DisplayNameDirectory> {
  return sharedCached(`displayNames|${collegeId}`, DISPLAY_NAMES_TTL_MS, () => loadDirectory(db, collegeId), [displayNamesTag(collegeId)], { localMs: 0 });
}

/**
 * { facultyId | loginUid: display name } for one caller - exactly what the route always returned. A login whose faculty record is
 * not linked by userUid (older HOD / Principal setups) is still matched by its college email, so the caller finds their own name
 * under their login uid.
 */
export function namesForCaller(dir: DisplayNameDirectory, caller: { uid: string; email?: string | null }): Record<string, string> {
  const names: Record<string, string> = {};
  if (!dir.on) return names;
  const ownEmail = caller.email?.trim().toLowerCase();
  for (const e of dir.entries) {
    names[e.id] = e.shown;
    if (e.uid) names[e.uid] = e.shown;
    if (ownEmail && e.email === ownEmail && !names[caller.uid]) names[caller.uid] = e.shown;
  }
  return names;
}

/** Call after a display name, the Display Name setting, or a faculty login link changed (after the write has committed). */
export function expireDisplayNames(collegeId: string): void {
  if (collegeId) expireSharedTags([displayNamesTag(collegeId)]);
}
