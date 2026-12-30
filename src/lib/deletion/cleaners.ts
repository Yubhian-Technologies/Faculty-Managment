import { FieldValue, type DocumentData, type DocumentReference, type Firestore } from "firebase-admin/firestore";
import { presentCountOf } from "@/lib/studentAttendance/onDuty";

// What erasing a student (30 days after Permanent Deletion) does to every collection that refers to them.
// cleaners.inventory.test.ts fails when a collection used beside a student id is in none of these lists.

/** Erased by the functions below. */
export const ERASE = [
  "students", "departmentHistory", "lifecycleEvents", "mentoringNotes", "mentoringEntries", "mentoringProfile", "mentoringSemesters",
  "studentDocuments", "users", "systemUsers", "pushDevices", "notifications", "studentUsernames", "studentMobileKeys",
  "studentAttendance", "studentAttendanceTally", "onDutyDays", "attendanceBroughtForward",
  "internalExamMarks", "midMarksSheets", "ceaMarks", "approvalRequests", "gatePasses", "gatePassLocks",
  "openElectiveEnrollments", "sportsEnrollments", "sportsEventParticipants", "certificateRequests", "certificateSubmissionGuards",
  "studentProfileVerifications", "sections", "functionalUnitMembers", "functionalUnitOf",
] as const;

/** The college's books: kept as they are. */
export const KEEP = [
  "feeAccounts", "feeReceipts", "feeConcessionRequests", "feeGovtCredits", "feePermissions", "studentFees", "payments",
  "examRegistrations", "semesterResults", "semesterResultBatches", "issuedCertificates", "certificateVerifications",
  "bookLoans", "bookReservations", "auditLogs", "deletedRecords",
] as const;

/** Still hold something about the student after erasing: no cleaner yet. */
export const NOT_YET_ERASED = [
  "hostelAllotments", "hostelAttendance", "hostelBedLocks", "incidentReports", "bookings", "studentHolds", "studentLocks",
  "seats", "seatHolds", "sportsAttendance", "sportsSessions", "examSeatingPlans", "feedbackReceipts", "cellEventRegistrations",
  "recipients", "whatsappCampaigns", "whatsappRuns", "whatsappRunGroups", "whatsappStreakAlerts", "whatsappMidReportClaims",
  "studentBulkUpdates", "rows", "unitWork", "messages", "officialDocuments", "permissionRequests", "locationNotifications",
] as const;

export const STUDENT_SUBCOLLECTIONS = ["departmentHistory", "lifecycleEvents", "mentoringNotes", "mentoringEntries", "mentoringProfile", "mentoringSemesters"] as const;

const PAGE = 300;
const college = (db: Firestore, c: string) => db.collection("colleges").doc(c);

export interface Writes {
  set(ref: DocumentReference, data: DocumentData): Promise<void>;
  update(ref: DocumentReference, data: DocumentData): Promise<void>;
  del(ref: DocumentReference): Promise<void>;
}

export const directWrites: Writes = {
  set: async (ref, data) => { await ref.set(data); },
  update: async (ref, data) => { await ref.update(data); },
  del: async (ref) => { await ref.delete(); },
};

type Entry = { studentId?: string; status?: string | null };

/**
 * Takes the students out of every class session. Paged in date order; returns the date to resume from when `expired()`
 * turns true, or null when every session has been read.
 */
export async function cleanSessions(db: Firestore, collegeId: string, ids: Set<string>, from: string, expired: () => boolean): Promise<string | null> {
  const base = college(db, collegeId).collection("studentAttendance").where("date", ">=", from).orderBy("date").limit(PAGE);
  let query = base;
  for (;;) {
    const page = await query.get();
    for (const d of page.docs) {
      const entries = (d.get("entries") ?? []) as Entry[];
      if (!entries.some((e) => e.studentId && ids.has(e.studentId))) continue;
      // Transaction: a faculty member may be saving this session at the same time.
      await db.runTransaction(async (tx) => {
        const fresh = await tx.get(d.ref);
        if (!fresh.exists) return;
        const kept = ((fresh.get("entries") ?? []) as Entry[]).filter((e) => !e.studentId || !ids.has(e.studentId));
        tx.update(d.ref, { entries: kept, totalStudents: kept.length, presentCount: presentCountOf(kept as never) });
      });
    }
    if (page.docs.length < PAGE) return null;
    if (expired()) return String(page.docs[page.docs.length - 1].get("date"));
    query = base.startAfter(page.docs[page.docs.length - 1]);
  }
}

