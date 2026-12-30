// Exam fee notifications and registrations: what the Exam Cell does and what a student sees and pays.
import { compareRollNumbers } from "@/lib/students/listOrder";
import type { Firestore } from "firebase-admin/firestore";
import { batchNotify } from "@/lib/notify";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { todayIst } from "@/lib/fees/server";
import { PaymentError } from "@/lib/payments/server";
import { examHeldLabel } from "@/lib/examResults/sheet";
import { rollKey } from "@/lib/examResults/importRows";
import type { ExamFeeNotification, ExamFeeSubject, ExamRegistration, Payment, StudentRecord } from "@/types";
import { chargeFor, cleanNotification, closingDate, declarationError, fineFor, MAX_FEE, payable, pickItems, releaseAlert, reminderAlert } from "./rules";
import { buildDashboard, remindable, type DashPayment, type DashStudent } from "./dashboard";
import { formatDateTime } from "@/lib/utils";
import { notificationsCol, registrationRef, registrationsCol, emptyRegistration } from "./refs";
import { feeAttendance } from "./timetableSubjects";
import { branchOf, eligibleStudents, eligibleSubjectIds, notificationSubjects, type FeeStudent } from "./subjects";

export type Actor = { uid: string; name: string };

export const EXAM_TYPE_LABEL = { REGULAR: "Regular", SUPPLEMENTARY: "Supplementary", REVALUATION: "Revaluation" } as const;
export const purposeLabel = (n: ExamFeeNotification) =>
  `Exam Fee - Semester ${n.semester} ${EXAM_TYPE_LABEL[n.examType]}, ${examHeldLabel(n.examMonth)}`;

const notFound = () => new PaymentError("Notification not found. It may have been deleted.", 404);
const notificationOf = (id: string, data: unknown) => ({ ...(data as Omit<ExamFeeNotification, "id">), id }) as ExamFeeNotification;

export async function loadNotification(db: Firestore, c: string, id: string): Promise<ExamFeeNotification> {
  const snap = await notificationsCol(db, c).doc(id).get();
  if (!snap.exists) throw notFound();
  return notificationOf(snap.id, snap.data());
}

