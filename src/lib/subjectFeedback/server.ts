import { isProgramme } from "@/lib/programmes/rules";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { canHodEditDepartment, getHodDepartmentScope, type HodDepartmentScope } from "@/lib/departments/scope";
import { canHodEditDepartmentYear, type DepartmentYearRow } from "@/lib/departments/managedBranches";
import { resolveFacultyMemberId } from "@/lib/faculty/resolveFacultyMemberId";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { assignmentSemesterClassifier } from "@/lib/teaching/assignmentSemester";
import { countSectionStudents } from "@/lib/students/sectionRoster";
import { findOwnStudent } from "@/lib/students/ownContext";
import { findCurrentSectionDoc } from "@/lib/students/findCurrentSectionDoc";
import { batchNotify } from "@/lib/notify";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { isFacultyAvailable, type Section, type TeachingAssignment } from "@/types";
import type {
  FeedbackForm, FeedbackFormKind, FeedbackQuestionSet, FeedbackResponse, FeedbackTarget, FeedbackTargetSummary,
} from "@/types/subjectFeedback";
import {
  DEFAULT_QUESTIONS, FeedbackError, addDays, buildResponse, cleanFormSettings, cleanQuestions, cleanSubmission,
  formState, isAnswerable, receiptId, summarize,
} from "./rules";

// Subject feedback - Firestore side. Every rule is re-checked here; the pages only show what this allows.

type Db = Firestore;
const college = (db: Db, c: string) => db.collection("colleges").doc(c);
export const formsCol = (db: Db, c: string) => college(db, c).collection("feedbackForms");
export const responsesCol = (db: Db, c: string) => college(db, c).collection("feedbackResponses");
export const receiptsCol = (db: Db, c: string) => college(db, c).collection("feedbackReceipts");
const settingsRef = (db: Db, c: string) => college(db, c).collection("settings").doc("subjectFeedback");

const LEADER_ROLES = ["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN"];
const QUESTION_ROLES = [...LEADER_ROLES, "ACADEMICS"];

export interface Actor {
  uid: string;
  name: string;
  role: string;
  roles: string[];
  collegeId: string;
  /** The faculty record id (teaching assignments' facultyId); the uid itself when there is none. */
  facultyId: string;
  isLeader: boolean;
  /** Present when the login works as an HOD. */
  hodScope: HodDepartmentScope | null;
}

export async function actorOf(db: Db, s: { uid: string; role: string; roles?: string[]; collegeId: string }): Promise<Actor> {
  const roles = Array.from(new Set([s.role, ...(s.roles ?? [])]));
  const [facultyId, userSnap, hodScope] = await Promise.all([
    resolveFacultyMemberId(db, s.collegeId, s.uid),
    college(db, s.collegeId).collection("users").doc(s.uid).get(),
    roles.includes("HOD") ? getHodDepartmentScope(db, s.collegeId, s.uid, { activeOnly: false }).catch(() => null) : Promise.resolve(null),
  ]);
  return {
    uid: s.uid, role: s.role, roles, collegeId: s.collegeId, facultyId, hodScope,
    name: String((userSnap.data() as { name?: string } | undefined)?.name ?? "Unknown"),
    isLeader: roles.some((r) => LEADER_ROLES.includes(r)),
  };
}

export const today = () => istDateKey();
const nowIso = () => new Date().toISOString();

/**
 * Which (department, year, course) the HOD looks after - year by year, like the HOD dashboard: a 1st-year (shared
 * year) HOD who coordinates branches gets only those branches' 1st year; later years stay with each branch's HOD.
 */
async function hodClassCheck(db: Db, c: string, scope: HodDepartmentScope) {
  const [deptSnap, courseSnap] = await Promise.all([
    college(db, c).collection("departments").get(),
    college(db, c).collection("courses").select("catalogId").get(),
  ]);
  const depts = deptSnap.docs.map((d) => ({ id: d.id, ...d.data() })) as unknown as DepartmentYearRow[];
  const catalogOf = new Map(courseSnap.docs.map((d) => [d.id, String(d.get("catalogId") ?? "") || undefined]));
  return (department: string, year: number, courseId: string) =>
    canHodEditDepartment(scope, department) && canHodEditDepartmentYear(scope, depts, department, Number(year), catalogOf.get(courseId));
}

