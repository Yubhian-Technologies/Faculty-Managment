import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError, emptyConfig } from "@/lib/approvals";
import type { PermissionConfig } from "./types";

// The permission configuration: one small document per college.
//   colleges/{collegeId}/settings/studentPermissionConfig
// (the `settings` collection already exists for per-college singletons such as
// nav visibility). Reads are one document; the whole config is loaded per
// request and resolved in memory by the pure resolvers in lib/approvals/config.

const ref = (db: Firestore, collegeId: string) =>
  db.collection("colleges").doc(collegeId).collection("settings").doc("studentPermissionConfig");

export async function loadPermissionConfig(db: Firestore, collegeId: string): Promise<PermissionConfig> {
  const snap = await ref(db, collegeId).get();
  if (!snap.exists) return emptyConfig();
  const d = snap.data() as Partial<PermissionConfig>;
  return {
    enabled: d.enabled !== false,
    college: d.college ?? {},
    departments: d.departments ?? {},
    updatedAt: d.updatedAt,
    updatedByName: d.updatedByName,
  };
}

export const staleConfig = () => new ApprovalError("CONFLICT", "These rules were changed by someone else. Reload the page and make your change again.", 409);

/** With `from`, saves only if the stored configuration is still the one the change was made from (its updatedAt). */
export async function savePermissionConfig(db: Firestore, collegeId: string, config: PermissionConfig, updatedByName: string, from?: { updatedAt: string | undefined }): Promise<PermissionConfig> {
  const next: PermissionConfig = { ...config, updatedAt: new Date().toISOString(), updatedByName };
  // JSON round-trip drops undefined (Firestore rejects it) and detaches from caller objects.
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref(db, collegeId));
    if (from && (snap.data()?.updatedAt as string | undefined) !== from.updatedAt) throw staleConfig();
    tx.set(ref(db, collegeId), JSON.parse(JSON.stringify(next)));
  });
  return next;
}