export async function listNotifications(db: Firestore, c: string): Promise<ExamFeeNotification[]> {
  const snap = await notificationsCol(db, c).get();
  return snap.docs.map((d) => notificationOf(d.id, d.data())).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The exam fees list: each released notification with how many payments came in (one count query each). */
export async function listNotificationsWithCounts(db: Firestore, c: string): Promise<(ExamFeeNotification & { payments: number | null })[]> {
  const list = await listNotifications(db, c);
  const payments = db.collection("colleges").doc(c).collection("payments");
  return Promise.all(list.map(async (n) => {
    if (n.status === "DRAFT") return { ...n, payments: null };
    try {
      const q = await payments.where("purpose.notificationId", "==", n.id).where("status", "==", "SUCCESS").count().get();
      return { ...n, payments: q.data().count };
    } catch (err) { console.warn("[examFees] payment count", err); return { ...n, payments: null }; }
  }));
}

const audit = (db: Firestore, c: string, action: string, actor: Actor, targetId: string, details: Record<string, unknown>) =>
  writeAuditLogSafe(db, c, { action, performedBy: actor.uid, performedByName: actor.name, targetId, details });

export async function createNotification(db: Firestore, c: string, raw: unknown, actor: Actor): Promise<ExamFeeNotification> {
  const input = cleanNotification(raw);
  if (!input.ok) throw new PaymentError(input.error);
  const now = new Date().toISOString();
  const ref = notificationsCol(db, c).doc();
  const data: Omit<ExamFeeNotification, "id"> = {
    ...input.value, collegeId: c, subjects: await notificationSubjects(db, c, input.value), status: "DRAFT", paidSubjectIds: [],
    createdBy: actor.uid, createdByName: actor.name, createdAt: now, updatedAt: now, publishedAt: null,
  };
  await ref.set(data);
  await audit(db, c, "EXAM_FEE_NOTIFICATION_CREATED", actor, ref.id, { title: data.title });
  return { ...data, id: ref.id };
}

/** Fees and "offered" ticks over the current list; a subject someone has paid for keeps both. */
function applyFees(n: ExamFeeNotification, raw: unknown): ExamFeeSubject[] {
  if (!Array.isArray(raw)) return n.subjects;
  const edits = new Map((raw as { subjectId?: unknown; fee?: unknown; offered?: unknown }[]).map((s) => [String(s?.subjectId), s]));
  return n.subjects.map((s) => {
    const e = edits.get(s.subjectId);
    if (!e) return s;
    const fee = Number(e.fee ?? s.fee);
    const offered = e.offered === undefined ? s.offered : e.offered === true;
    if (!Number.isInteger(fee) || fee < 0 || fee > MAX_FEE) throw new PaymentError(`Enter the fee for ${s.name} in whole rupees.`);
    if (n.paidSubjectIds.includes(s.subjectId) && (fee !== s.fee || offered !== s.offered)) {
      throw new PaymentError(`Students have already paid for ${s.name}, so its fee can't change.`, 409);
    }
    return { ...s, fee, offered };
  });
}

const MONTH_LOCKED = "Students have already paid for this notification, so the exam month can't change.";

export type NotificationAction = "save" | "refresh" | "publish" | "close" | "reopen";

export async function updateNotification(db: Firestore, c: string, id: string, body: Record<string, unknown>, actor: Actor): Promise<ExamFeeNotification> {
  const action = String(body.action ?? "save") as NotificationAction;
  if (!["save", "refresh", "publish", "close", "reopen"].includes(action)) throw new PaymentError("Unknown action");
  const current = await loadNotification(db, c, id);
  // What the lists say is read before the transaction: it can be a large read.
  let classChange: Partial<ExamFeeNotification> = {};
  let fresh: ExamFeeSubject[] | null = null;
  if ((action === "save" || action === "publish") && body.notification) {
    const input = cleanNotification({ ...current, ...(body.notification as object) });
    if (!input.ok) throw new PaymentError(input.error);
    if (current.status === "DRAFT") {
      const same = (["courseKey", "year", "semester", "regulation", "examType"] as const).every((k) => input.value[k] === current[k]) &&
        JSON.stringify([input.value.branches, input.value.target ?? null]) === JSON.stringify([current.branches, current.target ?? null]);
      classChange = input.value;
      if (!same) fresh = await notificationSubjects(db, c, input.value, current.subjects);
    } else {
      // Once released only the wording and the dates can change - and the exam month, while nobody has paid
      // (it names the exam on the alert, the payment and the receipt; checked again in the transaction).
      const { title, instructions, declaration, lastDate, slabs, examMonth } = input.value;
      classChange = { title, instructions, declaration, lastDate, slabs };
      if (examMonth !== current.examMonth) {
        if (current.paidSubjectIds.length) throw new PaymentError(MONTH_LOCKED, 409);
        classChange.examMonth = examMonth;
      }
    }
  }
  if (action === "refresh") fresh = await notificationSubjects(db, c, current, current.subjects, current.paidSubjectIds);

  const ref = notificationsCol(db, c).doc(id);
  const next = await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) throw notFound();
    let n = notificationOf(snap.id, snap.data());
    if (n.status !== "DRAFT" && classChange.examMonth && classChange.examMonth !== n.examMonth && n.paidSubjectIds.length) throw new PaymentError(MONTH_LOCKED, 409);
    n = { ...n, ...classChange, ...(fresh ? { subjects: fresh } : {}) };
    n.subjects = applyFees(n, body.subjects);
    if (action === "publish") {
      if (n.status !== "DRAFT") throw new PaymentError("This notification is already released.", 409);
      if (!n.subjects.some(payable)) throw new PaymentError("Enter a fee for at least one subject before releasing.");
      if (closingDate(n) < todayIst()) throw new PaymentError("The last date has passed. Change it before releasing.");
      n.status = "PUBLISHED";
      n.publishedAt = new Date().toISOString();
    }
    if (action === "close") {
      if (n.status !== "PUBLISHED") throw new PaymentError("Only a released notification can be closed.", 409);
      n.status = "CLOSED";
    }
    if (action === "reopen") {
      if (n.status !== "CLOSED") throw new PaymentError("Only a closed notification can be reopened.", 409);
      n.status = "PUBLISHED";
    }
    n.updatedAt = new Date().toISOString();
    const { id: _id, ...data } = n;
    void _id;
    tx.set(ref, data);
    return n;
  });

  await audit(db, c, `EXAM_FEE_NOTIFICATION_${action.toUpperCase()}`, actor, id, { title: next.title, lastDate: next.lastDate });
  const dateChanged = current.status === "PUBLISHED" && (closingDate(current) !== closingDate(next) || current.examMonth !== next.examMonth);
  if (action === "publish" || dateChanged) {
    const students = await eligibleStudents(db, c, next);
    const uids = students.map((s) => s.uid).filter((u): u is string => !!u);
    const alert = releaseAlert(next, action === "publish" ? "released" : "dates-changed");
    await batchNotify(db, c, uids, "EXAM_FEE_NOTIFICATION", alert.title, alert.message, "/student/exam-fees");
  }
  return next;
}

