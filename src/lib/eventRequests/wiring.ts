import type { Firestore } from "firebase-admin/firestore";
import { createApprovalEngine, createFirestoreStore } from "@/lib/approvals";
import { eventRequestKind } from "./kind";
import { createEventRequestSink } from "./notifications";
import type { ActingUser, EventRequestContext } from "./types";

// Where the approvals engine is assembled for this kind: the Firestore store, the kind and the notification sink.

export const ctxOf = (db: Firestore, user: ActingUser): EventRequestContext => ({ db, collegeId: user.collegeId, actorRoles: user.roles });
export const store = (db: Firestore) => createFirestoreStore(db);
export const engine = (db: Firestore) => createApprovalEngine({ kind: eventRequestKind, store: store(db), onEvent: createEventRequestSink(db) });