/** On Duty days and the three marks collections: one pass for all the students together. */
export async function cleanSharedRecords(db: Firestore, collegeId: string, ids: Set<string>): Promise<void> {
  const days = await college(db, collegeId).collection("onDutyDays").get();
  for (const d of days.docs) {
    const byStudent = (d.get("byStudent") ?? {}) as Record<string, unknown>;
    const gone = Object.keys(byStudent).filter((id) => ids.has(id));
    if (gone.length) await d.ref.update(Object.fromEntries(gone.map((id) => [`byStudent.${id}`, FieldValue.delete()])));
  }
  for (const name of ["internalExamMarks", "midMarksSheets", "ceaMarks"]) {
    const snap = await college(db, collegeId).collection(name).get();
    for (const d of snap.docs) {
      const update: DocumentData = {};
      for (const field of ["entries", "departedEntries"]) {
        const list = d.get(field) as Entry[] | undefined;
        if (list?.some((e) => e.studentId && ids.has(e.studentId))) update[field] = list.filter((e) => !e.studentId || !ids.has(e.studentId));
      }
      if (Object.keys(update).length) await d.ref.update(update);
    }
  }
  // Sections still hold the old Class Representatives lists (feature removed 30/12/2026, data kept): a permanently
  // deleted student's name is taken out of them too.
  const sections = await college(db, collegeId).collection("sections").get();
  for (const d of sections.docs) {
    const reps = d.get("classRepresentatives") as Entry[] | undefined;
    if (reps?.some((r) => r.studentId && ids.has(r.studentId))) {
      await d.ref.update({ classRepresentatives: reps.filter((r) => !r.studentId || !ids.has(r.studentId)) });
    }
  }
}

/** Everything of one student's own. Returns the stored documents, so their files can be removed too. */
export async function cleanStudent(db: Firestore, collegeId: string, locationId: string, studentId: string): Promise<DocumentData[]> {
  const root = college(db, collegeId);
  const found: DocumentData[] = [];
  const wipe = async (query: FirebaseFirestore.Query) => {
    for (const d of (await query.get()).docs) {
      found.push(d.data());
      await d.ref.delete();
    }
  };

  const student = root.collection("students").doc(studentId);
  for (const sub of STUDENT_SUBCOLLECTIONS) await wipe(student.collection(sub));
  for (const name of ["studentDocuments", "studentAttendanceTally", "attendanceBroughtForward", "openElectiveEnrollments", "studentProfileVerifications"]) {
    if (name === "studentProfileVerifications") await wipe(db.collection(name).where("collegeId", "==", collegeId).where("studentId", "==", studentId));
    else await wipe(root.collection(name).where("studentId", "==", studentId));
  }

  for (const d of (await root.collection("certificateRequests").where("studentId", "==", studentId).get()).docs) {
    const typeId = d.get("certificateTypeId");
    if (typeId) await root.collection("certificateSubmissionGuards").doc(`${studentId}_${typeId}`).delete();
    found.push(d.data());
    await d.ref.delete();
  }

  for (const d of (await root.collection("gatePasses").where("studentId", "==", studentId).get()).docs) {
    await root.collection("gatePassLocks").doc(`${studentId}__${d.get("passDate")}`).delete();
    await d.ref.delete();
  }

  // Student Permissions cover several students: take this one out, keep the request for the others.
  const permissions = await root.collection("approvalRequests").where("payload.studentIds", "array-contains", studentId).get();
  for (const d of permissions.docs) {
    const payload = d.get("payload") as { studentIds: string[]; students?: { id?: string; studentId?: string; uid?: string }[]; studentUids?: string[] };
    const mine = (s: { id?: string; studentId?: string }) => s.id === studentId || s.studentId === studentId;
    const uids = new Set((payload.students ?? []).filter(mine).map((s) => s.uid).filter(Boolean));
    await d.ref.update({
      "payload.studentIds": payload.studentIds.filter((id) => id !== studentId),
      "payload.students": (payload.students ?? []).filter((s) => !mine(s)),
      "payload.studentUids": (payload.studentUids ?? []).filter((uid) => !uids.has(uid)),
    });
  }

  if (locationId) {
    const location = db.collection("locations").doc(locationId);
    await wipe(location.collection("sportsEnrollments").where("studentCollegeId", "==", collegeId).where("studentId", "==", studentId));
    await wipe(location.collection("sportsEventParticipants").where("collegeId", "==", collegeId).where("studentId", "==", studentId));
    for (const d of (await location.collection("functionalUnitMembers").get()).docs) {
      if (d.id.endsWith(`__${collegeId}__S_${studentId}`)) await d.ref.delete();
    }
  }
  await root.collection("functionalUnitOf").doc(`S_${studentId}`).delete();
  return found;
}