export async function deleteNotification(db: Firestore, c: string, id: string, actor: Actor): Promise<void> {
  const n = await loadNotification(db, c, id);
  if (n.status !== "DRAFT") throw new PaymentError("A released notification can't be deleted. Close it instead.", 409);
  await notificationsCol(db, c).doc(id).delete();
  await audit(db, c, "EXAM_FEE_NOTIFICATION_DELETED", actor, id, { title: n.title });
}

async function registrationOf(db: Firestore, c: string, notificationId: string, studentId: string): Promise<ExamRegistration | null> {
  const snap = await registrationRef(db, c, notificationId, studentId).get();
  return snap.exists ? (snap.data() as ExamRegistration) : null;
}

/** The Exam Cell's added subjects - never for a discontinued student. */
const extraFor = (s: FeeStudent, reg: ExamRegistration | null) => (s.status === "DISCONTINUED" ? [] : reg?.extraSubjectIds ?? []);

async function subjectKinds(db: Firestore, c: string, ids: string[]): Promise<Map<string, { type: string | null; isNonTeachingLoad: boolean }>> {
  if (ids.length === 0) return new Map();
  const col = db.collection("colleges").doc(c).collection("subjects");
  const snaps = await db.getAll(...ids.map((id) => col.doc(id)));
  return new Map(snaps.map((s) => [s.id, { type: (s.data()?.type as string | undefined) ?? null, isNonTeachingLoad: s.data()?.isNonTeachingLoad === true }]));
}

/** One notification as this student sees it, or null when it is not for them. */
async function viewFor(db: Firestore, c: string, n: ExamFeeNotification, s: FeeStudent, today: string) {
  const reg = await registrationOf(db, c, n.id, s.id);
  const paid = reg?.paid ?? {};
  const eligible = n.status === "PUBLISHED" ? await eligibleSubjectIds(db, c, n, s) : new Set<string>();
  for (const id of extraFor(s, reg)) eligible.add(id);
  const listed = n.subjects.filter((x) => paid[x.subjectId] || (eligible.has(x.subjectId) && payable(x)));
  // Theory / Practical / Co-Curricular come from the subject itself (as on the Subjects Matrix): the notification stores no type.
  const kinds = await subjectKinds(db, c, listed.map((x) => x.subjectId));
  const subjects = listed.map((x) => ({ subjectId: x.subjectId, code: x.code, name: x.name, fee: paid[x.subjectId]?.fee ?? x.fee, elective: x.elective ?? null, paid: !!paid[x.subjectId], ...kinds.get(x.subjectId) }));
  const fine = fineFor(n, today);
  if (n.status !== "PUBLISHED" && Object.keys(paid).length === 0) return null;
  // Nothing to pay and nothing paid: only worth showing when it is their own class and no list could be made.
  if (subjects.length === 0 && !(n.status === "PUBLISHED" && fine !== null && inOwnClass(n, s))) return null;
  return {
    id: n.id, title: n.title, instructions: n.instructions, declaration: n.declaration?.trim() || null,
    circular: n.circular ? { url: n.circular.url, name: n.circular.name } : null, year: n.year, semester: n.semester, examType: n.examType, examMonth: n.examMonth,
    lastDate: n.lastDate, slabs: n.slabs, today, open: n.status === "PUBLISHED" && fine !== null && !reg?.blocked,
    fineDue: fine === null ? 0 : Math.max(0, fine - (reg?.finePaid ?? 0)), blocked: reg?.blocked?.reason ?? null, subjects,
    receipts: (reg?.payments ?? []).map((p) => ({ paymentId: p.paymentId, receiptNo: p.receiptNo, amount: p.amount, at: p.at, refunded: !!p.refundedAt })),
    // Regular: the student's attendance that semester in exactly these subjects (display only, never blocks payment).
    attendance: n.examType === "REGULAR" && subjects.length > 0
      ? await feeAttendance(db, c, s, n.year, n.semester, subjects.map((x) => x.subjectId)).catch((err) => { console.warn("[examFees] attendance", err); return null; })
      : null,
  };
}

const inOwnClass = (n: ExamFeeNotification, s: FeeStudent) =>
  n.examType === "REGULAR" && Number(s.year) === n.year && n.courseIds.includes(s.courseId ?? "") && (!n.branches.length || n.branches.includes(branchOf(s)));

export async function studentNotifications(db: Firestore, c: string, s: FeeStudent, today = todayIst()) {
  const all = (await listNotifications(db, c)).filter((n) => n.status !== "DRAFT");
  const views = await Promise.all(all.map((n) => viewFor(db, c, n, s, today)));
  return views.filter((v): v is NonNullable<typeof v> => v !== null);
}

