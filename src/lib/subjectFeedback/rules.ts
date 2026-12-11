// Subject feedback - pure rules (no I/O; "today" is always passed in, IST YYYY-MM-DD). Server code: server.ts.
import type {
  FeedbackForm, FeedbackQuestion, FeedbackResponse, FeedbackTarget, FeedbackTargetSummary,
} from "@/types/subjectFeedback";

export class FeedbackError extends Error {
  constructor(message: string, public readonly status = 400, public readonly code = "INVALID") {
    super(message);
  }
}

/** An anonymous result is shown only once this many students answered - with 1-2 a faculty member could guess who. */
export const MIN_ANONYMOUS_RESPONSES = 5;
export const MAX_QUESTIONS = 20;
export const MAX_COMMENT = 500;
/** A form runs for at most this many days. */
export const MAX_OPEN_DAYS = 60;

export const DEFAULT_QUESTIONS: FeedbackQuestion[] = [
  { id: "q1", text: "Explains the concepts clearly" },
  { id: "q2", text: "Comes to class prepared and on time" },
  { id: "q3", text: "Completes the syllabus as planned" },
  { id: "q4", text: "Encourages questions and answers doubts" },
  { id: "q5", text: "Uses examples, applications and teaching aids well" },
  { id: "q6", text: "Is fair in evaluation and gives feedback on work" },
  { id: "q7", text: "Is available and approachable outside class" },
  { id: "q8", text: "Overall, how would you rate this faculty member for this subject?" },
];

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The college's question set: 1-20 questions of 5-200 characters; ids kept for existing ones, new ones numbered. */
export function cleanQuestions(raw: unknown): FeedbackQuestion[] {
  if (!Array.isArray(raw)) throw new FeedbackError("Add the feedback questions.");
  const rows = (raw as { id?: unknown; text?: unknown }[])
    .map((q) => ({ id: typeof q?.id === "string" && /^q\d{1,3}$/.test(q.id) ? q.id : "", text: String(q?.text ?? "").trim().replace(/\s+/g, " ") }))
    .filter((q) => q.text);
  // Existing ids are kept (a question's results stay linked); a new or repeated id gets the next free number.
  const used = new Set<string>();
  for (const q of rows) { if (q.id && !used.has(q.id)) used.add(q.id); else q.id = ""; }
  let n = 1;
  const out: FeedbackQuestion[] = rows.map((q) => {
    if (q.text.length < 5 || q.text.length > 200) throw new FeedbackError("Each question must be 5 to 200 characters.");
    if (!q.id) { while (used.has(`q${n}`)) n++; q.id = `q${n}`; used.add(q.id); }
    return { id: q.id, text: q.text };
  });
  if (out.length === 0) throw new FeedbackError("Add at least one question.");
  if (out.length > MAX_QUESTIONS) throw new FeedbackError(`At most ${MAX_QUESTIONS} questions.`);
  if (new Set(out.map((q) => q.text.toLowerCase())).size !== out.length) throw new FeedbackError("The same question is listed twice.");
  return out;
}

export interface FormSettingsInput { title: string; anonymous: boolean; opensOn: string; closesOn: string }

/** Title, Named / Anonymous and the dates: opens today or later (within 30 days), runs 1-60 days. */
export function cleanFormSettings(raw: Record<string, unknown>, today: string): FormSettingsInput {
  const title = String(raw.title ?? "").trim().replace(/\s+/g, " ");
  if (title.length < 3 || title.length > 120) throw new FeedbackError("Enter a title of 3 to 120 characters.");
  if (typeof raw.anonymous !== "boolean") throw new FeedbackError("Select Named or Anonymous.");
  const opensOn = String(raw.opensOn ?? "") || today;
  const closesOn = String(raw.closesOn ?? "");
  if (!DATE.test(opensOn) || !DATE.test(closesOn)) throw new FeedbackError("Select the open and close dates.");
  if (opensOn < today) throw new FeedbackError("The open date can't be in the past.");
  if (daysBetween(today, opensOn) > 30) throw new FeedbackError("A form can be opened up to 30 days ahead.");
  if (closesOn < opensOn) throw new FeedbackError("The close date can't be before the open date.");
  if (daysBetween(opensOn, closesOn) + 1 > MAX_OPEN_DAYS) throw new FeedbackError(`A form can run for at most ${MAX_OPEN_DAYS} days.`);
  return { title, anonymous: raw.anonymous, opensOn, closesOn };
}

/** Students can answer today: open, between its dates. */
export const isAnswerable = (f: Pick<FeedbackForm, "status" | "opensOn" | "closesOn">, today: string) =>
  f.status === "OPEN" && f.opensOn <= today && today <= f.closesOn;

