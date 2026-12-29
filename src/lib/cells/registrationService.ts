import type { Firestore } from "firebase-admin/firestore";
import { ChunkedBatch } from "@/lib/firestore/chunkedBatch";
import { ZodError } from "zod";
import { ApprovalError } from "@/lib/approvals";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { isOwnUploadUrl } from "@/lib/eventRequests/rules";
import { notify } from "@/lib/notify";
import { dmy } from "@/lib/utils";
import type { StudentRecord } from "@/types";
import { cellsCollection } from "./kind";
import {
  ATTENDANCE_STATUSES, attendanceOf, cleanAnswers, formInputSchema, formState, isOwnFormFileUrl, istNowKey, profileOf, registrationId, studentEligible,
  type AttendanceStatus, type EventSlot, type FormState, type Registration, type RegistrationForm,
} from "./registration";
import { getCellEvent, listCellEvents } from "./service";
import { ownDepartmentsOf } from "@/lib/departments/yearOwnership";
import { coverRegistration, setEventAttended, setSlotCover, type AttendedChange } from "./eventCover";
import { cleanSlots, SlotError, slotOf } from "./slots";
import { store } from "./wiring";
import { CELL_EVENT_KIND, type Cell, type CellActor, type CellCoordinator, type CellEventPayload, type CellEventRequest } from "./types";

// Registration forms of approved cell events: the coordinator builds and publishes them, students register, the coordinator
// manages the list. Students are always resolved from the login, never from an id the browser sends.

const invalid = (message: string) => new ApprovalError("INVALID", message, 400);
const notFound = (what: string) => new ApprovalError("NOT_FOUND", `${what} not found. It may have been deleted.`, 404);
const forms = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("cellEventForms");
const cellCoordinatorsCollection = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("cellCoordinators");
const registrations = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("cellEventRegistrations");

export interface FormView extends RegistrationForm { state: FormState }
const view = (f: RegistrationForm): FormView => ({ ...f, state: formState(f, istNowKey()) });

