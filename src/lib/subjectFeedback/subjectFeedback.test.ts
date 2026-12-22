import { beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import type { HodDepartmentScope } from "@/lib/departments/scope";
import type { FeedbackForm, FeedbackResponse } from "@/types/subjectFeedback";
import {
  DEFAULT_QUESTIONS, MIN_ANONYMOUS_RESPONSES, buildResponse, cleanFormSettings, cleanQuestions, cleanSubmission, summarize,
} from "./rules";

vi.mock("@/lib/notify", () => ({ batchNotify: async () => undefined, notify: async () => undefined }));
vi.mock("@/lib/attendance/istTime", async (orig) => ({ ...(await orig<object>()), istDateKey: () => "2026-12-11" }));

const TODAY = "2026-12-11";

describe("rules", () => {
  it("questions: kept ids, new ones numbered, length and repeats checked", () => {
    expect(cleanQuestions([{ id: "q2", text: "Explains clearly" }, { text: "Comes on time" }])).toEqual([{ id: "q2", text: "Explains clearly" }, { id: "q1", text: "Comes on time" }]);
    expect(() => cleanQuestions([])).toThrow();
    expect(() => cleanQuestions([{ text: "abc" }])).toThrow(/5 to 200/);
    expect(() => cleanQuestions([{ text: "Same question" }, { text: "same question" }])).toThrow(/twice/);
  });
  it("form settings: title, named / anonymous, dates", () => {
    expect(cleanFormSettings({ title: "Mid 1 feedback", anonymous: true, closesOn: "2026-12-20" }, TODAY)).toEqual({ title: "Mid 1 feedback", anonymous: true, opensOn: TODAY, closesOn: "2026-12-20" });
    expect(() => cleanFormSettings({ title: "Mid 1", anonymous: "yes", closesOn: "2026-12-20" }, TODAY)).toThrow(/Named or Anonymous/);
    expect(() => cleanFormSettings({ title: "Mid 1", anonymous: true, opensOn: "2026-12-01", closesOn: "2026-12-20" }, TODAY)).toThrow(/past/);
    expect(() => cleanFormSettings({ title: "Mid 1", anonymous: true, closesOn: "2027-03-01" }, TODAY)).toThrow(/60 days/);
  });
  it("submission: every question 1-5, comment optional", () => {
    const qs = DEFAULT_QUESTIONS.slice(0, 2);
    expect(cleanSubmission({ ratings: { q1: 5, q2: 3 }, comment: " good " }, qs)).toEqual({ ratings: { q1: 5, q2: 3 }, comment: "good" });
    expect(() => cleanSubmission({ ratings: { q1: 5 } }, qs)).toThrow(/every question/);
    expect(() => cleanSubmission({ ratings: { q1: 6, q2: 3 } }, qs)).toThrow();
    expect(() => cleanSubmission({ ratings: { q1: 2.5, q2: 3 } }, qs)).toThrow();
  });
  it("an anonymous response carries no student; a named one does", () => {
    const t = { assignmentId: "a1", facultyId: "f1", sectionId: "s1" };
    const st = { id: "st1", rollNumber: "R1", name: "Anjali" };
    const anon = buildResponse({ id: "F", anonymous: true }, t, { ratings: { q1: 4 }, comment: null }, st, TODAY);
    expect(JSON.stringify(anon)).not.toMatch(/st1|R1|Anjali/);
    expect(anon.day).toBe(TODAY);
    expect(buildResponse({ id: "F", anonymous: false }, t, { ratings: { q1: 4 }, comment: null }, st, TODAY).student).toEqual(st);
  });
  it("summary: averages and spread; anonymous hidden below the minimum", () => {
    const form = { id: "F", kind: "HOD", title: "T", anonymous: true, questions: DEFAULT_QUESTIONS.slice(0, 2), status: "OPEN", opensOn: TODAY, closesOn: "2026-12-20" } as unknown as FeedbackForm;
    const target = { assignmentId: "a1" } as FeedbackForm["targets"][number];
    const r = (q1: number, q2: number): FeedbackResponse => ({ formId: "F", assignmentId: "a1", facultyId: "f", sectionId: "s", ratings: { q1, q2 }, comment: "ok", day: TODAY });
    const few = summarize(form, target, [r(5, 4), r(3, 4)], TODAY);
    expect(few.visible).toBe(false);
    expect(few.overall).toBeNull();
    expect(few.comments).toEqual([]);
    const many = summarize(form, target, Array.from({ length: MIN_ANONYMOUS_RESPONSES }, (_, i) => r(i % 2 ? 5 : 3, 4)), TODAY);
    expect(many.visible).toBe(true);
    expect(many.questions[0]).toMatchObject({ average: 3.8, spread: [0, 0, 3, 0, 2] });
    expect(many.overall).toBe(3.9);
    expect(many.comments[0]).toEqual({ text: "ok" });
  });
});

describe("flow", () => {
  let fake: FakeFirestore;
  const C = "c1";
  const scopeOf = (dept: string) => ({ departmentName: dept, departmentId: null, ownDepartmentNames: [dept], ownDepartmentIds: [], childDepartmentNames: [], childDepartmentIds: [], managedDepartmentNames: [] }) as unknown as HodDepartmentScope;
  const actor = (o: Partial<import("./server").Actor>) => ({ uid: "u", name: "Someone", role: "PANEL_MEMBER", roles: ["PANEL_MEMBER"], collegeId: C, facultyId: "x", isLeader: false, hodScope: null, ...o });

  beforeEach(async () => {
    fake = new FakeFirestore({ latencyMs: 0 });
    const col = asFirestore(fake).collection("colleges").doc(C);
    for (const [id, name] of [["sA", "CSE-A"], ["sB", "CSE-B"]]) await col.collection("sections").doc(id).set({ name, department: "CSE", year: 2, courseId: "btech", courseName: "B.Tech" });
    await col.collection("sections").doc("sE").set({ name: "ECE-A", department: "ECE", year: 2, courseId: "btech", courseName: "B.Tech" });
    await col.collection("teachingAssignments").doc("tA").set({ facultyId: "f1", facultyName: "Ravi", subjectId: "py", subjectName: "Python", sectionId: "sA", courseId: "btech", year: 2 });
    await col.collection("teachingAssignments").doc("tB").set({ facultyId: "f1", facultyName: "Ravi", subjectId: "py", subjectName: "Python", sectionId: "sB", courseId: "btech", year: 2 });
    await col.collection("teachingAssignments").doc("tE").set({ facultyId: "f2", facultyName: "Sita", subjectId: "em", subjectName: "EM", sectionId: "sE", courseId: "btech", year: 2 });
    for (const id of ["f1", "f2"]) await col.collection("facultyMembers").doc(id).set({ status: "ACTIVE" });
    for (let i = 1; i <= 6; i++) await col.collection("students").doc(`st${i}`).set({ uid: `su${i}`, name: `Student ${i}`, rollNumber: `R${i}`, department: "CSE", section: "CSE-A", year: 2, courseId: "btech", status: "REGULAR" });
    await col.collection("students").doc("stE").set({ uid: "suE", name: "E", rollNumber: "RE", department: "ECE", section: "ECE-A", year: 2, courseId: "btech", status: "REGULAR" });
  });

  it("HOD opens for two sections; faculty only their own; one open form per subject + section", async () => {
    const { openForm } = await import("./server");
    const db = asFirestore(fake);
    const hod = actor({ uid: "h", name: "HOD CSE", roles: ["HOD"], role: "HOD", hodScope: scopeOf("CSE") });
    const form = await openForm(db, hod, { kind: "HOD", title: "Mid 1 feedback", anonymous: true, closesOn: "2026-12-20", assignmentIds: ["tA", "tB"] });
    expect(form.targets.map((t) => t.sectionName).sort()).toEqual(["CSE-A", "CSE-B"]);
    expect(form.targets.find((t) => t.sectionId === "sA")?.strength).toBe(6);
    await expect(openForm(db, hod, { kind: "HOD", title: "Again", anonymous: true, closesOn: "2026-12-20", assignmentIds: ["tA"] })).rejects.toMatchObject({ status: 409 });
    await expect(openForm(db, hod, { kind: "HOD", title: "ECE", anonymous: true, closesOn: "2026-12-20", assignmentIds: ["tE"] })).rejects.toMatchObject({ status: 403 });
    const sita = actor({ uid: "sitaUid", facultyId: "f2" });
    await expect(openForm(db, sita, { kind: "FACULTY", title: "Mine", anonymous: false, closesOn: "2026-12-20", assignmentIds: ["tA"] })).rejects.toMatchObject({ status: 403 });
    expect((await openForm(db, sita, { kind: "FACULTY", title: "Mine", anonymous: false, closesOn: "2026-12-20", assignmentIds: ["tE"] })).targets).toHaveLength(1);
  });

  it("a student submits once, only for their own section; anonymous results hide names, named show them", async () => {
    const { openForm, studentForms, submitFeedback, resultsFor } = await import("./server");
    const db = asFirestore(fake);
    const hod = actor({ uid: "h", roles: ["HOD"], role: "HOD", hodScope: scopeOf("CSE") });
    const anon = await openForm(db, hod, { kind: "HOD", title: "Anon", anonymous: true, closesOn: "2026-12-20", assignmentIds: ["tA"] });
    const forms = await studentForms(db, C, "su1");
    expect(forms).toHaveLength(1);
    expect(forms[0].subjects[0]).toMatchObject({ subjectName: "Python", submitted: false });
    const ratings = Object.fromEntries(anon.questions.map((q) => [q.id, 4]));
    await submitFeedback(db, C, "su1", { formId: anon.id, assignmentId: "tA", ratings, comment: "Good" });
    await expect(submitFeedback(db, C, "su1", { formId: anon.id, assignmentId: "tA", ratings })).rejects.toMatchObject({ status: 409 });
    expect((await studentForms(db, C, "su1"))[0].subjects[0].submitted).toBe(true);
    await expect(submitFeedback(db, C, "suE", { formId: anon.id, assignmentId: "tA", ratings })).rejects.toMatchObject({ status: 403 });
    for (const u of ["su2", "su3", "su4", "su5"]) await submitFeedback(db, C, u, { formId: anon.id, assignmentId: "tA", ratings, comment: `from ${u}` });

    const ravi = actor({ uid: "raviUid", facultyId: "f1" });
    const [res] = await resultsFor(db, ravi, "mine", anon.id);
    expect(res).toMatchObject({ responses: 5, visible: true, overall: 4 });
    const stored = JSON.stringify((await db.collection("colleges").doc(C).collection("feedbackResponses").get()).docs.map((d) => d.data()));
    expect(stored).not.toMatch(/st1|su1|R1|Student 1/);
    expect(JSON.stringify(res)).not.toMatch(/R1|Student 1/);

    // Named (faculty's own form for CSE-B is not taken; open a named one for tB).
    const named = await openForm(db, ravi, { kind: "FACULTY", title: "Named", anonymous: false, closesOn: "2026-12-20", assignmentIds: ["tB"] });
    await db.collection("colleges").doc(C).collection("students").doc("st6").update({ section: "CSE-B" });
    await submitFeedback(db, C, "su6", { formId: named.id, assignmentId: "tB", ratings: Object.fromEntries(named.questions.map((q) => [q.id, 5])) });
    const [n] = await resultsFor(db, ravi, "mine", named.id);
    expect(n.rows?.[0]).toMatchObject({ rollNumber: "R6", name: "Student 6", average: 5 });

    // Another department's HOD sees nothing of these; another faculty member neither.
    const eceHod = actor({ uid: "he", roles: ["HOD"], role: "HOD", hodScope: scopeOf("ECE") });
    expect(await resultsFor(db, eceHod, "department")).toEqual([]);
    await expect(resultsFor(db, actor({ facultyId: "f2" }), "mine", anon.id)).rejects.toMatchObject({ status: 404 });
  });
});

describe("the college's feedback sheet", () => {
  const form = { id: "F", kind: "HOD", title: "T", anonymous: false, questions: DEFAULT_QUESTIONS, status: "OPEN", opensOn: TODAY, closesOn: "2026-12-20", academicYear: "2026-27" } as unknown as FeedbackForm;
  const target = { assignmentId: "a1", strength: 80 } as FeedbackForm["targets"][number];

  it("asks the 13 questions under the four headings", () => {
    expect(DEFAULT_QUESTIONS.map((q) => q.category)).toEqual([
      ...Array(3).fill("Planning & Organization"), ...Array(4).fill("Presentation / Communication"),
      ...Array(3).fill("Class Management"), ...Array(3).fill("Media / Methods"),
    ]);
    expect(DEFAULT_QUESTIONS[0].text).toBe("Planning and Arranging the Subjects");
    expect(DEFAULT_QUESTIONS[12].text).toBe("Encouraging use of library");
  });
  it("counts stars out of 100: per question, per heading and in total", () => {
    // 20 students: everyone gives 5 stars, except two give 4 stars to the first question and one to the second.
    const responses: FeedbackResponse[] = Array.from({ length: 20 }, (_, i) => ({
      formId: "F", assignmentId: "a1", facultyId: "f", sectionId: "s", comment: null, day: TODAY,
      ratings: { ...Object.fromEntries(DEFAULT_QUESTIONS.map((q) => [q.id, 5])), q1: i < 2 ? 4 : 5, q2: i < 1 ? 4 : 5 },
    }));
    const s = summarize(form, target, responses, TODAY);
    expect(s.questions.slice(0, 3).map((q) => q.score)).toEqual([98, 99, 100]);
    expect(s.categories).toEqual([
      { name: "Planning & Organization", score: 99 }, { name: "Presentation / Communication", score: 100 },
      { name: "Class Management", score: 100 }, { name: "Media / Methods", score: 100 },
    ]);
    expect(s.score).toBe(100);
    expect(s).toMatchObject({ responses: 20, academicYear: "2026-27" });
  });
  it("has no scores without answers, or for a hidden anonymous result", () => {
    const none = summarize(form, target, [], TODAY);
    expect(none.score).toBeNull();
    expect(none.categories).toEqual([]);
    const hidden = summarize({ ...form, anonymous: true }, target, [{ formId: "F", assignmentId: "a1", facultyId: "f", sectionId: "s", comment: null, day: TODAY, ratings: { q1: 5 } }], TODAY);
    expect(hidden.score).toBeNull();
    expect(hidden.questions[0].score).toBeNull();
  });
  it("keeps a question's heading when the set is saved", () => {
    expect(cleanQuestions([{ text: "Uses the board well", category: "  Media / Methods " }, { text: "Comes on time", category: "" }]))
      .toEqual([{ id: "q1", text: "Uses the board well", category: "Media / Methods" }, { id: "q2", text: "Comes on time" }]);
  });
});
