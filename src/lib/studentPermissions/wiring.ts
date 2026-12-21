import type { Firestore } from "firebase-admin/firestore";
import { createApprovalEngine, createFirestoreStore } from "@/lib/approvals";
import { studentPermissionKind } from "./kind";
import { createPermissionEventSink } from "./notifications";
import type { ActingUser, PastAttendanceChoice, PermissionContext } from "./types";

// Where the approvals engine is assembled for this kind: the Firestore store, the
// kind, and the notification sink. The use-case files call these, never the
// concrete adapters.

export const ctxOf = (db: Firestore, user: ActingUser, proofLaterOverride?: boolean, revokePast?: PastAttendanceChoice): PermissionContext => ({
  db, collegeId: user.collegeId, actorRoles: user.roles, ...(typeof proofLaterOverride === "boolean" ? { proofLaterOverride } : {}),
  ...(revokePast ? { revokePast, revokeActor: { uid: user.uid, name: user.name } } : {}),
});
export const store = (db: Firestore) => createFirestoreStore(db);
export const engine = (db: Firestore) => createApprovalEngine({ kind: studentPermissionKind, store: store(db), onEvent: createPermissionEventSink(db) });