// ---------- questions ----------

export async function loadQuestionSet(db: Db, c: string): Promise<FeedbackQuestionSet & { isDefault: boolean }> {
  const snap = await settingsRef(db, c).get();
  const d = snap.data() as FeedbackQuestionSet | undefined;
  return d?.questions?.length ? { ...d, isDefault: false } : { questions: DEFAULT_QUESTIONS, version: 0, isDefault: true };
}

export async function saveQuestionSet(db: Db, actor: Actor, raw: Record<string, unknown>) {
  if (!actor.roles.some((r) => QUESTION_ROLES.includes(r))) throw new FeedbackError("Only the Principal, Vice Principal or Academics set the feedback questions.", 403, "FORBIDDEN");
  const questions = cleanQuestions(raw.questions);
  const expected = Number(raw.version ?? 0);
  const ref = settingsRef(db, actor.collegeId);
  const saved = await db.runTransaction(async (tx) => {
    const cur = (await tx.get(ref)).data() as FeedbackQuestionSet | undefined;
    if ((cur?.version ?? 0) !== expected) throw new FeedbackError("Someone else changed the questions. Reload and try again.", 409, "STALE");
    const next: FeedbackQuestionSet = { questions, version: expected + 1, updatedAt: nowIso(), updatedByName: actor.name };
    tx.set(ref, next);
    return next;
  });
  await writeAuditLogSafe(db, actor.collegeId, { action: "SUBJECT_FEEDBACK_QUESTIONS_CHANGED", performedBy: actor.uid, performedByName: actor.name, targetId: "subjectFeedback", details: { count: questions.length } });
  return saved;
}

// ---------- what can be opened ----------

/** Current, section-scoped, teaching (not "non-teaching load") assignments, with their section. */
async function currentAssignments(db: Db, c: string, onlyFacultyId?: string) {
  const base = college(db, c).collection("teachingAssignments");
  const [snap, nonTeaching] = await Promise.all([
    (onlyFacultyId ? base.where("facultyId", "==", onlyFacultyId) : base).get(),
    college(db, c).collection("subjects").where("isNonTeachingLoad", "==", true).select().get(),
  ]);
  const skip = new Set(nonTeaching.docs.map((d) => d.id));
  const status = assignmentSemesterClassifier(db, c);
  const list = snap.docs.map((d) => ({ ...(d.data() as TeachingAssignment), id: d.id }))
    .filter((a) => a.sectionId && !a.isPast && !isProgramme(a as { programme?: unknown }) && !skip.has(a.subjectId) && (a as { subjectType?: string }).subjectType !== "NON_TEACHING");
  const current = (await Promise.all(list.map(async (a) => ((await status(a)) === "CURRENT" ? a : null)))).filter((a): a is typeof list[number] => !!a);
  const facultyIds = [...new Set(current.map((a) => a.facultyId).filter(Boolean))];
  const availableFaculty = new Set<string>();
  for (let i = 0; i < facultyIds.length; i += 100) {
    const fSnaps = await db.getAll(...facultyIds.slice(i, i + 100).map((id) => college(db, c).collection("facultyMembers").doc(id)));
    for (const f of fSnaps) {
      if (f.exists && isFacultyAvailable((f.data() as { status?: string }).status)) availableFaculty.add(f.id);
    }
  }
  const sectionIds = [...new Set(current.map((a) => a.sectionId as string))];
  const sections = new Map<string, Section & { id: string }>();
  for (let i = 0; i < sectionIds.length; i += 100) {
    const snaps = await db.getAll(...sectionIds.slice(i, i + 100).map((id) => college(db, c).collection("sections").doc(id)));
    for (const s of snaps) if (s.exists) sections.set(s.id, { ...(s.data() as Section), id: s.id });
  }
  return current
    .filter((a) => sections.has(a.sectionId as string) && (!a.facultyId || availableFaculty.has(a.facultyId)))
    .map((a) => ({ a, section: sections.get(a.sectionId as string)! }));
}