/** Everything about a payment the student is about to make, worked out here: the browser only names subjects. */
export async function prepareExamPayment(db: Firestore, c: string, s: FeeStudent, notificationId: string, subjectIds: unknown, today = todayIst(), agreed?: unknown) {
  const n = await loadNotification(db, c, notificationId);
  if (n.status !== "PUBLISHED") throw new PaymentError("This exam fee notification is not open for payment.", 409);
  const notAgreed = declarationError(n, agreed);
  if (notAgreed) throw new PaymentError(notAgreed);
  const fine = fineFor(n, today);
  if (fine === null) throw new PaymentError("The last date for this exam fee has passed.", 409);
  const reg = await registrationOf(db, c, n.id, s.id);
  if (reg?.blocked) throw new PaymentError(`Payment is blocked by the Exam Cell: ${reg.blocked.reason}`, 409);
  const eligible = await eligibleSubjectIds(db, c, n, s);
  for (const id of extraFor(s, reg)) eligible.add(id);
  const picked = pickItems(n.subjects, eligible, reg?.paid ?? {}, subjectIds);
  if (!picked.ok) throw new PaymentError(picked.error, 409);
  const charge = chargeFor(picked.items, fine, reg?.finePaid ?? 0);
  const declaration = n.declaration?.trim() ? { text: n.declaration.trim(), agreedAt: new Date().toISOString() } : undefined;
  return { notification: n, items: picked.items, fine: charge.fine, amount: charge.total, label: purposeLabel(n), declaration };
}

/** Who paid what, and (Regular) who has not paid yet. */
export async function notificationReport(db: Firestore, c: string, n: ExamFeeNotification) {
  const snap = await registrationsCol(db, c).where("notificationId", "==", n.id).get();
  const registrations = snap.docs.map((d) => d.data() as ExamRegistration);
  const rows = registrations.map((r) => ({
    studentId: r.studentId, rollNumber: r.rollNumber, name: r.name, branch: r.branch,
    subjects: Object.values(r.paid).map((p) => ({ subjectId: p.subjectId, code: p.code, name: p.name, fee: p.fee })),
    fine: r.finePaid,
    amount: r.payments.filter((p) => !p.refundedAt).reduce((t, p) => t + p.amount, 0),
    receipts: r.payments.filter((p) => !p.refundedAt).map((p) => p.receiptNo),
    blocked: r.blocked?.reason ?? null,
    extraSubjectIds: r.extraSubjectIds ?? [],
  })).sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber));
  const paidStudents = new Set(rows.filter((r) => r.subjects.length).map((r) => r.studentId));
  const eligible = n.status !== "DRAFT" ? await eligibleStudents(db, c, n) : [];
  const unpaid = n.examType === "REGULAR"
    ? eligible.filter((s) => !paidStudents.has(s.id))
        .map((s) => ({ rollNumber: s.rollNumber ?? "", name: s.name, branch: branchOf(s) }))
        .sort((a, b) => compareRollNumbers(a.rollNumber, b.rollNumber))
    : [];
  const dashboard = n.status !== "DRAFT" ? buildDashboard(n, eligible.map(dashStudent), registrations, await notificationPayments(db, c, n.id)) : null;
  return {
    rows, unpaid, totals: { students: paidStudents.size, amount: rows.reduce((t, r) => t + r.amount, 0) }, dashboard,
    lastRemindedAt: n.lastRemindedAt ?? null,
  };
}

const dashStudent = (s: FeeStudent): DashStudent => ({ id: s.id, rollNumber: s.rollNumber ?? "", name: s.name, branch: branchOf(s), section: s.section ?? "" });

/** Every online payment opened for this notification (succeeded or not) - for "payment not completed" and refunds. */
async function notificationPayments(db: Firestore, c: string, id: string): Promise<DashPayment[]> {
  const snap = await db.collection("colleges").doc(c).collection("payments").where("purpose.notificationId", "==", id).get();
  return snap.docs.map((d) => d.data() as Payment)
    .filter((p) => p.purpose?.kind === "EXAM")
    .map((p) => ({ studentId: p.studentId, status: p.status, createdAt: p.createdAt, amount: p.amount, refundedAmount: p.refundedAmount }));
}

/** A reminder may go out at most once every 6 hours per notification. */
export const REMINDER_GAP_MS = 6 * 3600_000;