/** A form's state for display: UPCOMING / OPEN / CLOSED (closed by hand or past its close date). */
export function formState(f: Pick<FeedbackForm, "status" | "opensOn" | "closesOn">, today: string): "UPCOMING" | "OPEN" | "CLOSED" {
  if (f.status === "CLOSED" || today > f.closesOn) return "CLOSED";
  return today < f.opensOn ? "UPCOMING" : "OPEN";
}

/** A student's answers: every question rated 1-5 (whole numbers), comment optional (<= 500). */
export function cleanSubmission(raw: Record<string, unknown>, questions: FeedbackQuestion[]): { ratings: Record<string, number>; comment: string | null } {
  const given = (raw.ratings && typeof raw.ratings === "object" ? raw.ratings : {}) as Record<string, unknown>;
  const ratings: Record<string, number> = {};
  for (const q of questions) {
    const v = Number(given[q.id]);
    if (!Number.isInteger(v) || v < 1 || v > 5) throw new FeedbackError("Rate every question from 1 to 5.");
    ratings[q.id] = v;
  }
  const comment = String(raw.comment ?? "").trim();
  if (comment.length > MAX_COMMENT) throw new FeedbackError(`Keep the comment to ${MAX_COMMENT} characters.`);
  return { ratings, comment: comment || null };
}

/** The stored response - an anonymous one carries nothing that identifies the student, and the day only. */
export function buildResponse(
  form: Pick<FeedbackForm, "id" | "anonymous">,
  target: Pick<FeedbackTarget, "assignmentId" | "facultyId" | "sectionId">,
  answers: { ratings: Record<string, number>; comment: string | null },
  student: { id: string; rollNumber: string; name: string },
  today: string,
): FeedbackResponse {
  const base: FeedbackResponse = {
    formId: form.id, assignmentId: target.assignmentId, facultyId: target.facultyId, sectionId: target.sectionId,
    ratings: answers.ratings, comment: answers.comment, day: today,
  };
  return form.anonymous ? base : { ...base, student: { id: student.id, rollNumber: student.rollNumber, name: student.name } };
}

export const receiptId = (formId: string, assignmentId: string, studentId: string) => `${formId}__${assignmentId}__${studentId}`;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The figures for one form + target. Anonymous with fewer than MIN_ANONYMOUS_RESPONSES: counts only. */
export function summarize(form: FeedbackForm, target: FeedbackTarget, responses: FeedbackResponse[], today: string): FeedbackTargetSummary {
  const mine = responses.filter((r) => r.formId === form.id && r.assignmentId === target.assignmentId);
  const visible = !form.anonymous || mine.length >= MIN_ANONYMOUS_RESPONSES;
  const state = formState(form, today);
  const head = {
    formId: form.id, formTitle: form.title, kind: form.kind, anonymous: form.anonymous,
    status: state === "CLOSED" ? "CLOSED" as const : "OPEN" as const, opensOn: form.opensOn, closesOn: form.closesOn,
    target, responses: mine.length, visible,
  };
  if (!visible || mine.length === 0) {
    return { ...head, overall: null, questions: form.questions.map((q) => ({ id: q.id, text: q.text, average: null, spread: [0, 0, 0, 0, 0] })), comments: [] };
  }
  const questions = form.questions.map((q) => {
    const vals = mine.map((r) => r.ratings[q.id]).filter((v): v is number => typeof v === "number");
    const spread = [0, 0, 0, 0, 0];
    for (const v of vals) if (v >= 1 && v <= 5) spread[v - 1]++;
    return { id: q.id, text: q.text, average: vals.length ? round2(vals.reduce((a, b) => a + b, 0) / vals.length) : null, spread };
  });
  const avgs = questions.map((q) => q.average).filter((v): v is number => v != null);
  const overall = avgs.length ? round2(avgs.reduce((a, b) => a + b, 0) / avgs.length) : null;
  const comments = mine.filter((r) => r.comment).map((r) => ({ text: r.comment as string, ...(form.anonymous ? {} : { student: r.student ? { rollNumber: r.student.rollNumber, name: r.student.name } : null }) }));
  const rows = form.anonymous ? undefined : mine.filter((r) => r.student).map((r) => {
    const vs = Object.values(r.ratings);
    return { rollNumber: r.student!.rollNumber, name: r.student!.name, ratings: r.ratings, average: vs.length ? round2(vs.reduce((a, b) => a + b, 0) / vs.length) : 0 };
  }).sort((a, b) => a.rollNumber.localeCompare(b.rollNumber));
  return { ...head, overall, questions, comments, ...(rows ? { rows } : {}) };
}
