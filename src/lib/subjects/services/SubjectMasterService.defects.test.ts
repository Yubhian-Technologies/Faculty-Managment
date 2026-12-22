import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore, asFirestore, type WriteOp } from "@/test-support/fakeFirestore";

vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => ({}) }));

import { SubjectMasterService } from "./SubjectMasterService";

// Phase 0 of the Subjects hardening plan: every defect found in the audit is pinned here BEFORE it is fixed.
//
//   it.fails(...)  = the behaviour we WANT, which the code does not have yet. It passes while the defect exists and
//                    FAILS the day someone fixes it - that is the signal to change it to a plain `it(...)`.
//   it(...)        = "CURRENT BEHAVIOUR": documents what happens today, so a later change is a visible decision.
//
// Item numbers match the audit / action plan.

const C = "colleges/c1";
const row = (over: Record<string, unknown> = {}) => ({
  category: "PCC", name: "Data Structures", code: "CS201", lectureHours: 3, tutorialHours: 0, practicalHours: 0, credits: 3, ...over,
});

let fake: FakeFirestore;
let svc: SubjectMasterService;

beforeEach(() => {
  fake = new FakeFirestore();
  fake.seed(`${C}/courseCatalog/cat1`, { name: "B.Tech", regulations: ["R20", "R23"] });
  fake.seed(`${C}/courses/c-cse`, { name: "B.Tech", catalogId: "cat1", departmentId: "cse", isActive: true });
  svc = new SubjectMasterService(asFirestore(fake));
});

async function make(over: Record<string, unknown> = {}) {
  const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row(over)] });
  return r.createdRows[0].subjectId;
}
const subject = (id: string) => fake.read(`${C}/subjects/${id}`)!;
const instance = (id: string, over: Record<string, unknown> = {}) =>
  fake.seed(`${C}/subjectSemesterAssignments/${id}_cse_3`, {
    subjectId: id, subjectCode: "CS201", subjectName: "Data Structures", departmentId: "cse", semester: 3, year: 2,
    lectureHours: 3, tutorialHours: 0, practicalHours: 0, hoursPerWeek: 3, credits: 3, isActive: true, ...over,
  });

describe("#1 lost updates on a master edit", () => {
  it.fails("editing one field writes only that field (plus updatedAt)", async () => {
    const id = await make();
    const writes: WriteOp[] = [];
    fake.failWhen = (ops) => { writes.push(...ops); return false; };
    await svc.update({ collegeId: "c1", id, patch: { credits: 4 } });
    const masterWrite = writes.find((o) => o.path === `${C}/subjects/${id}` && o.kind === "update");
    // Today it rewrites name, code, category, type, every hour field, marks ... from a snapshot read earlier,
    // so a second admin's change to any of those, made in between, is silently reverted.
    expect(Object.keys(masterWrite!.data ?? {}).sort()).toEqual(["credits", "updatedAt"]);
  });

  it.fails("a change another admin commits while this edit is in flight is not reverted", async () => {
    const id = await make();
    // Admin B commits a new category AFTER admin A's update has read the subject and BEFORE A's write lands.
    // failWhen runs synchronously just before a commit applies, so it is a deterministic stand-in for that race.
    let injected = false;
    fake.failWhen = (ops) => {
      if (!injected && ops.some((o) => o.path === `${C}/subjects/${id}` && o.kind === "update")) {
        injected = true;
        fake.seed(`${C}/subjects/${id}`, { ...subject(id), category: "ESC" });
      }
      return false;
    };
    await svc.update({ collegeId: "c1", id, patch: { credits: 4 } }); // A only meant to change credits
    expect(subject(id).credits).toBe(4);
    expect(subject(id).category).toBe("ESC"); // today A's stale snapshot puts "PCC" back
  });
});

