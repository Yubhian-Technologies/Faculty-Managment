import type { DocumentData, DocumentReference, Firestore } from "firebase-admin/firestore";
import type { Auth } from "firebase-admin/auth";
import { COLLECTION_OF, DELETED_RECORDS, claimsOf, type DeletedRecord } from "./core";
import { cleanSessions, cleanSharedRecords, cleanStudent } from "./cleaners";
import { endMemberships } from "@/lib/functionalUnits/endMembership";

// Erases records whose 30-day backup has ended: PENDING -> PURGING -> PURGED. Every step can be repeated, so a run
// cut short is finished by the next one. Once PURGING, a record can no longer be restored. What stays behind is the
// backup document with no personal data in it.

export interface PurgeBucket {
  name: string;
  deleteFiles(options: { prefix: string }): Promise<unknown>;
  file(path: string): { delete(options: { ignoreNotFound: boolean }): Promise<unknown> };
}

/** Paths of the files in our own bucket that these documents point at. */
export function storagePathsIn(value: unknown, bucketName: string, out = new Set<string>()): Set<string> {
  if (typeof value === "string") {
    const prefix = `https://firebasestorage.googleapis.com/v0/b/${bucketName}/o/`;
    if (value.startsWith(prefix)) out.add(decodeURIComponent(value.slice(prefix.length).split("?")[0]));
  } else if (value && typeof value === "object") {
    for (const v of Object.values(value)) storagePathsIn(v, bucketName, out);
  }
  return out;
}

type Due = { ref: DocumentReference; record: DeletedRecord };

const millis = (v: unknown): number => v instanceof Date ? v.getTime() : (v as { toMillis?: () => number } | null)?.toMillis?.() ?? Number.MAX_SAFE_INTEGER;

async function eraseLogin(db: Firestore, auth: Auth, collegeId: string, uid: string) {
  try {
    await auth.deleteUser(uid);
  } catch (err) {
    if ((err as { code?: string }).code !== "auth/user-not-found") throw err;
  }
  const root = db.collection("colleges").doc(collegeId);
  for (const d of (await root.collection("notifications").where("toUid", "==", uid).get()).docs) await d.ref.delete();
  await root.collection("users").doc(uid).delete();
  await db.collection("systemUsers").doc(uid).delete();
  await db.collection("pushDevices").doc(uid).delete();
}

async function eraseUnitMembership(db: Firestore, collegeId: string, locationId: string, id: string, uid: string, record: DeletedRecord, prefix: "F" | "T") {
  if (uid) await endMemberships(db, collegeId, [uid], { uid: record.deletedBy, name: record.deletedByName }, "DELETED");
  if (!locationId) return;
  // The member rows carry their name.
  for (const d of (await db.collection("locations").doc(locationId).collection("functionalUnitMembers").get()).docs) {
    if (d.id.endsWith(`__${collegeId}__${prefix}_${id}`)) await d.ref.delete();
  }
}

async function eraseOne(db: Firestore, auth: Auth, bucket: PurgeBucket, collegeId: string, locationId: string, { ref, record }: Due, now: Date) {
  const { kind, recordId: id, data } = record;
  const owner = db.collection("colleges").doc(collegeId).collection(COLLECTION_OF[kind]).doc(id);
  const documents: DocumentData[] = [data];
  if (kind === "student") {
    documents.push(...await cleanStudent(db, collegeId, locationId, id));
  } else {
    for (const sub of ["history", "departmentHistory"]) {
      for (const d of (await owner.collection(sub).get()).docs) { documents.push(d.data()); await d.ref.delete(); }
    }
  }

  for (const path of storagePathsIn(documents, bucket.name)) await bucket.file(path).delete({ ignoreNotFound: true });
  if (kind === "student") {
    await bucket.deleteFiles({ prefix: `student-documents/${id}/` });
    await bucket.deleteFiles({ prefix: `profile-photos/student_${id}_` });
  }

  // A deleted faculty / staff member leaves their Functional Unit here (a student's rows are removed by cleanStudent).
  if (kind === "faculty" || kind === "staff") await eraseUnitMembership(db, collegeId, locationId, id, String(data.userUid ?? ""), record, kind === "faculty" ? "F" : "T");

  if (record.login) await eraseLogin(db, auth, collegeId, record.login.uid);

  // The Employee ID / Mobile No / Regd. No become free again.
  for (const claim of claimsOf(db, collegeId, kind, id, data, now)) {
    const snap = await claim.ref.get();
    if (snap.exists && claim.isMine(snap.data()!)) await claim.ref.delete();
  }

  await ref.set({
    kind, recordId: id, status: "PURGED", purgedAt: now,
    deletedBy: record.deletedBy, deletedByName: record.deletedByName, deletedAt: record.deletedAt, purgeAfter: record.purgeAfter,
  });
}

export async function purgeDue(db: Firestore, auth: Auth, bucket: PurgeBucket, options: { now?: Date; budgetMs?: number } = {}) {
  const now = options.now ?? new Date();
  const deadline = Date.now() + (options.budgetMs ?? 240_000);
  const expired = () => Date.now() >= deadline;
  const result = { purged: 0, failed: 0, remaining: 0 };

  for (const college of (await db.collection("colleges").get()).docs) {
    try {
      const snap = await college.ref.collection(DELETED_RECORDS).where("status", "in", ["PENDING", "PURGING"]).get();
      const due: Due[] = [];
      for (const d of snap.docs) {
        const found = d.data() as DeletedRecord;
        if (millis(found.purgeAfter) > now.getTime()) continue;
        if (expired()) { result.remaining++; continue; }
        // From here a restore is refused; restore and this claim the document in transactions.
        const record = await db.runTransaction(async (tx) => {
          const fresh = await tx.get(d.ref);
          if (!fresh.exists) return null;
          tx.update(d.ref, { status: "PURGING" });
          return fresh.data() as DeletedRecord;
        });
        if (record) due.push({ ref: d.ref, record });
      }

      const students = new Set(due.filter((x) => x.record.kind === "student").map((x) => x.record.recordId));
      let studentsReady = students.size > 0;
      if (studentsReady) {
        // Where the last run stopped, valid only for the same set of students.
        const progress = college.ref.collection("settings").doc("deletionPurge");
        const key = [...students].sort().join(",");
        const saved = (await progress.get()).data() as { key?: string; from?: string } | undefined;
        const resume = await cleanSessions(db, college.id, students, saved?.key === key ? saved.from ?? "" : "", expired);
        if (resume !== null) {
          await progress.set({ key, from: resume });
          studentsReady = false;
        } else {
          await cleanSharedRecords(db, college.id, students);
          await progress.delete();
        }
      }

      const locationId = String(college.get("locationId") ?? "");
      for (const item of due) {
        if ((item.record.kind === "student" && !studentsReady) || expired()) { result.remaining++; continue; }
        try {
          await eraseOne(db, auth, bucket, college.id, locationId, item, now);
          result.purged++;
        } catch (err) {
          result.failed++;
          console.error("[deletion purge]", college.id, item.ref.id, err);
        }
      }
    } catch (err) {
      result.failed++;
      console.error("[deletion purge]", college.id, err);
    }
  }
  return result;
}