type Candidate = Awaited<ReturnType<typeof currentAssignments>>[number];

/** The assignments the actor may open a form of this kind for. */
async function allowedCandidates(db: Db, actor: Actor, kind: FeedbackFormKind): Promise<Candidate[]> {
  if (kind === "FACULTY") return currentAssignments(db, actor.collegeId, actor.facultyId);
  if (kind === "HOD") {
    if (!actor.hodScope) throw new FeedbackError("Only an HOD opens a department feedback form.", 403, "FORBIDDEN");
    const [list, mine] = await Promise.all([currentAssignments(db, actor.collegeId), hodClassCheck(db, actor.collegeId, actor.hodScope)]);
    return list.filter((x) => mine(x.section.department, Number(x.section.year), x.section.courseId));
  }
  if (!actor.isLeader) throw new FeedbackError("Only the Principal or Vice Principal opens a college feedback round.", 403, "FORBIDDEN");
  return currentAssignments(db, actor.collegeId);
}

export interface OptionRow {
  assignmentId: string; facultyName: string; subjectId: string; subjectName: string; subjectCode: string;
  sectionId: string; sectionName: string; department: string; courseId: string; courseName: string; year: number;
  /** An open form already covers it. */
  busy: boolean;
}

/** What the actor may open: for HOD / FACULTY each assignment, for COLLEGE the same rows (the page filters them). */
export async function openOptions(db: Db, actor: Actor, kind: FeedbackFormKind): Promise<OptionRow[]> {
  const [cands, busy] = await Promise.all([allowedCandidates(db, actor, kind), busyAssignments(db, actor.collegeId)]);
  return cands.map(({ a, section }) => ({
    assignmentId: a.id, facultyName: a.facultyName ?? "", subjectId: a.subjectId, subjectName: a.subjectName ?? "", subjectCode: (a as { subjectCode?: string }).subjectCode ?? "",
    sectionId: section.id, sectionName: section.name, department: section.department, courseId: section.courseId, courseName: section.courseName ?? "",
    year: Number(section.year), busy: busy.has(a.id),
  })).sort((x, y) => x.department.localeCompare(y.department) || x.year - y.year || x.subjectName.localeCompare(y.subjectName) || x.sectionName.localeCompare(y.sectionName));
}

/** Assignment ids an open (not yet past its close date) form already covers. */
async function busyAssignments(db: Db, c: string): Promise<Set<string>> {
  const t = today();
  const snap = await formsCol(db, c).where("status", "==", "OPEN").get();
  const out = new Set<string>();
  for (const d of snap.docs) {
    const f = d.data() as FeedbackForm;
    if (f.closesOn >= t) for (const x of f.targets) out.add(x.assignmentId);
  }
  return out;
}

// ---------- open / close ----------

