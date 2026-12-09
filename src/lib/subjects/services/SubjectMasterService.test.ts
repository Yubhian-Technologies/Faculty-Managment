import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => ({}) }));

import { MASTER_IMPORT_MAX_ROWS, SubjectMasterService, SubjectRequestError } from "./SubjectMasterService";

const C = "colleges/c1";
const row = (over: Record<string, unknown> = {}) => ({
  category: "PCC", name: "Data Structures", code: "CS201", lectureHours: 3, tutorialHours: 0, practicalHours: 0, credits: 3, ...over,
});

let fake: FakeFirestore;
let svc: SubjectMasterService;
const subjects = () => [...fake.docs.keys()].filter((k) => k.startsWith(`${C}/subjects/`));
const keys = () => [...fake.docs.keys()].filter((k) => k.startsWith(`${C}/subjectKeys/`));

function seed(f: FakeFirestore) {
  f.seed(`${C}/courseCatalog/cat1`, { name: "B.Tech", regulations: ["R20", "R23"] });
  f.seed(`${C}/courses/c-cse`, { name: "B.Tech", catalogId: "cat1", departmentId: "cse", isActive: true });
  f.seed(`${C}/courses/c-it`, { name: "B.Tech", catalogId: "cat1", departmentId: "it", isActive: true });
}

beforeEach(() => {
  fake = new FakeFirestore();
  seed(fake);
  svc = new SubjectMasterService(asFirestore(fake));
});

describe("SubjectMasterService.importMany", () => {
  it("saves every row with its code lock, in one go", async () => {
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row(), row({ name: "Algorithms", code: "CS202" })] });
    expect(r.failed).toEqual([]);
    expect(r.created).toBe(2);
    expect(subjects()).toHaveLength(2);
    expect(keys()).toHaveLength(2); // one code lock per subject - name is not locked
    const doc = fake.read(subjects()[0])!;
    expect(doc.catalogId).toBe("cat1");
    expect(doc.hoursPerWeek).toBe(3);
  });

  it("chunks a large import across multiple transactions so no single commit exceeds Firestore's write ceiling", async () => {
    // 420 rows, each costing 2 writes (subject + code lock) = 840 total -
    // more than one Firestore transaction's ~500-write ceiling allows, and
    // past the 150-row chunk size twice over.
    const records = Array.from({ length: 420 }, (_, i) => row({ code: `CS${1000 + i}`, name: `Subject ${i + 1}` }));
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records });
    expect(r.failed).toEqual([]);
    expect(r.created).toBe(420);
    expect(subjects()).toHaveLength(420);
    expect(keys()).toHaveLength(420); // one code lock per subject
    // Spot-check a row from each of the three chunks (1-150, 151-300, 301-420).
    for (const code of ["CS1000", "CS1200", "CS1419"]) {
      expect(r.createdRows.some((cr) => cr.code === code)).toBe(true);
    }
  });

  it("a dry run writes nothing", async () => {
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row()], dryRun: true });
    expect(r.created).toBe(1);
    expect(subjects()).toHaveLength(0);
    expect(keys()).toHaveLength(0);
  });

  it("refuses a code that is already used - and saves nothing from the file", async () => {
    await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row()] });
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row({ name: "Other", code: "CS300" }), row({ name: "Different Name" })] });
    expect(r.created).toBe(0);
    expect(r.failed).toHaveLength(1);
    expect(r.failed[0].error).toMatch(/Code CS201 is already used/);
    expect(subjects()).toHaveLength(1);
  });

  it("allows a name that is already used under a different code, with only a warning (case and spacing ignored)", async () => {
    await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row()] });
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row({ code: "CS999", name: "  data   STRUCTURES " })] });
    expect(r.failed).toEqual([]);
    expect(r.created).toBe(1);
    expect(r.warnings[0].warning).toMatch(/name "Data Structures" is already used by code CS201/i);
    expect(subjects()).toHaveLength(2);
  });

  it("catches a repeated CODE inside the file, but only warns on a repeated name", async () => {
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row(), row({ name: "Algorithms" }), row({ code: "CS9" })] });
    expect(r.created).toBe(0);
    // row 3 (spreadsheet row) repeats row 2's code CS201; row 4 repeats row 2's name "Data Structures" - a warning, not a failure.
    expect(r.failed.map((f) => f.row)).toEqual([3]);
    expect(r.warnings.some((w) => w.row === 4 && /name "Data Structures" is repeated/i.test(w.warning))).toBe(true);
    expect(subjects()).toHaveLength(0);
  });

  it("treats the sibling department's Course doc as the same course", async () => {
    await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row()] });
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-it", regulation: "R20", records: [row()] });
    expect(r.created).toBe(0);
    expect(r.failed[0].error).toMatch(/already used/);
  });

  it("allows the same code and name in another regulation", async () => {
    await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row()] });
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R23", records: [row()] });
    expect(r.created).toBe(1);
    expect(subjects()).toHaveLength(2);
  });

  it("never invents credits or turns an unreadable number into 0", async () => {
    const missing = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row({ credits: "" })] });
    expect(missing.failed[0].error).toMatch(/Credits are required/);
    const garbage = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row({ credits: "three" })] });
    expect(garbage.failed[0].error).toMatch(/Credits must be a number/);
    const negative = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row({ lectureHours: -1 })] });
    expect(negative.failed[0].error).toMatch(/between 0 and 40/);
    expect(subjects()).toHaveLength(0);
    // an explicit dash / 0 is a real "none"
    const none = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row({ credits: "-", practicalHours: "-" })] });
    expect(none.created).toBe(1);
  });

  it("derives weekly hours from L+T+P only", async () => {
    await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row({ lectureHours: 2, tutorialHours: 1, practicalHours: 2, hoursPerWeek: 99 })] });
    expect(fake.read(subjects()[0])!.hoursPerWeek).toBe(5);
  });

  it("refuses a regulation the course doesn't have, and an oversized file", async () => {
    await expect(svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R99", records: [row()] })).rejects.toThrow(/isn't assigned/);
    const many = Array.from({ length: MASTER_IMPORT_MAX_ROWS + 1 }, (_, i) => row({ code: `C${i}`, name: `N${i}` }));
    await expect(svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: many })).rejects.toBeInstanceOf(SubjectRequestError);
  });

  it("of N concurrent identical imports exactly one wins", async () => {
    const f = new FakeFirestore({ latencyMs: 3, seed: 5 });
    seed(f);
    const s = new SubjectMasterService(asFirestore(f));
    const results = await Promise.all(Array.from({ length: 6 }, () => s.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row()] })));
    expect(results.filter((r) => r.created === 1)).toHaveLength(1);
    expect([...f.docs.keys()].filter((k) => k.startsWith(`${C}/subjects/`))).toHaveLength(1);
  });
});

