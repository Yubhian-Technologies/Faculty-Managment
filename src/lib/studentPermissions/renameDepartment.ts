// A department rename and the student-permission data.
//
// A permission request stores the department NAME (free text) in four places the generic rename cascade
// (`lib/departments/refFields.ts`) cannot reach, because they are not plain top-level fields:
//   - `scope`                       the section's department; the HOD inbox is queried by it
//   - `pendingKey`                  "<STAGE>|<scope>" (HOD|CSE); the inbox query key (`altPendingKeys`: an either / or step's others)
//   - `payload.ownerDepartment`     whose HOD owns the year (can differ from `scope` in a shared first year)
//   - `payload.students[].department`
// and the college's routing settings keep one row per department NAME (`departments` map of the config doc).
// Left alone, a renamed department's HOD would see an empty inbox and its settings would silently stop applying.
//
// Every rewrite is exact-match on the OLD name only (another department's name is never touched) and
// idempotent: a second run finds nothing and writes nothing.

import { FieldPath, FieldValue, type Firestore } from "firebase-admin/firestore";
import { PERMISSION_KIND } from "./types";

interface RequestLike {
  scope?: string | null;
  pendingKey?: string | null;
  altPendingKeys?: string[];
  payload?: { ownerDepartment?: string | null; students?: { department?: string | null }[] } | null;
}

/** What a rename changes in one request, or null when nothing carries the old name. Dotted keys are Firestore field paths. */
export function renamedRequestPatch(req: RequestLike, oldName: string, newName: string): Record<string, unknown> | null {
  const patch: Record<string, unknown> = {};
  if (req.scope === oldName) patch.scope = newName;
  const renamedKey = (key: string) => {
    const bar = key.indexOf("|");
    return bar > 0 && key.slice(bar + 1) === oldName ? `${key.slice(0, bar)}|${newName}` : key;
  };
  const key = req.pendingKey;
  if (typeof key === "string" && renamedKey(key) !== key) patch.pendingKey = renamedKey(key);
  const others = req.altPendingKeys;
  if (others?.some((k) => renamedKey(k) !== k)) patch.altPendingKeys = others.map(renamedKey);
  const payload = req.payload;
  if (payload?.ownerDepartment === oldName) patch["payload.ownerDepartment"] = newName;
  const students = payload?.students;
  if (Array.isArray(students) && students.some((s) => s?.department === oldName)) {
    patch["payload.students"] = students.map((s) => (s?.department === oldName ? { ...s, department: newName } : s));
  }
  return Object.keys(patch).length > 0 ? patch : null;
}

export interface PermissionRenameResult {
  requests: number;
  /** none: nothing to move; moved; conflict: the new name already has its own row, both kept as they are. */
  config: "none" | "moved" | "conflict";
}

const CHUNK = 100;

export async function renameDepartmentInPermissions(
  db: Firestore,
  collegeId: string,
  oldName: string,
  newName: string
): Promise<PermissionRenameResult> {
  const coll = db.collection("colleges").doc(collegeId).collection("approvalRequests");
  const [byScope, byOwner] = await Promise.all([
    coll.where("kind", "==", PERMISSION_KIND).where("scope", "==", oldName).get(),
    coll.where("kind", "==", PERMISSION_KIND).where("payload.ownerDepartment", "==", oldName).get(),
  ]);
  const ids = new Map<string, FirebaseFirestore.DocumentReference>();
  for (const d of [...byScope.docs, ...byOwner.docs]) ids.set(d.id, d.ref);
  const refs = [...ids.values()];

  let requests = 0;
  for (let i = 0; i < refs.length; i += CHUNK) {
    const slice = refs.slice(i, i + CHUNK);
    requests += await db.runTransaction(async (tx) => {
      const snaps = await tx.getAll(...slice);
      let changed = 0;
      for (const s of snaps) {
        if (!s.exists) continue;
        const data = s.data() as RequestLike & { version?: number };
        const patch = renamedRequestPatch(data, oldName, newName);
        if (!patch) continue;
        tx.update(s.ref, { ...patch, version: (data.version ?? 0) + 1, updatedAt: new Date().toISOString() });
        changed++;
      }
      return changed;
    });
  }

  const cfgRef = db.collection("colleges").doc(collegeId).collection("settings").doc("studentPermissionConfig");
  const config = await db.runTransaction(async (tx): Promise<PermissionRenameResult["config"]> => {
    const snap = await tx.get(cfgRef);
    const departments = (snap.data() as { departments?: Record<string, unknown> } | undefined)?.departments;
    if (!departments || !(oldName in departments)) return "none";
    if (newName in departments) return "conflict";
    tx.update(cfgRef, new FieldPath("departments", newName), departments[oldName], new FieldPath("departments", oldName), FieldValue.delete());
    return "moved";
  });

  return { requests, config };
}