/** Exam Cell > Send Reminder: an alert to every pending student who can still pay (not blocked), with a login. */
export async function remindPending(db: Firestore, c: string, id: string, actor: Actor): Promise<{ sent: number }> {
  const n = await loadNotification(db, c, id);
  const today = todayIst();
  if (n.status !== "PUBLISHED" || fineFor(n, today) === null) throw new PaymentError("Payment is not open for this notification, so no reminder can be sent.", 409);
  const ref = notificationsCol(db, c).doc(id);
  const now = new Date();
  await db.runTransaction(async (tx) => {
    const last = ((await tx.get(ref)).get("lastRemindedAt") as string | undefined) ?? "";
    if (last && now.getTime() - Date.parse(last) < REMINDER_GAP_MS) {
      throw new PaymentError(`A reminder was already sent at ${formatDateTime(new Date(last))}. The next one can go 6 hours after it.`, 409);
    }
    tx.update(ref, { lastRemindedAt: now.toISOString() });
  });
  const [eligible, regs, payments] = await Promise.all([
    eligibleStudents(db, c, n),
    registrationsCol(db, c).where("notificationId", "==", n.id).get().then((q) => q.docs.map((d) => d.data() as ExamRegistration)),
    notificationPayments(db, c, n.id),
  ]);
  const d = buildDashboard(n, eligible.map(dashStudent), regs, payments);
  const uids = remindable(d, new Map(eligible.filter((s) => s.uid).map((s) => [s.id, s.uid as string])));
  const alert = reminderAlert(n, today);
  await batchNotify(db, c, uids, "EXAM_FEE_NOTIFICATION", alert.title, alert.message, "/student/exam-fees");
  await audit(db, c, "EXAM_FEE_REMINDER_SENT", actor, id, { title: n.title, sent: uids.length });
  return { sent: uids.length };
}

async function studentByRoll(db: Firestore, c: string, roll: string): Promise<FeeStudent> {
  const col = db.collection("colleges").doc(c).collection("students");
  let snap = await col.where("rollNumberUpper", "==", roll.trim().toUpperCase()).limit(2).get();
  if (snap.empty) snap = await col.where("rollNumber", "==", roll.trim()).limit(2).get();
  const hit = snap.docs.filter((d) => rollKey(d.get("rollNumber")) === rollKey(roll));
  if (hit.length !== 1) throw new PaymentError("Student not found. Check the Regd. No.", 404);
  return { ...(hit[0].data() as StudentRecord), id: hit[0].id };
}

/**
 * The Exam Cell's per-student actions:
 *   BLOCK {reason} | UNBLOCK
 *   ADD {subjectIds}             subjects this student may pay for although the lists don't give them
 *   REMOVE {subjectId, reason}   take a paid subject off (after a partial refund)
 */
export async function studentAction(db: Firestore, c: string, notificationId: string, body: Record<string, unknown>, actor: Actor): Promise<void> {
  const n = await loadNotification(db, c, notificationId);
  const s = await studentByRoll(db, c, String(body.rollNumber ?? ""));
  const action = String(body.action ?? "");
  const reason = String(body.reason ?? "").trim().slice(0, 300);
  const ref = registrationRef(db, c, notificationId, s.id);
  const now = new Date().toISOString();
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const reg = (snap.data() as ExamRegistration | undefined) ?? emptyRegistration(c, notificationId, {
      studentId: s.id, studentUid: s.uid ?? "", studentName: s.name, studentRollNumber: s.rollNumber ?? "", studentDepartment: branchOf(s),
    });
    if (action === "BLOCK") {
      if (!reason) throw new PaymentError("Enter the reason for blocking.");
      reg.blocked = { reason, byName: actor.name, at: now };
    } else if (action === "UNBLOCK") {
      reg.blocked = null;
    } else if (action === "ADD") {
      const ids = Array.isArray(body.subjectIds) ? body.subjectIds.map(String) : [];
      const known = new Set(n.subjects.map((x) => x.subjectId));
      if (ids.some((id) => !known.has(id))) throw new PaymentError("Select subjects from this notification.");
      reg.extraSubjectIds = [...new Set(ids)];
    } else if (action === "REMOVE") {
      const id = String(body.subjectId ?? "");
      if (!reason) throw new PaymentError("Enter the reason for removing the subject.");
      if (!reg.paid[id]) throw new PaymentError("That subject is not paid.", 409);
      delete reg.paid[id];
    } else throw new PaymentError("Unknown action");
    reg.updatedAt = now;
    tx.set(ref, reg);
  });
  await audit(db, c, `EXAM_FEE_STUDENT_${action}`, actor, `${notificationId}__${s.id}`, {
    rollNumber: s.rollNumber ?? "", ...(reason ? { reason } : {}), ...(body.subjectId ? { subjectId: String(body.subjectId) } : {}),
  });
}