describe("SubjectMasterService - non-teaching subjects may share a code", () => {
  const nt = (over: Record<string, unknown> = {}) => row({ code: "CNS", name: "Counselling", excludeFromTeachingLoad: true, ...over });
  const save = (records: Record<string, unknown>[]) => svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records });

  it("saves the same non-teaching code twice (in one file and again later) with no code lock", async () => {
    const r = await save([nt(), nt()]);
    expect(r.failed).toEqual([]);
    expect(r.created).toBe(2);
    expect((await save([nt({ type: "NON_TEACHING", excludeFromTeachingLoad: false })])).created).toBe(1);
    expect(subjects()).toHaveLength(3);
    expect(keys()).toHaveLength(0);
  });

  it("still refuses a teaching subject on that code, and a non-teaching one on a teaching code", async () => {
    await save([nt()]);
    const teaching = await save([row({ code: "CNS", name: "Something Else" })]);
    expect(teaching.failed[0].error).toMatch(/already used/);
    await save([row({ code: "CS201" })]);
    const clash = await save([nt({ code: "CS201" })]);
    expect(clash.failed[0].error).toMatch(/already used/);
    const inFile = await save([nt({ code: "ZZ1" }), row({ code: "ZZ1", name: "Teaching ZZ1" })]);
    expect(inFile.failed[0].error).toMatch(/repeated/);
  });

  it("two teaching rows with one code are still refused", async () => {
    const r = await save([row({ code: "T1" }), row({ code: "T1", name: "Other" })]);
    expect(r.created).toBe(0);
    expect(r.failed[0].error).toMatch(/repeated/);
  });

  it("turning a teaching subject non-teaching releases the lock it owned; deleting a sharer is harmless", async () => {
    const first = (await save([row({ code: "CNS", name: "Counselling" })])).createdRows[0].subjectId;
    expect(keys()).toHaveLength(1);
    await svc.update({ collegeId: "c1", id: first, patch: { excludeFromTeachingLoad: true } });
    expect(keys()).toHaveLength(0);
    const second = (await save([nt()])).createdRows[0].subjectId;
    await svc.remove({ collegeId: "c1", id: second });
    expect(subjects()).toHaveLength(1);
  });

  it("turning a non-teaching subject back into a teaching one needs a free code and takes the lock", async () => {
    const a = (await save([nt()])).createdRows[0].subjectId;
    await save([nt()]);
    await expect(svc.update({ collegeId: "c1", id: a, patch: { excludeFromTeachingLoad: false } })).rejects.toMatchObject({ status: 409 });
    expect(fake.read(`${C}/subjects/${a}`)!.isNonTeachingLoad).toBe(true);
    await svc.update({ collegeId: "c1", id: a, patch: { code: "CNS1" } });
    await svc.update({ collegeId: "c1", id: a, patch: { excludeFromTeachingLoad: false } });
    expect(fake.read(`${C}/subjects/${a}`)!.isNonTeachingLoad).toBeUndefined();
    expect(keys()).toHaveLength(1);
  });

  it("a non-teaching subject can be edited onto another non-teaching code, not onto a teaching one", async () => {
    await save([nt()]);
    const other = (await save([nt({ code: "SPT", name: "Sports" })])).createdRows[0].subjectId;
    await svc.update({ collegeId: "c1", id: other, patch: { code: "CNS" } });
    expect(fake.read(`${C}/subjects/${other}`)!.code).toBe("CNS");
    await save([row({ code: "CS201" })]);
    await expect(svc.update({ collegeId: "c1", id: other, patch: { code: "CS201" } })).rejects.toMatchObject({ status: 409 });
  });
});