export async function openForm(db: Db, actor: Actor, raw: Record<string, unknown>): Promise<FeedbackForm> {
  const kind = String(raw.kind ?? "") as FeedbackFormKind;
  if (!["HOD", "FACULTY", "COLLEGE"].includes(kind)) throw new FeedbackError("Select who is opening the form.");
  const t = today();
  const settings = cleanFormSettings(raw, t);
  const cands = await allowedCandidates(db, actor, kind);
  const byId = new Map(cands.map((x) => [x.a.id, x]));

  let chosen: Candidate[];
  if (kind === "COLLEGE") {
    const pick = (k: string) => (Array.isArray(raw[k]) ? (raw[k] as unknown[]).map(String) : []);
    const courses = pick("courseIds"), years = pick("years").map(Number), depts = pick("departments");
    chosen = cands.filter(({ section }) => (!courses.length || courses.includes(section.courseId)) && (!years.length || years.includes(Number(section.year))) && (!depts.length || depts.includes(section.department)));
  } else {
    const ids = Array.isArray(raw.assignmentIds) ? [...new Set((raw.assignmentIds as unknown[]).map(String))] : [];
    if (ids.length === 0) throw new FeedbackError("Select at least one subject and section.");
    const bad = ids.filter((id) => !byId.has(id));
    if (bad.length) throw new FeedbackError(kind === "FACULTY" ? "You can open feedback only for subjects you teach now." : "You can open feedback only for your department's subjects taught now.", 403, "FORBIDDEN");
    chosen = ids.map((id) => byId.get(id)!);
  }
  if (chosen.length === 0) throw new FeedbackError("No subjects taught now match the choices.");

  const busy = await busyAssignments(db, actor.collegeId);
  const clash = chosen.filter((x) => busy.has(x.a.id));
  if (clash.length && kind !== "COLLEGE") {
    throw new FeedbackError(`A feedback form is already open for ${clash.slice(0, 3).map((x) => `${x.a.subjectName} (${x.section.name})`).join(", ")}${clash.length > 3 ? ` and ${clash.length - 3} more` : ""}. Close it first or wait until it ends.`, 409, "ALREADY_OPEN");
  }
  // A college round simply leaves out what is already being asked.
  chosen = chosen.filter((x) => !busy.has(x.a.id));
  if (chosen.length === 0) throw new FeedbackError("Every matching subject already has an open feedback form.", 409, "ALREADY_OPEN");

  const strengths = new Map<string, Promise<number>>();
  const strengthOf = (s: Section & { id: string }) => {
    if (!strengths.has(s.id)) strengths.set(s.id, countSectionStudents(college(db, actor.collegeId), { department: s.department, sectionName: s.name, year: s.year, courseId: s.courseId }).catch(() => 0));
    return strengths.get(s.id)!;
  };
  const targets: FeedbackTarget[] = await Promise.all(chosen.map(async ({ a, section }) => ({
    assignmentId: a.id, facultyId: a.facultyId, facultyName: a.facultyName ?? "",
    subjectId: a.subjectId, subjectName: a.subjectName ?? "", subjectCode: (a as { subjectCode?: string }).subjectCode ?? "",
    sectionId: section.id, sectionName: section.name, department: section.department, courseId: section.courseId,
    year: Number(section.year), strength: await strengthOf(section),
    ...(section.courseName ? { courseName: section.courseName } : {}),
    ...(a.timetableSemester ? { semester: Number(a.timetableSemester) } : {}),
  })));
  const { questions } = await loadQuestionSet(db, actor.collegeId);
  const ref = formsCol(db, actor.collegeId).doc();
  const now = nowIso();
  const form: FeedbackForm = {
    id: ref.id, kind, ...settings, questions, targets,
    sectionIds: [...new Set(targets.map((x) => x.sectionId))],
    facultyIds: [...new Set(targets.map((x) => x.facultyId))],
    departments: [...new Set(targets.map((x) => x.department))],
    status: "OPEN", responded: {},
    openedBy: { uid: actor.uid, name: actor.name, role: kind === "COLLEGE" ? "PRINCIPAL" : kind },
    academicYear: await resolveCollegeAcademicYear(db, actor.collegeId).catch(() => ""),
    history: [{ at: now, byUid: actor.uid, byName: actor.name, action: "OPENED" }],
    createdAt: now, updatedAt: now,
  };
  await ref.set(form);
  await writeAuditLogSafe(db, actor.collegeId, { action: "SUBJECT_FEEDBACK_OPENED", performedBy: actor.uid, performedByName: actor.name, targetId: ref.id, details: { kind, anonymous: form.anonymous, subjects: targets.length, opensOn: form.opensOn, closesOn: form.closesOn } });
  await notifyOpened(db, actor, form).catch((e) => console.error("[subjectFeedback] notify", e));
  return form;
}

