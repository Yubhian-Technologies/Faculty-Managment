import type { Firestore } from "firebase-admin/firestore";
import { createApprovalEngine, createFirestoreStore } from "@/lib/approvals";
import { cellEventKind, cellFormationKind } from "./kind";
import { createCellEventSink, createCellFormationSink } from "./notifications";
import type { CellActor, CellContext } from "./types";

// Where the approvals engine is assembled for the two cell kinds.

export const ctxOf = (db: Firestore, user: CellActor): CellContext => ({ db, collegeId: user.collegeId, actorRoles: user.roles });
export const store = (db: Firestore) => createFirestoreStore(db);
export const formationEngine = (db: Firestore) => createApprovalEngine({ kind: cellFormationKind, store: store(db), onEvent: createCellFormationSink(db) });
export const eventEngine = (db: Firestore) => createApprovalEngine({ kind: cellEventKind, store: store(db), onEvent: createCellEventSink(db) });