/** The one who raised the event, or the cell's Faculty Head, manages its registration. */
async function manager(db: Firestore, user: CellActor, eventId: string): Promise<CellEventRequest> {
  const req = await getCellEvent(db, user, eventId);
  const cell = (await cellsCollection(db, user.collegeId).doc(req.payload.cellId).get()).data() as Cell | undefined;
  if (req.requesterUid !== user.uid && cell?.headUid !== user.uid) throw new ApprovalError("FORBIDDEN", "Only the coordinator who raised the event, or the Faculty Head, manages its registration.", 403);
  return req;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** What this login may do with an event's registrations: see them, mark attendance, run the registration (form, closing), and for which departments' students (null = all). */
export interface RegistrationAccess { see: boolean; mark: boolean; manage: boolean; branches: string[] | null }

/**
 * - the one who raised the event and the forum's Faculty Head: everything, every student;
 * - a department's Faculty Coordinator of the forum: sees and marks attendance of THEIR department's students only - in a
 *   whole-college event, and in a department event of their own department (never another department's event);
 * - the Principal / Vice Principal and an HOD (the event's department; any HOD for a whole-college event): view only.
 */
async function registrationAccess(db: Firestore, user: CellActor, req: CellEventRequest): Promise<RegistrationAccess> {
  const cell = (await cellsCollection(db, user.collegeId).doc(req.payload.cellId).get()).data() as Cell | undefined;
  if (req.requesterUid === user.uid || cell?.headUid === user.uid) return { see: true, mark: true, manage: true, branches: null };
  const mine = (await cellCoordinatorsCollection(db, user.collegeId).where("uid", "==", user.uid).get()).docs
    .map((d) => d.data() as CellCoordinator).filter((c) => c.active && c.cellId === req.payload.cellId && (req.scope === "COLLEGE" || sameName(c.department, req.scope)));
  if (mine.length) return { see: true, mark: true, manage: false, branches: mine.map((c) => c.department) };
  if (user.roles.includes("PRINCIPAL") || user.roles.includes("VICE_PRINCIPAL")) return { see: true, mark: false, manage: false, branches: null };
  if (user.roles.includes("HOD") && (req.scope === "COLLEGE" || (await ownDepartmentsOf(db, user)).includes(req.scope))) return { see: true, mark: false, manage: false, branches: null };
  return { see: false, mark: false, manage: false, branches: null };
}
const inBranches = (branch: string, branches: string[] | null) => !branches || branches.some((b) => sameName(b, branch));

// ── the coordinator's side ───────────────────────────────────────────────────

export async function getForm(db: Firestore, user: CellActor, eventId: string): Promise<FormView | null> {
  await getCellEvent(db, user, eventId); // who may see the event may see its form
  const f = (await forms(db, user.collegeId).doc(eventId).get()).data() as RegistrationForm | undefined;
  return f ? view(f) : null;
}

/** Saves (or changes) the registration form of an APPROVED event. It must close before the event ends. */
export async function saveForm(db: Firestore, user: CellActor, eventId: string, raw: unknown): Promise<FormView> {
  let input;
  try { input = formInputSchema.parse(raw); } catch (err) {
    if (err instanceof ZodError) throw invalid(err.issues[0]?.message ?? "Invalid request");
    throw err;
  }
  const req = await manager(db, user, eventId);
  if (req.status !== "APPROVED") throw invalid("Registration can be set up once the event is approved.");
  if (input.closeAt > req.payload.endAt) throw invalid("Registration must close before the event ends.");
  if (input.fields.some((f) => f.type === "IMAGE" && f.url && !isOwnUploadUrl(f.url, user.collegeId))) throw invalid("Pictures in the form must be uploaded through this form");
  if (input.fields.some((f) => [f.imageUrl, ...(f.optionImages ?? [])].some((u) => u && !isOwnUploadUrl(u, user.collegeId)))) throw invalid("Pictures in the form must be uploaded through this form");
  if (input.headerImageUrl && !isOwnUploadUrl(input.headerImageUrl, user.collegeId)) throw invalid("The header image must be uploaded through this form");
  const ref = forms(db, user.collegeId).doc(eventId);
  const cur = (await ref.get()).data() as RegistrationForm | undefined;
  const p = req.payload;
  if (cur?.slotted && !input.slotted && (await registrations(db, user.collegeId).where("eventId", "==", eventId).get()).docs.some((d) => (d.data() as Registration).slotId)) {
    throw invalid("Slots are already assigned, so the event can't go back to the whole event time. Move the students out of their slots first.");
  }
  const next: RegistrationForm = {
    ...input, eventId, cellId: p.cellId,
    event: { title: p.title, cellName: p.cellName, audience: p.audience, department: p.department, venue: p.venue, startAt: p.startAt, endAt: p.endAt, years: p.years, departments: p.departments, bannerUrl: p.bannerUrl, mode: p.mode, description: p.description },
    ...(cur?.slots ? { slots: cur.slots } : {}),
    closed: cur?.closed ?? false, registeredCount: cur?.registeredCount ?? 0, publishedNotifiedAt: cur?.publishedNotifiedAt ?? "", createdByUid: cur?.createdByUid ?? user.uid, updatedAt: new Date().toISOString(),
  };
  await ref.set(JSON.parse(JSON.stringify(next)));
  // Switching a form with registrations to slots: nobody has a slot yet, so the whole-event class cover is given back.
  if (input.slotted && !cur?.slotted && (cur?.registeredCount ?? 0) > 0) await releaseEventCover(db, user.collegeId, eventId, next.event);
  await writeAuditLogSafe(db, user.collegeId, { action: "CELL_REGISTRATION_FORM_SAVED", performedBy: user.uid, performedByName: user.name, targetId: eventId, details: { title: p.title, publishAt: input.publishAt, closeAt: input.closeAt } });
  if (formState(next, istNowKey()) === "OPEN") await announce(db, user.collegeId, eventId).catch((err) => console.error("[cells announce]", err));
  return view(next);
}

export async function setClosed(db: Firestore, user: CellActor, eventId: string, closed: boolean): Promise<FormView> {
  await manager(db, user, eventId);
  const ref = forms(db, user.collegeId).doc(eventId);
  const cur = (await ref.get()).data() as RegistrationForm | undefined;
  if (!cur) throw notFound("Registration form");
  const next = { ...cur, closed, updatedAt: new Date().toISOString() };
  await ref.set(next);
  return view(next);
}

/** Forms of the events this login raised or whose cell they head: the registration list and the history. */
export async function listMyForms(db: Firestore, user: CellActor): Promise<FormView[]> {
  const headed = (await cellsCollection(db, user.collegeId).where("headUid", "==", user.uid).get()).docs.map((d) => d.id);
  const coordinated = (await cellCoordinatorsCollection(db, user.collegeId).where("uid", "==", user.uid).get()).docs.map((d) => d.data() as CellCoordinator).filter((c) => c.active);
  const coordCells = [...new Set(coordinated.map((c) => c.cellId))];
  const [mine, heads, coord] = await Promise.all([
    forms(db, user.collegeId).where("createdByUid", "==", user.uid).get(),
    headed.length ? forms(db, user.collegeId).where("cellId", "in", headed.slice(0, 30)).get() : Promise.resolve(null),
    coordCells.length ? forms(db, user.collegeId).where("cellId", "in", coordCells.slice(0, 30)).get() : Promise.resolve(null),
  ]);
  const map = new Map<string, RegistrationForm>();
  for (const d of [...mine.docs, ...(heads?.docs ?? [])]) map.set(d.id, d.data() as RegistrationForm);
  // A coordinator also sees the forms of whole-college events of their forums, and of their own department's events.
  for (const d of coord?.docs ?? []) {
    const f = d.data() as RegistrationForm;
    if (f.event.audience !== "DEPARTMENT" || coordinated.some((c) => c.cellId === f.cellId && sameName(c.department, f.event.department ?? ""))) map.set(d.id, f);
  }
  return [...map.values()].map(view).sort((a, b) => b.event.startAt.localeCompare(a.event.startAt));
}

/** Registration forms of the approved events this login may see the registrations of without managing them (HOD, Principal / Vice Principal). */
export async function listOverseenForms(db: Firestore, user: CellActor): Promise<FormView[]> {
  const events = await listCellEvents(db, user, "published");
  const mine = user.roles.includes("PRINCIPAL") || user.roles.includes("VICE_PRINCIPAL") ? null : new Set(await ownDepartmentsOf(db, user));
  const ids = events.filter((e) => !mine || e.scope === "COLLEGE" || mine.has(e.scope)).map((e) => e.id);
  if (ids.length === 0) return [];
  const docs = await db.getAll(...ids.map((id) => forms(db, user.collegeId).doc(id)));
  return docs.filter((d) => d.exists).map((d) => view(d.data() as RegistrationForm)).sort((a, b) => b.event.startAt.localeCompare(a.event.startAt));
}

export async function listRegistrations(db: Firestore, user: CellActor, eventId: string): Promise<{ registrations: Registration[]; canMark: boolean; canManage: boolean; branches: string[] | null; slotted: boolean; slots: EventSlot[] }> {
  const req = await getCellEvent(db, user, eventId);
  const access = await registrationAccess(db, user, req);
  if (!access.see) throw new ApprovalError("FORBIDDEN", "Only the event's coordinators, the Faculty Head, the HOD and the Principal see its registrations.", 403);
  const snap = await registrations(db, user.collegeId).where("eventId", "==", eventId).get();
  const rows = snap.docs.map((d) => d.data() as Registration).filter((r) => inBranches(r.profile.branch, access.branches)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const f = (await forms(db, user.collegeId).doc(eventId).get()).data() as RegistrationForm | undefined;
  return { registrations: rows, canMark: access.mark, canManage: access.manage, branches: access.branches, slotted: !!f?.slotted, slots: f?.slots ?? [] };
}

export interface AttendanceEntry { studentId: string; status: AttendanceStatus | null; remark?: string }
const MAX_ATTENDANCE_ENTRIES = 500;

/**
 * Marks (or clears, status null) the attendance of registered students, from the event's start time onwards - any time after it,
 * so a record can still be completed or corrected once the event is over. Unknown students are ignored.
 */
export async function markAttendance(db: Firestore, user: CellActor, eventId: string, entries: AttendanceEntry[]): Promise<{ saved: number }> {
  const req = await getCellEvent(db, user, eventId);
  const access = await registrationAccess(db, user, req);
  if (!access.mark) throw new ApprovalError("FORBIDDEN", "Only the event's coordinators and the Faculty Head mark its attendance.", 403);
  if (req.status !== "APPROVED") throw invalid("Attendance can be marked once the event is approved.");
  const form = (await forms(db, user.collegeId).doc(eventId).get()).data() as RegistrationForm | undefined;
  const slotted = !!form?.slotted;
  if (!slotted && istNowKey() < req.payload.startAt) throw invalid("Attendance can be marked once the event starts.");
  if (entries.length === 0) throw invalid("Choose a student.");
  if (entries.length > MAX_ATTENDANCE_ENTRIES) throw invalid(`Mark at most ${MAX_ATTENDANCE_ENTRIES} students at a time.`);
  for (const e of entries) if (e.status !== null && !ATTENDANCE_STATUSES.includes(e.status)) throw invalid("Choose Present, Late or Absent.");
  const byStudent = new Map(entries.map((e) => [e.studentId, e]));
  const refs = [...byStudent.keys()].map((id) => registrations(db, user.collegeId).doc(registrationId(eventId, id)));
  const docs = await db.getAll(...refs);
  const at = new Date().toISOString();
  const batch = new ChunkedBatch(db);
  const counts: Record<string, number> = { PRESENT: 0, LATE: 0, ABSENT: 0, CLEARED: 0 };
  let saved = 0;
  for (const d of docs) {
    const cur = d.data() as Registration | undefined;
    if (!cur || cur.eventId !== eventId) continue;
    if (!inBranches(cur.profile.branch, access.branches)) throw new ApprovalError("FORBIDDEN", "You mark attendance of your own department's students only.", 403);
    const e = byStudent.get(cur.studentId) as AttendanceEntry;
    // A slotted event: a student is marked for their own slot, once it has started.
    if (slotted && e.status !== null) {
      const slot = slotOf(form?.slots, cur);
      if (!slot) throw invalid(`Assign a slot to ${cur.profile.name} first.`);
      if (istNowKey() < slot.startAt) throw invalid(`Attendance of ${cur.profile.name} can be marked once their slot starts.`);
    }
    const { checkedInAt: _c, attendance: _a, ...rest } = cur; void _c; void _a;
    const remark = e.remark?.trim().slice(0, 200);
    const next: Registration = e.status === null ? rest
      : { ...rest, ...(e.status !== "ABSENT" ? { checkedInAt: cur.checkedInAt ?? at } : {}), attendance: { status: e.status, markedAt: at, markedByUid: user.uid, markedByName: user.name, ...(remark ? { remark } : {}) } };
    batch.set(d.ref, next);
    counts[e.status ?? "CLEARED"]++; saved++;
  }
  await batch.commit();
  const changes: AttendedChange[] = [];
  for (const d of docs) {
    const cur = d.data() as Registration | undefined;
    const e = cur && byStudent.get(cur.studentId);
    if (cur && e && cur.eventId === eventId) changes.push({ studentId: cur.studentId, section: cur.profile.section, year: Number(cur.profile.year) || 0, attended: e.status === "PRESENT" || e.status === "LATE" });
  }
  await setEventAttended(db, user.collegeId, eventId, req.payload, changes.filter((c) => c.section && c.year));
  if (saved) await writeAuditLogSafe(db, user.collegeId, { action: "CELL_EVENT_ATTENDANCE_MARKED", performedBy: user.uid, performedByName: user.name, targetId: eventId, details: { title: req.payload.title, ...counts } });
  return { saved };
}

// ── slotted events ───────────────────────────────────────────────────────────

const studentsOf = async (db: Firestore, collegeId: string, ids: readonly string[]) => {
  if (ids.length === 0) return new Map<string, StudentRecord>();
  const snaps = await db.getAll(...ids.map((id) => db.collection("colleges").doc(collegeId).collection("students").doc(id)));
  return new Map(snaps.filter((s) => s.exists).map((s) => [s.id, { ...(s.data() as StudentRecord), id: s.id }]));
};
const parallel = async <T>(items: readonly T[], run: (x: T) => Promise<void>, size = 10) => { for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(run)); };
const attendedOf = (r: Registration) => { const s = attendanceOf(r)?.status; return s === "PRESENT" || s === "LATE"; };

/** Gives back the whole-event class cover of every registered student (a form switched to slots: nobody has a slot yet). */
async function releaseEventCover(db: Firestore, collegeId: string, eventId: string, event: { title: string; startAt: string; endAt: string }) {
  const regs = (await registrations(db, collegeId).where("eventId", "==", eventId).get()).docs.map((d) => d.data() as Registration);
  const students = await studentsOf(db, collegeId, regs.map((r) => r.studentId));
  await parallel(regs, async (r) => { const s = students.get(r.studentId); if (s) await setSlotCover(db, collegeId, eventId, event, s, null, false); });
}

async function slottedAccess(db: Firestore, user: CellActor, eventId: string) {
  const req = await getCellEvent(db, user, eventId);
  const access = await registrationAccess(db, user, req);
  if (!access.mark) throw new ApprovalError("FORBIDDEN", "Only the event's coordinators and the Faculty Head divide the students into slots.", 403);
  if (req.status !== "APPROVED") throw invalid("Slots can be set once the event is approved.");
  const ref = forms(db, user.collegeId).doc(eventId);
  const form = (await ref.get()).data() as RegistrationForm | undefined;
  if (!form?.slotted) throw invalid("This event is not set up for slots. Turn on Slots in the registration form settings first.");
  return { req, access, ref, form };
}

/** Saves the slot list of a slotted event. A slot with students can't be removed; a slot whose time changed re-covers its students. */
export async function saveSlots(db: Firestore, user: CellActor, eventId: string, raw: unknown): Promise<EventSlot[]> {
  const { req, ref, form } = await slottedAccess(db, user, eventId);
  let slots: EventSlot[];
  try { slots = cleanSlots(raw, req.payload); } catch (err) { if (err instanceof SlotError) throw invalid(err.message); throw err; }
  const regs = (await registrations(db, user.collegeId).where("eventId", "==", eventId).get()).docs.map((d) => d.data() as Registration);
  const kept = new Set(slots.map((s) => s.id));
  const orphan = (form.slots ?? []).find((s) => !kept.has(s.id) && regs.some((r) => r.slotId === s.id));
  if (orphan) throw invalid(`"${orphan.name}" has students. Move them to another slot before removing it.`);
  const retimed = slots.filter((s) => { const old = form.slots?.find((o) => o.id === s.id); return old && (old.startAt !== s.startAt || old.endAt !== s.endAt); });
  await ref.update({ slots, updatedAt: new Date().toISOString() });
  if (retimed.length) {
    const affected = regs.filter((r) => retimed.some((s) => s.id === r.slotId));
    const students = await studentsOf(db, user.collegeId, affected.map((r) => r.studentId));
    await parallel(affected, async (r) => { const s = students.get(r.studentId); const slot = slots.find((x) => x.id === r.slotId) ?? null; if (s) await setSlotCover(db, user.collegeId, eventId, req.payload, s, slot, attendedOf(r)); });
  }
  await writeAuditLogSafe(db, user.collegeId, { action: "CELL_EVENT_SLOTS_SAVED", performedBy: user.uid, performedByName: user.name, targetId: eventId, details: { title: req.payload.title, slots: slots.length } });
  return slots;
}

/**
 * Puts registered students into a slot (slotId null = out of any slot). Their class cover then spans only that slot; a coordinator
 * of a department assigns that department's students only. The students are told their slot.
 */
export async function assignSlot(db: Firestore, user: CellActor, eventId: string, slotId: string | null, studentIds: readonly string[]): Promise<{ saved: number }> {
  const { req, access, form } = await slottedAccess(db, user, eventId);
  const slot = slotId === null ? null : form.slots?.find((s) => s.id === slotId) ?? null;
  if (slotId !== null && !slot) throw invalid("Choose a slot.");
  const ids = [...new Set(studentIds)];
  if (ids.length === 0) throw invalid("Select the students.");
  if (ids.length > MAX_ATTENDANCE_ENTRIES) throw invalid(`Assign at most ${MAX_ATTENDANCE_ENTRIES} students at a time.`);
  const docs = await db.getAll(...ids.map((id) => registrations(db, user.collegeId).doc(registrationId(eventId, id))));
  const regs = docs.map((d) => d.data() as Registration | undefined).filter((r): r is Registration => !!r && r.eventId === eventId);
  if (regs.some((r) => !inBranches(r.profile.branch, access.branches))) throw new ApprovalError("FORBIDDEN", "You divide your own department's students into slots only.", 403);
  const changed = regs.filter((r) => (r.slotId ?? null) !== slotId);
  const batch = new ChunkedBatch(db);
  const at = new Date().toISOString();
  for (const r of changed) {
    const { slotId: _s, ...rest } = r; void _s;
    batch.set(registrations(db, user.collegeId).doc(r.id), { ...rest, ...(slotId ? { slotId } : {}), updatedAt: r.updatedAt ?? at });
  }
  await batch.commit();
  const students = await studentsOf(db, user.collegeId, changed.map((r) => r.studentId));
  await parallel(changed, async (r) => { const s = students.get(r.studentId); if (s) await setSlotCover(db, user.collegeId, eventId, req.payload, s, slot, attendedOf(r)); });
  if (slot) {
    const text = `${req.payload.title} (${req.payload.cellName}): your slot is ${dmy(slot.startAt.slice(0, 10))}, ${slot.startAt.slice(11)} to ${slot.endAt.slice(11)}.`;
    await parallel(changed, async (r) => { await notify(db, user.collegeId, r.uid, "CELL_EVENT_SLOT", "Your event slot", text, "/student/cells").catch((err) => console.error("[cells slot notify]", err)); });
  }
  if (changed.length) await writeAuditLogSafe(db, user.collegeId, { action: "CELL_EVENT_SLOTS_ASSIGNED", performedBy: user.uid, performedByName: user.name, targetId: eventId, details: { title: req.payload.title, slot: slot?.name ?? "none", students: changed.length } });
  return { saved: changed.length };
}

// ── telling the audience ─────────────────────────────────────────────────────

/** Once per form: tells every student of the audience that registration is open. Safe to call twice. */
export async function announce(db: Firestore, collegeId: string, eventId: string): Promise<number> {
  const ref = forms(db, collegeId).doc(eventId);
  const claimed = await db.runTransaction(async (tx) => {
    const f = (await tx.get(ref)).data() as RegistrationForm | undefined;
    if (!f || f.publishedNotifiedAt || formState(f, istNowKey()) !== "OPEN") return null;
    tx.update(ref, { publishedNotifiedAt: new Date().toISOString() });
    return f;
  });
  if (!claimed) return 0;
  const snap = await db.collection("colleges").doc(collegeId).collection("students").where("status", "==", "REGULAR").get();
  const audience = snap.docs.map((d) => d.data() as StudentRecord & { uid?: string }).filter((s) => s.uid && studentEligible(s, claimed.event));
  const link = "/student/cells";
  const text = `${claimed.event.title} (${claimed.event.cellName}, ${dmy(claimed.event.startAt.slice(0, 10))}) - registration is open until ${dmy(claimed.closeAt.slice(0, 10))} ${claimed.closeAt.slice(11)}.`;
  for (let i = 0; i < audience.length; i += 25) {
    await Promise.all(audience.slice(i, i + 25).map((s) => notify(db, collegeId, s.uid as string, "CELL_REGISTRATION_OPEN", "Registration open", text, link)));
  }
  return audience.length;
}

/** The cron sweep: every form whose opening time has come and whose audience has not been told yet. */
export async function sweepAnnouncements(db: Firestore): Promise<{ forms: number; students: number }> {
  let formsDone = 0, students = 0;
  const now = istNowKey();
  for (const college of (await db.collection("colleges").get()).docs) {
    const due = await forms(db, college.id).where("publishedNotifiedAt", "==", "").get();
    for (const d of due.docs) {
      const f = d.data() as RegistrationForm;
      if (f.publishAt > now) continue;
      const n = await announce(db, college.id, d.id);
      if (n > 0) { formsDone += 1; students += n; }
    }
  }
  return { forms: formsDone, students };
}

// ── the student's side ───────────────────────────────────────────────────────

async function studentOf(db: Firestore, user: CellActor): Promise<StudentRecord & { uid?: string }> {
  const snap = await db.collection("colleges").doc(user.collegeId).collection("students").where("uid", "==", user.uid).limit(1).get();
  if (snap.empty) throw new ApprovalError("NOT_FOUND", "Your login is not linked to a student record yet. Contact your College Office.", 404);
  return { ...(snap.docs[0].data() as StudentRecord), id: snap.docs[0].id };
}

export interface StudentFormView { form: FormView; registered: boolean }

/** Open forms for the events this student is eligible for, with whether they have registered. */
export async function listForStudent(db: Firestore, user: CellActor): Promise<StudentFormView[]> {
  const student = await studentOf(db, user);
  const now = istNowKey();
  const snap = await forms(db, user.collegeId).where("closeAt", ">", now).get();
  const open = snap.docs.map((d) => d.data() as RegistrationForm).filter((f) => formState(f, now) === "OPEN" && studentEligible(student, f.event));
  if (open.length === 0) return [];
  const mine = open.length ? await db.getAll(...open.map((f) => registrations(db, user.collegeId).doc(registrationId(f.eventId, student.id)))) : [];
  return open.map((f, i) => ({ form: view(f), registered: mine[i].exists })).sort((a, b) => a.form.event.startAt.localeCompare(b.form.event.startAt));
}

/** What a student may read about an approved event of their audience: the facts only, never the approval trail. */
export interface StudentEventView { id: string; payload: CellEventPayload; form: FormView | null; registered: boolean }

async function approvedFor(db: Firestore, user: CellActor, student: StudentRecord): Promise<CellEventRequest[]> {
  const scopes = ["COLLEGE", student.department, student.secondaryDepartment].filter((x): x is string => !!x);
  const rows = await store(db).listByScope<CellEventPayload>(user.collegeId, CELL_EVENT_KIND, [...new Set(scopes)], { limit: 200 });
  return rows.filter((r) => r.status === "APPROVED" && studentEligible(student, r.payload));
}

const toStudentView = (r: CellEventRequest, f: RegistrationForm | undefined, registered: boolean): StudentEventView => ({ id: r.id, payload: r.payload, form: f ? view(f) : null, registered });

/** Every approved event open to this student's year and department (past ones too), with its registration form and whether they registered. */
export async function listEventsForStudent(db: Firestore, user: CellActor): Promise<StudentEventView[]> {
  const student = await studentOf(db, user);
  const events = await approvedFor(db, user, student);
  if (events.length === 0) return [];
  const fSnaps = await db.getAll(...events.map((r) => forms(db, user.collegeId).doc(r.id)));
  const withForm = events.filter((_, i) => fSnaps[i].exists);
  const mine = withForm.length ? await db.getAll(...withForm.map((r) => registrations(db, user.collegeId).doc(registrationId(r.id, student.id)))) : [];
  const registered = new Set(withForm.filter((_, i) => mine[i].exists).map((r) => r.id));
  return events.map((r, i) => toStudentView(r, fSnaps[i].data() as RegistrationForm | undefined, registered.has(r.id)))
    .sort((a, b) => b.payload.startAt.localeCompare(a.payload.startAt));
}

export async function studentEventOverview(db: Firestore, user: CellActor, eventId: string): Promise<StudentEventView> {
  const student = await studentOf(db, user);
  const r = (await approvedFor(db, user, student)).find((x) => x.id === eventId);
  if (!r) throw notFound("Event");
  const f = (await forms(db, user.collegeId).doc(eventId).get()).data() as RegistrationForm | undefined;
  const mine = f ? (await registrations(db, user.collegeId).doc(registrationId(eventId, student.id)).get()).exists : false;
  return toStudentView(r, f, mine);
}

export async function studentForm(db: Firestore, user: CellActor, eventId: string) {
  const student = await studentOf(db, user);
  const f = (await forms(db, user.collegeId).doc(eventId).get()).data() as RegistrationForm | undefined;
  if (!f || !studentEligible(student, f.event)) throw notFound("Event");
  const mine = (await registrations(db, user.collegeId).doc(registrationId(eventId, student.id)).get()).data() as Registration | undefined;
  // A student never sees the other slots, only their own.
  const { slots, ...form } = view(f);
  return { form, profile: profileOf(student), registration: mine ?? null, slot: slotOf(slots, mine ?? {}) };
}

/** Registers the student (or updates their answers until registration closes). One registration per student; capacity is held in a transaction. */
export async function submitRegistration(db: Firestore, user: CellActor, eventId: string, rawAnswers: unknown): Promise<Registration> {
  const student = await studentOf(db, user);
  const fRef = forms(db, user.collegeId).doc(eventId);
  const rRef = registrations(db, user.collegeId).doc(registrationId(eventId, student.id));
  const answersIn = rawAnswers && typeof rawAnswers === "object" ? (rawAnswers as Record<string, unknown>) : {};
  const done = await db.runTransaction(async (tx) => {
    const [fs, rs] = await Promise.all([tx.get(fRef), tx.get(rRef)]);
    const f = fs.data() as RegistrationForm | undefined;
    if (!f || !studentEligible(student, f.event)) throw notFound("Event");
    const state = formState(f, istNowKey());
    if (state !== "OPEN") throw invalid(state === "SCHEDULED" ? "Registration has not opened yet." : "Registration is closed.");
    const cur = rs.data() as Registration | undefined;
    if (!cur && f.capacity && f.registeredCount >= f.capacity) throw invalid("This event is full. The last seat was taken while you were filling the form.");
    let answers;
    try { answers = cleanAnswers(f.fields, answersIn); } catch (err) { throw invalid(err instanceof Error ? err.message : "Check your answers."); }
    for (const q of f.fields) {
      const a = answers[q.id];
      if (q.type === "FILE" && typeof a === "string" && !isOwnFormFileUrl(a, user.collegeId, user.uid)) throw invalid(`Upload the file for "${q.label}" again.`);
    }
    const at = new Date().toISOString();
    const row: Registration = {
      id: rRef.id, eventId, studentId: student.id, uid: user.uid, profile: profileOf(student), answers,
      createdAt: cur?.createdAt ?? at, updatedAt: at, ...(cur?.checkedInAt ? { checkedInAt: cur.checkedInAt } : {}), ...(cur?.attendance ? { attendance: cur.attendance } : {}),
    };
    tx.set(rRef, row);
    if (!cur) tx.update(fRef, { registeredCount: f.registeredCount + 1 });
    return { row, event: f.event, created: !cur, slotted: !!f.slotted };
  });
  // A new registration holds the student's class periods during the event (absent until the event attendance says Present).
  if (done.created && !done.slotted) await coverRegistration(db, user.collegeId, eventId, done.event, student);
  return done.row;
}