/** The students of the form's sections, and the faculty (when someone else opened it). */
async function notifyOpened(db: Db, actor: Actor, form: FeedbackForm) {
  const c = college(db, actor.collegeId);
  const when = form.opensOn === today() ? `until ${dmyOf(form.closesOn)}` : `from ${dmyOf(form.opensOn)} to ${dmyOf(form.closesOn)}`;
  const studentUids = new Set<string>();
  const seen = new Set<string>();
  for (const x of form.targets) {
    if (seen.has(x.sectionId)) continue;
    seen.add(x.sectionId);
    for (const field of ["department", "secondaryDepartment"]) {
      const s = await c.collection("students").where(field, "==", x.department).where("section", "==", x.sectionName).where("courseId", "==", x.courseId).where("year", "==", x.year).select("uid", "status").get();
      for (const d of s.docs) { const v = d.data() as { uid?: string; status?: string }; if (v.uid && (v.status ?? "REGULAR") === "REGULAR") studentUids.add(v.uid); }
    }
  }
  await batchNotify(db, actor.collegeId, [...studentUids], "SUBJECT_FEEDBACK_OPEN", "Feedback on your subjects", `${form.title}: give your feedback on your subjects and faculty ${when}.${form.anonymous ? " It is anonymous - your name is not shown." : ""}`, "/student/feedback");
  if (form.kind !== "FACULTY") {
    const facSnaps = await db.getAll(...form.facultyIds.map((id) => c.collection("facultyMembers").doc(id)));
    const facUids = facSnaps.map((s) => (s.data() as { userUid?: string } | undefined)?.userUid).filter((u): u is string => !!u && u !== actor.uid);
    await batchNotify(db, actor.collegeId, facUids, "SUBJECT_FEEDBACK_OPEN", "Student feedback opened", `${actor.name} opened "${form.title}" for your subjects (${form.anonymous ? "anonymous" : "named"}), ${when}.`, "/panel/feedback");
  }
}

const dmyOf = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

export async function changeForm(db: Db, actor: Actor, formId: string, raw: Record<string, unknown>): Promise<FeedbackForm> {
  const action = String(raw.action ?? "");
  const ref = formsCol(db, actor.collegeId).doc(formId);
  const out = await db.runTransaction(async (tx) => {
    const f = (await tx.get(ref)).data() as FeedbackForm | undefined;
    if (!f) throw new FeedbackError("Feedback form not found. It may have been deleted.", 404, "NOT_FOUND");
    if (f.openedBy.uid !== actor.uid && !actor.isLeader) throw new FeedbackError("Only the person who opened this form, or the Principal, can change it.", 403, "FORBIDDEN");
    if (formState(f, today()) === "CLOSED") throw new FeedbackError("This form has already closed.", 409, "CLOSED");
    const now = nowIso();
    let next: FeedbackForm;
    if (action === "CLOSE") {
      next = { ...f, status: "CLOSED", updatedAt: now, history: [...f.history, { at: now, byUid: actor.uid, byName: actor.name, action: "CLOSED" }] };
    } else if (action === "EXTEND") {
      const closesOn = String(raw.closesOn ?? "");
      if (!/^\d{4}-\d{2}-\d{2}$/.test(closesOn) || closesOn <= f.closesOn) throw new FeedbackError("Select a later close date.");
      if (closesOn > addDays(f.opensOn, 59)) throw new FeedbackError("A form can run for at most 60 days.");
      next = { ...f, closesOn, updatedAt: now, history: [...f.history, { at: now, byUid: actor.uid, byName: actor.name, action: "EXTENDED", note: closesOn }] };
    } else throw new FeedbackError("Unknown action.");
    tx.set(ref, next);
    return next;
  });
  await writeAuditLogSafe(db, actor.collegeId, { action: `SUBJECT_FEEDBACK_${action === "CLOSE" ? "CLOSED" : "EXTENDED"}`, performedBy: actor.uid, performedByName: actor.name, targetId: formId, details: action === "EXTEND" ? { closesOn: out.closesOn } : {} });
  return out;
}