describe("SubjectMasterService.update", () => {
  async function make(code = "CS201", name = "Data Structures") {
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row({ code, name })] });
    return r.createdRows[0].subjectId;
  }
  const instance = (id: string, over: Record<string, unknown> = {}) =>
    fake.seed(`${C}/subjectSemesterAssignments/${id}_cse_3`, {
      subjectId: id, subjectCode: "CS201", subjectName: "Data Structures", departmentId: "cse", semester: 3, year: 2,
      lectureHours: 3, tutorialHours: 0, practicalHours: 0, hoursPerWeek: 3, credits: 3, isActive: true, ...over,
    });

  it("changes code and name while the subject is unassigned, and moves the locks", async () => {
    const id = await make();
    await svc.update({ collegeId: "c1", id, patch: { code: "CS250", name: "Advanced Data Structures" } });
    expect(fake.read(`${C}/subjects/${id}`)!.code).toBe("CS250");
    // the old code and name are free again
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row()] });
    expect(r.created).toBe(1);
  });

  it("locks code and name once the subject is assigned", async () => {
    const id = await make();
    instance(id);
    await expect(svc.update({ collegeId: "c1", id, patch: { code: "CS250" } })).rejects.toThrow(/Create a new subject/);
    await expect(svc.update({ collegeId: "c1", id, patch: { name: "Renamed" } })).rejects.toThrow(/Create a new subject/);
    expect(fake.read(`${C}/subjects/${id}`)!.code).toBe("CS201");
    // an unchanged identity is not a change
    await svc.update({ collegeId: "c1", id, patch: { code: "cs201", shortCode: "ds" } });
    expect(fake.read(`${C}/subjects/${id}`)!.shortCode).toBe("DS");
  });

  it("refuses a code another subject has, but allows reusing another subject's name", async () => {
    await make("CS201", "Data Structures");
    const other = await make("CS202", "Algorithms");
    await expect(svc.update({ collegeId: "c1", id: other, patch: { code: "CS201" } })).rejects.toMatchObject({ status: 409 });
    await svc.update({ collegeId: "c1", id: other, patch: { name: "data structures" } });
    expect(fake.read(`${C}/subjects/${other}`)!.name).toBe("data structures");
  });

  it("rejects bad numbers instead of storing them", async () => {
    const id = await make();
    await expect(svc.update({ collegeId: "c1", id, patch: { credits: "abc" } })).rejects.toThrow(/Credits must be a number/);
    await expect(svc.update({ collegeId: "c1", id, patch: { lectureHours: -2 } })).rejects.toThrow(/between 0 and 40/);
    expect(fake.read(`${C}/subjects/${id}`)!.credits).toBe(3);
  });

  it("carries hours and credits to every semester copy", async () => {
    const id = await make();
    instance(id);
    fake.seed(`${C}/subjectSemesterAssignments/${id}_it_3`, {
      subjectId: id, departmentId: "it", semester: 3, year: 2, lectureHours: 1, tutorialHours: 0, practicalHours: 0, hoursPerWeek: 1, credits: 2, isActive: true,
    });
    const r = await svc.update({ collegeId: "c1", id, patch: { lectureHours: 4, credits: 4 } });
    expect(r.cascaded).toMatchObject({ instances: 2 });
    expect(fake.read(`${C}/subjectSemesterAssignments/${id}_cse_3`)).toMatchObject({ hoursPerWeek: 4, credits: 4 });
    expect(fake.read(`${C}/subjectSemesterAssignments/${id}_it_3`)).toMatchObject({ hoursPerWeek: 4, credits: 4 });
  });

  it("won't lower hours below periods already placed on a timetable", async () => {
    const id = await make();
    instance(id);
    fake.seed(`${C}/departments/cse`, { name: "CSE" });
    fake.seed(`${C}/teachingAssignments/ta1`, { subjectId: id, departmentId: "cse", department: "CSE", facultyName: "Dr X", sectionName: "A", sectionId: "s1", courseId: "c-cse", year: 2, timetableSemester: 3, hoursPerWeek: 3 });
    for (let i = 0; i < 3; i++) fake.seed(`${C}/timetableSlots/t${i}`, { assignmentId: "ta1", subjectId: id });
    await expect(svc.update({ collegeId: "c1", id, patch: { lectureHours: 1 } })).rejects.toMatchObject({ status: 409 });
    expect(fake.read(`${C}/subjects/${id}`)!.lectureHours).toBe(3);
    expect(fake.read(`${C}/subjectSemesterAssignments/${id}_cse_3`)!.hoursPerWeek).toBe(3);
  });

  it("can't deactivate a subject that is still assigned", async () => {
    const id = await make();
    instance(id);
    await expect(svc.update({ collegeId: "c1", id, patch: { isActive: false } })).rejects.toMatchObject({ status: 409 });
  });
});

