import { FieldValue, type DocumentData, type DocumentReference, type Firestore } from "firebase-admin/firestore";
import type { Auth } from "firebase-admin/auth";
import { employeeIdKeyRefs } from "@/lib/firestore/employeeIdKeys";
import { STAFF_MOBILE_KEYS } from "@/lib/supportingStaff/staffMobile";
import { STUDENT_MOBILE_KEYS, normalizeStudentMobile } from "@/lib/students/studentMobile";
import { registryRef } from "@/lib/students/rollIdentity";
import { rollNumberUpperOf, studentRollKey } from "@/lib/students/loginDefaults";
import { mayRemoveLogin } from "@/lib/people/loginOwnership";

// Permanent Deletion with a 30-day backup. A deletion MOVES the record into
// colleges/{c}/deletedRecords/{kind}_{id} (so no list query needs to change), disables the login and keeps the
// Employee ID / Mobile No / Regd. No claims taken (`held`). Restore puts back exactly what was there. Subcollections
// stay where they are under the removed document. Erasing after 30 days is lib/deletion/purge.ts.

export const DELETED_RECORDS = "deletedRecords";
export const BACKUP_DAYS = 30;
export const DELETION_KINDS = ["faculty", "staff", "student"] as const;
export type DeletionKind = (typeof DELETION_KINDS)[number];
export const COLLECTION_OF = { faculty: "facultyMembers", staff: "supportingStaff", student: "students" } as const;

export interface DeletionLogin {
  uid: string;
  /** True once the login has been switched off. False = the switch failed and can be retried. */
  disabled: boolean;
  previous: { isActive: boolean; authDisabled: boolean };
}

export interface DeletedRecord {
  kind: DeletionKind;
  recordId: string;
  name: string;
  department: string;
  data: DocumentData;
  reason: string;
  deletedBy: string;
  deletedByName: string;
  deletedAt: Date;
  purgeAfter: Date;
  status: "PENDING" | "PURGING" | "PURGED";
  /** Absent when there is no login of their own (none, or a login that is not plainly theirs - left untouched). */
  login?: DeletionLogin;
}

export class DeletionError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export const backupRef = (db: Firestore, collegeId: string, kind: DeletionKind, id: string) =>
  db.collection("colleges").doc(collegeId).collection(DELETED_RECORDS).doc(`${kind}_${id}`);

export const personName = (d: DocumentData): string => String(d.legalName || d.name || d.nameAsPerPan || "").trim();

/** The claim documents this record holds, with what a claim looks like when it has none yet. */
export function claimsOf(db: Firestore, collegeId: string, kind: DeletionKind, id: string, data: DocumentData, now: Date) {
  const claims: { ref: DocumentReference; fresh: DocumentData; isMine: (d: DocumentData) => boolean }[] = [];
  if (kind !== "student") {
    const collection = kind === "faculty" ? "facultyMembers" : "supportingStaff";
    for (const ref of employeeIdKeyRefs(db, collegeId, String(data.employeeId ?? ""), collection)) {
      claims.push({ ref, fresh: { collegeId, ownerCollection: collection, ownerId: id, reservedAt: now }, isMine: (d) => d.ownerId === id });
    }
    if (kind === "staff" && data.mobileNo) {
      claims.push({ ref: db.collection(STAFF_MOBILE_KEYS).doc(String(data.mobileNo)), fresh: { staffId: id, collegeId, reservedAt: now }, isMine: (d) => d.staffId === id });
    }
    return claims;
  }
  const mobile = normalizeStudentMobile(data.mobileNo);
  if (mobile) {
    claims.push({ ref: db.collection(STUDENT_MOBILE_KEYS).doc(mobile), fresh: { studentId: id, collegeId, reservedAt: now }, isMine: (d) => d.studentId === id });
  }
  const roll = String(data.rollNumber ?? "").trim();
  if (studentRollKey(roll)) {
    claims.push({
      ref: registryRef(db, roll),
      fresh: { rollKey: studentRollKey(roll), rollNumber: roll, rollNumberUpper: rollNumberUpperOf(roll), collegeId, studentDocId: id, active: true, createdAt: now },
      isMine: (d) => d.studentDocId === id || (!!data.uid && d.uid === data.uid),
    });
  }
  return claims;
}

/** May this record's login be switched off? A student's only if it is a student profile; staff as in Step 0. */
export async function ownLoginUid(db: Firestore, collegeId: string, kind: DeletionKind, id: string, data: DocumentData): Promise<string | null> {
  const uid = String((kind === "student" ? data.uid : data.userUid) ?? "");
  if (!uid) return null;
  if (kind === "student") {
    const profile = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
    return profile.exists && profile.get("role") === "STUDENT" ? uid : null;
  }
  return (await mayRemoveLogin(db, collegeId, uid, { collection: kind === "faculty" ? "facultyMembers" : "supportingStaff", id })) ? uid : null;
}

