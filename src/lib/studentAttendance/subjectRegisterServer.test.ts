import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { Timestamp } from "firebase-admin/firestore";
import { loadRegisterExtras, registerSemesterLabel, semesterForDates } from "./subjectRegisterServer";

const C = "colleges/c1";
const components = [
  { id: "lab", name: "Lab Internal Exam", maxMarks: 15, order: 2, isActive: true },
  { id: "d2d", name: "Day to Day Work", maxMarks: 15, order: 1, isActive: true },
  { id: "old", name: "Retired", maxMarks: 5, order: 3, isActive: false },
];

function world(batch: Record<string, unknown> | null) {
  return new FakeFirestore({
    [`${C}/teachingAssignments/ta1`]: {
      facultyName: "Faculty One", courseName: "B.Tech", courseId: "btech-cse", year: 2, timetableSemester: 3, assignmentAcademicYear: "2026-27",
    },
    [`${C}/subjects/s1`]: { type: "PRACTICAL" },
    [`${C}/examConfigurations/btech-cse_year2_LAB`]: { courseId: "btech-cse", year: 2, components },
    ...(batch ? { [`${C}/internalExamMarks/ta1`]: batch } : {}),
  });
}

const section = { name: "A", department: "COMPUTER SCIENCE AND ENGINEERING", courseId: "btech-cse", courseName: "B.Tech", year: 2 };
const load = (db: FakeFirestore, from = "2026-12-01") =>
  loadRegisterExtras(db as never, db.doc(C) as never, { assignmentId: "ta1", subjectId: "s1", section, from });
const ts = (iso: string) => Timestamp.fromDate(new Date(`${iso}T00:00:00+05:30`));

const entries = [
  { studentId: "a", componentMarks: { d2d: 14, lab: 12 } },
  { studentId: "b", componentMarks: { d2d: 9 } },
];

describe("subject register extras", () => {
  it("takes the header from the teaching assignment, the class as \"II B.Tech. CSE - A\"", async () => {
    const db = world(null);
    await db.doc(`${C}/departments/d1`).set({ name: "Computer Science and Engineering", code: "CSE" });
    const { meta } = await load(db);
    expect(meta).toEqual({
      facultyName: "Faculty One", courseName: "B.Tech", year: 2, semester: 3, academicYear: "2026-27",
      classLine: "II B.Tech. CSE - A", semesterLabel: "II Year · I Semester",
    });
  });

  it("does not repeat a section named after its branch (\"I B.Tech. CSBS\", not \"... CSBS - CSBS\")", async () => {
    const C3 = "colleges/c3";
    const db = new FakeFirestore({
      [`${C3}/teachingAssignments/ta1`]: { facultyName: "Faculty One", courseName: "B.Tech", year: 1, semester: 1, academicYear: "2026-27" },
      [`${C3}/departments/d1`]: { name: "Computer Science and Business System", code: "CSBS" },
    });
    const { meta } = await loadRegisterExtras(db as never, db.doc(C3) as never, {
      assignmentId: "ta1", subjectId: "s1", from: "2026-12-10",
      section: { name: "CSBS", department: "Computer Science and Business System", courseName: "B.Tech", year: 1 },
    });
    expect(meta.classLine).toBe("I B.Tech. CSBS");
  });

  it("reads the semester and academic year from the Semester Dates when the assignment has none", async () => {
    const C2 = "colleges/c2"; // its own college: department codes are cached per college
    const db = new FakeFirestore({
      [`${C2}/teachingAssignments/ta1`]: { facultyName: "Faculty One", courseName: "B.Tech", courseId: "btech-cse", year: 2 },
      [`${C2}/courseYearTimings/btech-cse_year2`]: { semesters: [
        { semester: 1, startDate: ts("2026-07-01"), endDate: ts("2026-11-30"), academicYear: "2026-27" },
        { semester: 2, startDate: ts("2026-12-01"), endDate: ts("2027-04-30"), academicYear: "2026-27" },
      ] },
    });
    const { meta } = await loadRegisterExtras(db as never, db.doc(C2) as never, { assignmentId: "ta1", subjectId: "s1", section, from: "2026-12-10" });
    expect(meta).toMatchObject({ semester: 2, academicYear: "2026-27", semesterLabel: "II Year · II Semester" });
    // no department code: the department's name stands in
    expect(meta.classLine).toBe("II B.Tech. COMPUTER SCIENCE AND ENGINEERING - A");
  });

  it("lists the Exam Cell's active components in order, with no marks while nothing is entered", async () => {
    const { assessment } = await load(world(null));
    expect(assessment?.components).toEqual([
      { id: "d2d", name: "Day to Day Work", maxMarks: 15 },
      { id: "lab", name: "Lab Internal Exam", maxMarks: 15 },
    ]);
    expect(assessment?.marks).toEqual({});
  });

  it("prints the marks of a SUBMITTED sheet", async () => {
    const { assessment } = await load(world({ status: "SUBMITTED", entries }));
    expect(assessment?.marks).toEqual({ a: { d2d: 14, lab: 12 }, b: { d2d: 9, lab: null } });
  });

  it("keeps a draft's marks blank, except a component the Exam Cell locked", async () => {
    const draft = await load(world({ status: "DRAFT", entries }));
    expect(draft.assessment?.marks).toEqual({ a: { d2d: null, lab: null }, b: { d2d: null, lab: null } });
    const locked = await load(world({ status: "DRAFT", entries, examCellLocks: { lab: { at: 1 } } }));
    expect(locked.assessment?.marks.a).toEqual({ d2d: null, lab: 12 });
  });

  it("has no Assessment columns when the Exam Cell set none", async () => {
    const db = world(null);
    await db.doc(`${C}/examConfigurations/btech-cse_year2_LAB`).delete();
    expect((await load(db)).assessment).toBeNull();
  });
});