describe("SubjectMasterService.remove", () => {
  it("deletes an unused subject and frees its code and name", async () => {
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row()] });
    const id = r.createdRows[0].subjectId;
    await svc.remove({ collegeId: "c1", id });
    expect(subjects()).toHaveLength(0);
    expect(keys()).toHaveLength(0);
  });

  it.each(["subjectSemesterAssignments", "teachingAssignments", "timetableSlots"])("refuses while %s still refer to it", async (collection) => {
    const r = await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row()] });
    const id = r.createdRows[0].subjectId;
    fake.seed(`${C}/${collection}/x1`, { subjectId: id });
    await expect(svc.remove({ collegeId: "c1", id })).rejects.toMatchObject({ status: 409 });
    expect(subjects()).toHaveLength(1);
  });
});

describe("SubjectMasterService.setOwnerDepartments / setSyllabus", () => {
  async function twoSubjects() {
    await svc.importMany({ collegeId: "c1", courseId: "c-cse", regulation: "R20", records: [row(), row({ name: "Maths I", code: "MA101" })] });
    fake.seed(`${C}/departments/bsm`, { name: "Basic Science - Maths" });
    fake.seed(`${C}/departments/bsp`, { name: "Basic Science - Physics" });
    fake.seed(`${C}/departments/bsc`, { name: "Basic Science - Chemistry" });
    return subjects().map((k) => k.split("/").pop()!);
  }
  const owners = (id: string) => (fake.read(`${C}/subjects/${id}`)!.ownerDepartments as { id: string }[] | undefined)?.map((d) => d.id) ?? [];

  it("sets one or two, adds, removes and clears - only these fields", async () => {
    const ids = await twoSubjects();
    const before = fake.read(`${C}/subjects/${ids[0]}`)!;
    expect(await svc.setOwnerDepartments({ collegeId: "c1", subjectIds: ids, mode: "SET", departmentIds: ["bsm"] })).toEqual({ updated: 2 });
    const after = fake.read(`${C}/subjects/${ids[0]}`)!;
    expect(after.ownerDepartments).toEqual([{ id: "bsm", name: "Basic Science - Maths" }]);
    expect(after.ownerDepartmentIds).toEqual(["bsm"]);
    expect(after.code).toBe(before.code);
    expect(after.credits).toBe(before.credits);
    // Same again: nothing changes.
    expect(await svc.setOwnerDepartments({ collegeId: "c1", subjectIds: ids, mode: "SET", departmentIds: ["bsm"] })).toEqual({ updated: 0 });

    await svc.setOwnerDepartments({ collegeId: "c1", subjectIds: [ids[0]], mode: "ADD", departmentIds: ["bsp"] });
    expect(owners(ids[0])).toEqual(["bsm", "bsp"]);
    await svc.setOwnerDepartments({ collegeId: "c1", subjectIds: [ids[0]], mode: "REMOVE", departmentIds: ["bsm"] });
    expect(owners(ids[0])).toEqual(["bsp"]);
    await svc.setOwnerDepartments({ collegeId: "c1", subjectIds: [ids[1]], mode: "SET", departmentIds: ["bsp", "bsc"] });
    expect(owners(ids[1])).toEqual(["bsp", "bsc"]);
    await svc.setOwnerDepartments({ collegeId: "c1", subjectIds: [ids[1]], mode: "SET", departmentIds: [] });
    expect(fake.read(`${C}/subjects/${ids[1]}`)!.ownerDepartments).toBeUndefined();
    expect(fake.read(`${C}/subjects/${ids[1]}`)!.ownerDepartmentIds).toBeUndefined();
  });

  it("at most two: a third is refused for the whole request", async () => {
    const ids = await twoSubjects();
    await svc.setOwnerDepartments({ collegeId: "c1", subjectIds: [ids[0]], mode: "SET", departmentIds: ["bsm", "bsp"] });
    await expect(svc.setOwnerDepartments({ collegeId: "c1", subjectIds: ids, mode: "ADD", departmentIds: ["bsc"] })).rejects.toBeInstanceOf(SubjectRequestError);
    expect(owners(ids[0])).toEqual(["bsm", "bsp"]);
    expect(owners(ids[1])).toEqual([]); // the other subject wasn't touched either
    await expect(svc.setOwnerDepartments({ collegeId: "c1", subjectIds: ids, mode: "SET", departmentIds: ["bsm", "bsp", "bsc"] })).rejects.toBeInstanceOf(SubjectRequestError);
  });

  it("folds a single department saved before lists into the list", async () => {
    const [id] = await twoSubjects();
    fake.seed(`${C}/subjects/${id}`, { ...fake.read(`${C}/subjects/${id}`)!, ownerDepartmentId: "bsm", ownerDepartmentName: "Basic Science - Maths" });
    await svc.setOwnerDepartments({ collegeId: "c1", subjectIds: [id], mode: "ADD", departmentIds: ["bsc"] });
    const doc = fake.read(`${C}/subjects/${id}`)!;
    expect(owners(id)).toEqual(["bsm", "bsc"]);
    expect(doc.ownerDepartmentId).toBeUndefined();
  });

  it("refuses an unknown department or subject, and writes nothing", async () => {
    const ids = await twoSubjects();
    await expect(svc.setOwnerDepartments({ collegeId: "c1", subjectIds: ids, mode: "SET", departmentIds: ["nope"] })).rejects.toBeInstanceOf(SubjectRequestError);
    await expect(svc.setOwnerDepartments({ collegeId: "c1", subjectIds: [...ids, "missing"], mode: "SET", departmentIds: ["bsm"] })).rejects.toBeInstanceOf(SubjectRequestError);
    await expect(svc.setOwnerDepartments({ collegeId: "c1", subjectIds: [], mode: "SET", departmentIds: ["bsm"] })).rejects.toBeInstanceOf(SubjectRequestError);
    await expect(svc.setOwnerDepartments({ collegeId: "c1", subjectIds: ids, mode: "ADD", departmentIds: [] })).rejects.toBeInstanceOf(SubjectRequestError);
    expect(ids.every((id) => owners(id).length === 0)).toBe(true);
  });

  it("saves and removes a syllabus", async () => {
    const [id] = await twoSubjects();
    await svc.setSyllabus({ collegeId: "c1", id, file: { url: "https://x/s.pdf", fileName: "s.pdf" }, actor: { uid: "u", name: "Dean" } });
    expect(fake.read(`${C}/subjects/${id}`)!).toMatchObject({ syllabusUrl: "https://x/s.pdf", syllabusFileName: "s.pdf", syllabusUpdatedByName: "Dean" });
    await svc.setSyllabus({ collegeId: "c1", id, file: null });
    expect(fake.read(`${C}/subjects/${id}`)!.syllabusUrl).toBeUndefined();
  });
});
