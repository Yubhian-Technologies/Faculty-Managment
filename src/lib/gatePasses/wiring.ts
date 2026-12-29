import type { Firestore } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { createAttendanceLockWriter } from "@/lib/gatePassAttendance/lockWriter";
import { createPermissionLookup } from "@/lib/gatePassAttendance/permissionCover";
import { createDirectory } from "./directory";
import { createFirestoreStore } from "./firestoreStore";
import { createNotifier } from "./notifications";
import type { GatePassDeps } from "./ports";

/** The only place that builds the real dependencies (and the only file that may reach the attendance bridge); the use-cases never see Firestore. */
export function depsOf(db: Firestore): GatePassDeps {
  return {
    store: createFirestoreStore(db, createAttendanceLockWriter(db)),
    directory: { ...createDirectory(db), permittedPeriods: createPermissionLookup(db) },
    notifier: createNotifier(db),
    audit: { record: async (collegeId, entry) => { await writeAuditLogSafe(db, collegeId, entry); } },
    clock: { now: () => new Date() },
  };
}