describe("register semester", () => {
  it("labels the semester by its place in the year, stored either way", () => {
    expect(registerSemesterLabel(1, 1)).toBe("I Year · I Semester");
    expect(registerSemesterLabel(3, 6)).toBe("III Year · II Semester");
    expect(registerSemesterLabel(2, null)).toBe("");
  });

  it("takes the semester holding the From date, else the working one; none once every semester ended", () => {
    const timing = { semesters: [
      { semester: 1, startDate: ts("2026-07-01"), endDate: ts("2026-11-30"), academicYear: "2026-27" },
      { semester: 2, startDate: ts("2027-01-04"), endDate: ts("2027-04-30"), academicYear: "2026-27" },
    ] } as never;
    expect(semesterForDates(timing, "2026-08-10")).toEqual({ semester: 1, academicYear: "2026-27" });
    expect(semesterForDates(timing, "2026-12-15")).toEqual({ semester: 2, academicYear: "2026-27" }); // between: the next
    expect(semesterForDates(timing, "2027-06-01")).toEqual({ semester: null, academicYear: "" });
    expect(semesterForDates(null, "2026-08-10")).toEqual({ semester: null, academicYear: "" });
  });

  describe("Mid 1 / Mid 2 / CIE columns", () => {
    const CM = "colleges/cm";
    const cieUnit = (unit: number, status: string, marks: Record<string, number | null>, absent: string[] = []) => ({
      unit, status, entries: Object.entries(marks).map(([studentId, m]) => ({ studentId, rollNumber: studentId, name: studentId, marks: m, absent: absent.includes(studentId) || undefined })),
    });
    function theory(extra: Record<string, unknown> = {}) {
      return new FakeFirestore({
        [`${CM}/teachingAssignments/ta1`]: { facultyName: "Faculty One", courseName: "B.Tech", courseId: "btech", year: 1, timetableSemester: 1, assignmentAcademicYear: "2026-27" },
        [`${CM}/subjects/s1`]: { type: "THEORY", catalogId: "cat1", regulation: "R26" },
        [`${CM}/examSettings/mid`]: { midCount: 2, midMarksPage: true },
        [`${CM}/midMarksSheets/ta1__m1`]: {
          status: "FROZEN", sheet: { paperMax: 25 },
          entries: [{ studentId: "a", total: 21, q: {} }, { studentId: "b", absent: true, total: 0, q: {} }],
        },
        [`${CM}/ceaSettings/cat1__R26`]: { courseKey: "cat1", regulation: "R26", enabled: true, unitMarks: 10 },
        [`${CM}/ceaPlans/s1`]: { subjectId: "s1", courseKey: "cat1", regulation: "R26", units: [1, 2, 3, 4, 5].map((unit) => ({ unit, typeId: "WRITTEN", when: "CLASS" })) },
        [`${CM}/ceaMarks/ta1__U1`]: cieUnit(1, "SUBMITTED", { a: 8, b: 6 }, ["b"]),
        [`${CM}/ceaMarks/ta1__U2`]: cieUnit(2, "SUBMITTED", { a: 9.5, b: 7 }),
        [`${CM}/ceaMarks/ta1__U3`]: cieUnit(3, "DRAFT", { a: 10, b: 10 }),
        ...extra,
      });
    }
    const loadM = (db: FakeFirestore) =>
      loadRegisterExtras(db as never, db.doc(CM) as never, { assignmentId: "ta1", subjectId: "s1", section: { ...section, courseId: "btech", year: 1 }, from: "2026-12-01" });

    it("adds Mid 1, Mid 2 and CIE: frozen Mid totals (AB for absent), the submitted CIE units added up", async () => {
      const { assessment } = await loadM(theory());
      expect(assessment?.components).toEqual([]);
      expect(assessment?.extra).toEqual([
        { id: "mid1", name: "Mid 1", maxMarks: 25, values: { a: 21, b: "AB" } },
        // Mid 2 not written yet: blank, its header takes the paper marks of Mid 1
        { id: "mid2", name: "Mid 2", maxMarks: 25, values: {} },
        // unit 1 absent = 0, unit 3 still a draft = not counted; out of 5 units x 10
        { id: "cie", name: "CIE", maxMarks: 50, values: { a: 17.5, b: 7 } },
      ]);
      expect(assessment?.notes).toEqual(["CIE: units 1, 2 of 5 submitted"]);
    });

    it("keeps a Mid sheet blank until the Exam Cell freezes it", async () => {
      const db = theory();
      await db.doc(`${CM}/midMarksSheets/ta1__m1`).set({ status: "SUBMITTED", sheet: { paperMax: 25 }, entries: [{ studentId: "a", total: 21, q: {} }] });
      expect((await loadM(db)).assessment?.extra?.[0]).toEqual({ id: "mid1", name: "Mid 1", maxMarks: 25, values: {} });
    });

    it("has no Mid columns for a lab or with the Faculty Mid Marks page off; no CIE column without a plan", async () => {
      const lab = theory();
      await lab.doc(`${CM}/subjects/s1`).set({ type: "PRACTICAL", catalogId: "cat1", regulation: "R26" });
      await lab.doc(`${CM}/ceaPlans/s1`).delete();
      expect((await loadM(lab)).assessment).toBeNull();

      const off = theory();
      await off.doc(`${CM}/examSettings/mid`).set({ midCount: 2, midMarksPage: false });
      expect((await loadM(off)).assessment?.extra?.map((c) => c.id)).toEqual(["cie"]);
    });

    it("adds no column the Exam Cell's internal marks already carry (a component linked to Mid 1 or CIE)", async () => {
      const db = theory({
        [`${CM}/examConfigurations/btech_year1_THEORY`]: { courseId: "btech", year: 1, components: [
          { id: "m1", name: "Mid 1", maxMarks: 15, order: 1, isActive: true, midNumber: 1 },
          { id: "ce", name: "CIE", maxMarks: 10, order: 2, isActive: true, cea: true },
        ] },
      });
      const { assessment } = await loadM(db);
      expect(assessment?.components.map((c) => c.id)).toEqual(["m1", "ce"]);
      expect(assessment?.extra?.map((c) => c.id)).toEqual(["mid2"]);
    });
  });
});