describe("#2 a master edit and a department's own hours", () => {
  it("CURRENT BEHAVIOUR: a credits-only master edit resets a department's own hours to the master's", async () => {
    const id = await make();
    instance(id, { lectureHours: 5, hoursPerWeek: 5 }); // this department teaches it 5 hours, the master says 3
    await svc.update({ collegeId: "c1", id, patch: { credits: 4 } });
    // Hours were not part of the edit, yet the department's own 5 became the master's 3 ...
    expect(fake.read(`${C}/subjectSemesterAssignments/${id}_cse_3`)).toMatchObject({ lectureHours: 3, hoursPerWeek: 3, credits: 4 });
  });

  it("CURRENT BEHAVIOUR: ... and the teaching assignments keep the old hours, so the two copies now disagree", async () => {
    const id = await make();
    instance(id, { lectureHours: 5, hoursPerWeek: 5 });
    fake.seed(`${C}/departments/cse`, { name: "CSE" });
    fake.seed(`${C}/teachingAssignments/ta1`, { subjectId: id, departmentId: "cse", department: "CSE", sectionId: "s1", courseId: "c-cse", year: 2, timetableSemester: 3, hoursPerWeek: 5 });
    await svc.update({ collegeId: "c1", id, patch: { credits: 4 } });
    // The hours sync only runs when the MASTER's hours changed, not when a copy's hours were overwritten.
    expect(fake.read(`${C}/subjectSemesterAssignments/${id}_cse_3`)!.hoursPerWeek).toBe(3);
    expect(fake.read(`${C}/teachingAssignments/ta1`)!.hoursPerWeek).toBe(5);
  });
});

describe("#3 turning 'Taught in Parts' off", () => {
  const parts = [
    { key: "A", name: "Electrical", units: [1, 2, 3], departmentId: "eee", departmentName: "EEE" },
    { key: "B", name: "Electronics", units: [4, 5, 6], departmentId: "ece", departmentName: "ECE" },
  ];
  async function parted() {
    const id = await make({ code: "BEEE101", name: "Basic Electrical and Electronics" });
    fake.seed(`${C}/subjects/${id}`, { ...subject(id), parts });
    fake.seed(`${C}/departments/eee`, { name: "EEE" });
    fake.seed(`${C}/departments/ece`, { name: "ECE" });
    fake.seed(`${C}/midQuestionBanks/b1`, { subjectId: id, branch: "Electrical (Part A)", deadlineId: "d1" });
    return id;
  }

  it("a part's name can't change while papers are being prepared for it (guard that works today)", async () => {
    const id = await parted();
    await expect(svc.setParts({
      collegeId: "c1", subjectId: id,
      parts: [{ ...parts[0], name: "Electrical Engg" }, parts[1]],
    })).rejects.toMatchObject({ status: 409 });
    expect(subject(id).parts).toEqual(parts);
  });

  it.fails("turning parts off is refused while papers are being prepared for a part", async () => {
    const id = await parted();
    // Today the `parts: null` branch returns before the guard above, so the bank labelled
    // "Electrical (Part A)" is left pointing at a part that no longer exists.
    await expect(svc.setParts({ collegeId: "c1", subjectId: id, parts: null })).rejects.toMatchObject({ status: 409 });
    expect(subject(id).parts).toEqual(parts);
  });

  it.fails("turning parts off also clears each faculty row's part and the sections' order", async () => {
    const id = await parted();
    fake.seed(`${C}/midQuestionBanks/b1`, { subjectId: id, branch: "Electrical (Part A)", deadlineId: "d1", withdrawn: true });
    fake.seed(`${C}/subjects/${id}`, { ...subject(id), partFirst: { s1: "B" } });
    fake.seed(`${C}/teachingAssignments/ta1`, { subjectId: id, part: "A" });
    await svc.setParts({ collegeId: "c1", subjectId: id, parts: null });
    expect(subject(id).parts).toBeUndefined();
    expect(subject(id).partFirst).toBeUndefined();
    expect(fake.read(`${C}/teachingAssignments/ta1`)!.part).toBeUndefined(); // today it stays "A"
  });
});

describe("#4 deleting a subject that still has history", () => {
  // remove() only looks at semester copies, teaching assignments and timetable slots. A subject whose teaching
  // assignment was deleted (teaching-assignments/[id] DELETE does not check history either) can still hold
  // attendance, marks, question banks and outcomes - and is then hard-deleted, stranding them.
  for (const collection of ["studentAttendance", "internalExamMarks", "midQuestionBanks", "subjectOutcomes"]) {
    it.fails(`is refused while ${collection} still refer to it`, async () => {
      const id = await make();
      fake.seed(`${C}/${collection}/x1`, { subjectId: id });
      await expect(svc.remove({ collegeId: "c1", id })).rejects.toMatchObject({ status: 409 });
      expect(fake.read(`${C}/subjects/${id}`)).toBeDefined();
    });
  }

  it("CURRENT BEHAVIOUR: the syllabus document is left behind when the subject is deleted", async () => {
    const id = await make();
    fake.seed(`${C}/subjectSyllabus/${id}`, { status: "DRAFT", units: [] });
    await svc.remove({ collegeId: "c1", id });
    expect(fake.read(`${C}/subjects/${id}`)).toBeUndefined();
    expect(fake.read(`${C}/subjectSyllabus/${id}`)).toBeDefined();
  });
});