// ---------- lists for staff ----------

/** Forms the actor may see: faculty - covering them; HOD - their departments; Principal / VP - all. */
export async function formsFor(db: Db, actor: Actor, view: "mine" | "department" | "college"): Promise<FeedbackForm[]> {
  const col = formsCol(db, actor.collegeId);
  let docs: FeedbackForm[];
  if (view === "college") {
    if (!actor.isLeader) throw new FeedbackError("You do not have access to this.", 403, "FORBIDDEN");
    docs = (await col.orderBy("createdAt", "desc").limit(300).get()).docs.map((d) => d.data() as FeedbackForm);
  } else if (view === "department") {
    if (!actor.hodScope) throw new FeedbackError("You do not have access to this.", 403, "FORBIDDEN");
    const [snap, mine] = await Promise.all([col.orderBy("createdAt", "desc").limit(500).get(), hodClassCheck(db, actor.collegeId, actor.hodScope)]);
    docs = snap.docs.map((d) => d.data() as FeedbackForm).filter((f) => f.targets.some((x) => mine(x.department, x.year, x.courseId)));
  } else {
    const [byFaculty, byOpener] = await Promise.all([
      col.where("facultyIds", "array-contains", actor.facultyId).get(),
      col.where("openedBy.uid", "==", actor.uid).get(),
    ]);
    docs = Array.from(new Map([...byFaculty.docs, ...byOpener.docs].map((d) => [d.id, d.data() as FeedbackForm])).values());
  }
  return docs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

type HodCheck = Awaited<ReturnType<typeof hodClassCheck>>;

/** Which of a form's targets the actor may see results for. */
function visibleTargets(actor: Actor, form: FeedbackForm, view: "mine" | "department" | "college", hodCheck: HodCheck | null): FeedbackTarget[] {
  if (view === "college" && actor.isLeader) return form.targets;
  if (view === "department" && hodCheck) return form.targets.filter((x) => hodCheck(x.department, x.year, x.courseId));
  return form.targets.filter((x) => x.facultyId === actor.facultyId);
}

/** Results for the forms the actor may see (one form when `formId` is given). Names only on named forms. */
export async function resultsFor(db: Db, actor: Actor, view: "mine" | "department" | "college", formId?: string | null): Promise<FeedbackTargetSummary[]> {
  let forms: FeedbackForm[];
  if (formId) {
    const f = (await formsCol(db, actor.collegeId).doc(formId).get()).data() as FeedbackForm | undefined;
    if (!f) throw new FeedbackError("Feedback form not found. It may have been deleted.", 404, "NOT_FOUND");
    forms = [f];
  } else forms = await formsFor(db, actor, view);
  const t = today();
  const hodCheck = view === "department" && actor.hodScope ? await hodClassCheck(db, actor.collegeId, actor.hodScope) : null;
  const out: FeedbackTargetSummary[] = [];
  for (const f of forms) {
    const targets = visibleTargets(actor, f, view, hodCheck);
    if (!targets.length) continue;
    const ids = new Set(targets.map((x) => x.assignmentId));
    const snap = await responsesCol(db, actor.collegeId).where("formId", "==", f.id).get();
    const responses = snap.docs.map((d) => d.data() as FeedbackResponse).filter((r) => ids.has(r.assignmentId));
    for (const x of targets) out.push(summarize(f, x, responses, t));
  }
  if (formId && out.length === 0) throw new FeedbackError("Feedback form not found. It may have been deleted.", 404, "NOT_FOUND");
  return out;
}

// ---------- students ----------

export interface StudentFormView {
  formId: string; title: string; anonymous: boolean; closesOn: string; questions: FeedbackForm["questions"];
  subjects: { assignmentId: string; subjectName: string; subjectCode: string; facultyName: string; submitted: boolean }[];
}

async function ownSection(db: Db, c: string, uid: string) {
  const own = await findOwnStudent(db, c, uid);
  if (!own.ok) throw new FeedbackError("Your student record is not linked to this login. Contact the College Office.", 403, "FORBIDDEN");
  const sec = await findCurrentSectionDoc(db, c, own.student);
  return { student: own.student, sectionId: sec?.id ?? null };
}

/** The open forms for the student's own section, each subject marked submitted or not. */
export async function studentForms(db: Db, c: string, uid: string): Promise<StudentFormView[]> {
  const { student, sectionId } = await ownSection(db, c, uid);
  if (!sectionId || (student.status ?? "REGULAR") !== "REGULAR") return [];
  const t = today();
  // array-contains alone (no composite index); open / dates filtered here.
  const snap = await formsCol(db, c).where("sectionIds", "array-contains", sectionId).get();
  const forms = snap.docs.map((d) => d.data() as FeedbackForm).filter((f) => isAnswerable(f, t));
  const out: StudentFormView[] = [];
  for (const f of forms) {
    const mine = f.targets.filter((x) => x.sectionId === sectionId);
    const receipts = mine.length ? await db.getAll(...mine.map((x) => receiptsCol(db, c).doc(receiptId(f.id, x.assignmentId, student.id)))) : [];
    out.push({
      formId: f.id, title: f.title, anonymous: f.anonymous, closesOn: f.closesOn, questions: f.questions,
      subjects: mine.map((x, i) => ({ assignmentId: x.assignmentId, subjectName: x.subjectName, subjectCode: x.subjectCode, facultyName: x.facultyName, submitted: receipts[i]?.exists ?? false })),
    });
  }
  return out.sort((a, b) => a.closesOn.localeCompare(b.closesOn));
}

/** One subject's answers: receipt + response + count in ONE transaction, so a second submit is refused. */
export async function submitFeedback(db: Db, c: string, uid: string, raw: Record<string, unknown>) {
  const { student, sectionId } = await ownSection(db, c, uid);
  if ((student.status ?? "REGULAR") !== "REGULAR") throw new FeedbackError("Only regular students give feedback.", 403, "FORBIDDEN");
  const formId = String(raw.formId ?? ""), assignmentId = String(raw.assignmentId ?? "");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(formId) || !/^[A-Za-z0-9_-]{1,128}$/.test(assignmentId)) throw new FeedbackError("Select the subject.");
  const t = today();
  const formRef = formsCol(db, c).doc(formId);
  await db.runTransaction(async (tx) => {
    const f = (await tx.get(formRef)).data() as FeedbackForm | undefined;
    if (!f) throw new FeedbackError("Feedback form not found. It may have been deleted.", 404, "NOT_FOUND");
    if (!isAnswerable(f, t)) throw new FeedbackError("This feedback form is not open.", 409, "CLOSED");
    const target = f.targets.find((x) => x.assignmentId === assignmentId);
    if (!target || !sectionId || target.sectionId !== sectionId) throw new FeedbackError("This subject is not one of your section's.", 403, "FORBIDDEN");
    const answers = cleanSubmission(raw, f.questions);
    const rRef = receiptsCol(db, c).doc(receiptId(f.id, assignmentId, student.id));
    if ((await tx.get(rRef)).exists) throw new FeedbackError("You have already given feedback for this subject.", 409, "ALREADY_SUBMITTED");
    // The receipt carries no answers; the response carries no student for an anonymous form.
    tx.create(rRef, { formId: f.id, assignmentId, studentId: student.id, at: nowIso() });
    tx.create(responsesCol(db, c).doc(), buildResponse(f, target, answers, { id: student.id, rollNumber: student.rollNumber ?? "", name: student.name ?? "" }, t));
    tx.update(formRef, { [`responded.${assignmentId}`]: FieldValue.increment(1) });
  });
  return { ok: true };
}