/** Switches the login off. Returns false (and can be retried) when it could not be. */
export async function disableLogin(db: Firestore, auth: Auth, collegeId: string, ref: DocumentReference, uid: string): Promise<boolean> {
  try {
    await db.collection("colleges").doc(collegeId).collection("users").doc(uid).set(
      { isActive: false, sessionsValidAfter: Math.floor(Date.now() / 1000), updatedAt: new Date() }, { merge: true });
    try {
      await auth.updateUser(uid, { disabled: true });
    } catch (err) {
      if ((err as { code?: string }).code !== "auth/user-not-found") throw err;
    }
    await ref.update({ "login.disabled": true });
    return true;
  } catch (err) {
    console.error("[deletion] login not disabled", uid, err);
    return false;
  }
}

export async function moveToBackup(
  db: Firestore,
  auth: Auth,
  input: { collegeId: string; kind: DeletionKind; id: string; reason: string; actor: { uid: string; name: string }; now?: Date },
): Promise<DeletedRecord> {
  const { collegeId, kind, id, reason, actor } = input;
  const now = input.now ?? new Date();
  const ref = db.collection("colleges").doc(collegeId).collection(COLLECTION_OF[kind]).doc(id);
  const backup = backupRef(db, collegeId, kind, id);

  const first = await ref.get();
  if (!first.exists) throw new DeletionError("Record not found. It may have been deleted.", 404);
  const uid = await ownLoginUid(db, collegeId, kind, id, first.data()!);
  let previous = { isActive: true, authDisabled: false };
  if (uid) {
    const profile = await db.collection("colleges").doc(collegeId).collection("users").doc(uid).get();
    const authUser = await auth.getUser(uid).catch(() => null);
    previous = { isActive: profile.get("isActive") !== false, authDisabled: !!authUser?.disabled };
  }

  const record = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw new DeletionError("Record not found. It may have been deleted.", 404);
    const data = snap.data()!;
    const claims = claimsOf(db, collegeId, kind, id, data, now);
    const held = await Promise.all(claims.map((c) => tx.get(c.ref)));
    const next: DeletedRecord = {
      kind,
      recordId: id,
      name: personName(data),
      department: String(data.department ?? ""),
      data,
      reason,
      deletedBy: actor.uid,
      deletedByName: actor.name,
      deletedAt: now,
      purgeAfter: new Date(now.getTime() + BACKUP_DAYS * 86_400_000),
      status: "PENDING",
      ...(uid ? { login: { uid, disabled: false, previous } } : {}),
    };
    tx.set(backup, next);
    tx.delete(ref);
    claims.forEach((c, i) => {
      const cur = held[i].exists ? held[i].data()! : null;
      // Never take over somebody else's claim (two records saved with one number before claims existed).
      if (cur && !c.isMine(cur) && cur.active !== false) return;
      tx.set(c.ref, { ...(cur && c.isMine(cur) ? cur : c.fresh), held: true });
    });
    return next;
  });

  if (uid) record.login!.disabled = await disableLogin(db, auth, collegeId, backup, uid);
  return record;
}

export async function restoreFromBackup(
  db: Firestore,
  auth: Auth,
  input: { collegeId: string; kind: DeletionKind; id: string; adjust?: (data: DocumentData) => Promise<DocumentData> },
): Promise<DeletedRecord> {
  const { collegeId, kind, id } = input;
  const ref = db.collection("colleges").doc(collegeId).collection(COLLECTION_OF[kind]).doc(id);
  const backup = backupRef(db, collegeId, kind, id);
  const first = await backup.get();
  if (!first.exists) throw new DeletionError("Backup not found. It may already have been restored or erased.", 404);
  const restored = input.adjust ? await input.adjust((first.data() as DeletedRecord).data) : (first.data() as DeletedRecord).data;

  const record = await db.runTransaction(async (tx) => {
    const [snap, live] = await Promise.all([tx.get(backup), tx.get(ref)]);
    if (!snap.exists) throw new DeletionError("Backup not found. It may already have been restored or erased.", 404);
    const current = snap.data() as DeletedRecord;
    if (current.status !== "PENDING") throw new DeletionError("Unable to restore: the record is already being erased.", 409);
    if (live.exists) throw new DeletionError("Unable to restore: a record with this id already exists.", 409);
    const claims = claimsOf(db, collegeId, kind, id, current.data, new Date());
    const held = await Promise.all(claims.map((c) => tx.get(c.ref)));
    tx.set(ref, restored);
    tx.delete(backup);
    claims.forEach((c, i) => {
      if (held[i].exists && c.isMine(held[i].data()!)) tx.update(c.ref, { held: FieldValue.delete() });
    });
    return current;
  });

  if (record.login) {
    const { uid, previous } = record.login;
    await db.collection("colleges").doc(collegeId).collection("users").doc(uid).set({ isActive: previous.isActive, updatedAt: new Date() }, { merge: true });
    try {
      await auth.updateUser(uid, { disabled: previous.authDisabled });
    } catch (err) {
      if ((err as { code?: string }).code !== "auth/user-not-found") throw err;
    }
  }
  return record;
}
