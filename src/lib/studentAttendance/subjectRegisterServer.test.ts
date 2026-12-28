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
    [`${C}/examConfigurations/btech-cse_year2_LAB`]: { courseId: "btech-cse", year: 2, examType: "LAB", internalMaxMarks: 30, externalMaxMarks: 70, components },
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

  it("does not repeat it when the code has punctuation the section name doesn't (\"CS&BS\" and \"CSBS\")", async () => {
    const C4 = "colleges/c4";
    const db = new FakeFirestore({
      [`${C4}/teachingAssignments/ta1`]: { facultyName: "Faculty One", courseName: "B.Tech", year: 1, semester: 1, academicYear: "2026-27" },
      [`${C4}/departments/d1`]: { name: "Computer Science and Business System", code: "CS&BS" },
    });
    const { meta } = await loadRegisterExtras(db as never, db.doc(C4) as never, {
      assignmentId: "ta1", subjectId: "s1", from: "2026-12-10",
      section: { name: "CSBS", department: "Computer Science and Business System", courseName: "B.Tech", year: 1 },
    });
    expect(meta.classLine).toBe("I B.Tech. CS&BS");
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

  const ids = (a: Awaited<ReturnType<typeof load>>["assessment"]) => a?.groups.flatMap((g) => g.columns.map((c) => c.id));
  const vals = (a: Awaited<ReturnType<typeof load>>["assessment"], id: string) => a?.groups.flatMap((g) => g.columns).find((c) => c.id === id)?.values;

  it("lays a lab out from the Exam Cell's setup: its active components in order, Total Marks, no External", async () => {
    const { assessment } = await load(world(null));
    expect(assessment?.kind).toBe("LAB");
    expect(assessment?.groups.map((g) => [g.label, g.columns.map((c) => [c.name, c.maxMarks])])).toEqual([
      [null, [["Day to Day Work", 15]]],
      [null, [["Lab Internal Exam", 15]]],
    ]);
    expect(assessment?.total).toMatchObject({ name: "Total Marks", maxMarks: 30, formula: "", values: {} });
    expect(assessment?.external).toBeNull();
  });

  it("prints the marks of a SUBMITTED sheet, and their total", async () => {
    const { assessment } = await load(world({ status: "SUBMITTED", entries }));
    expect(vals(assessment, "d2d")).toEqual({ a: 14, b: 9 });
    expect(vals(assessment, "lab")).toEqual({ a: 12 });
    expect(assessment?.total?.values).toEqual({ a: 26, b: 9 });
  });

  it("keeps a draft's marks blank, except a component the Exam Cell locked", async () => {
    const draft = await load(world({ status: "DRAFT", entries }));
    expect(vals(draft.assessment, "d2d")).toEqual({});
    expect(vals(draft.assessment, "lab")).toEqual({});
    const locked = await load(world({ status: "DRAFT", entries, examCellLocks: { lab: { at: 1 } } }));
    expect(vals(locked.assessment, "lab")).toEqual({ a: 12 });
  });

  it("leaves one Internal Marks column to fill by hand when the Exam Cell set nothing up", async () => {
    const db = world(null);
    await db.doc(`${C}/examConfigurations/btech-cse_year2_LAB`).delete();
    const { assessment } = await load(db);
    expect(assessment).toMatchObject({ kind: "LAB", total: null, external: null });
    expect(ids(assessment)).toEqual(["internal"]);
  });

  describe("theory: Mid groups, the Mids' rule, CIE", () => {
    const CM = "colleges/cm";
    const cieUnit = (unit: number, status: string, marks: Record<string, number | null>, absent: string[] = []) => ({
      unit, status, entries: Object.entries(marks).map(([studentId, m]) => ({ studentId, rollNumber: studentId, name: studentId, marks: m, absent: absent.includes(studentId) || undefined })),
    });
    // A Mid exam format sheet: Descriptive (one question of 15) + Quiz (one mark of 10) + Course Activity (one mark of 5).
    const formatSheet = {
      paperMax: 30, source: "FORMAT",
      parts: [
        { id: "P1", label: "Descriptive", perQuestion: true, questions: 1, marksEach: 15, choice: { kind: "ALL" }, max: 15, keys: ["P1q1"] },
        { id: "P2", label: "Quiz", perQuestion: true, questions: 1, marksEach: 10, choice: { kind: "ALL" }, max: 10, keys: ["P2q1"] },
        { id: "P3", label: "Course Activity", perQuestion: true, questions: 1, marksEach: 5, choice: { kind: "ALL" }, max: 5, keys: ["P3q1"] },
      ],
      columns: [{ key: "P1q1", label: "Q1", max: 15, partId: "P1" }, { key: "P2q1", label: "Quiz", max: 10, partId: "P2" }, { key: "P3q1", label: "Activity", max: 5, partId: "P3" }],
    };
    function theory(extra: Record<string, unknown> = {}) {
      return new FakeFirestore({
        [`${CM}/teachingAssignments/ta1`]: { facultyName: "Faculty One", courseName: "B.Tech", courseId: "btech", year: 1, timetableSemester: 1, assignmentAcademicYear: "2026-27" },
        [`${CM}/subjects/s1`]: { type: "THEORY", catalogId: "cat1", regulation: "R26" },
        [`${CM}/examSettings/mid`]: { midCount: 2, midMarksPage: true },
        [`${CM}/midMarksSheets/ta1__m1`]: {
          status: "FROZEN", sheet: { paperMax: 25, source: "CHOSEN", parts: [], columns: [] },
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

    it("with no setup: Mid 1, Mid 2 and CIE from the sheets (frozen Mid totals, AB; CIE units added up), then a blank Internal Marks", async () => {
      const { assessment } = await loadM(theory());
      expect(assessment?.kind).toBe("THEORY");
      expect(assessment?.groups.flatMap((g) => g.columns)).toEqual([
        { id: "mid1", name: "Mid 1", maxMarks: 25, values: { a: 21, b: "AB" } },
        // Mid 2 not written yet: blank, its header takes the paper marks of Mid 1
        { id: "mid2", name: "Mid 2", maxMarks: 25, values: {} },
        // unit 1 absent = 0, unit 3 still a draft = not counted; out of 5 units x 10
        { id: "cie", name: "CIE", maxMarks: 50, values: { a: 17.5, b: 7 } },
        { id: "internal", name: "Internal Marks", maxMarks: null, values: {} },
      ]);
      expect(assessment?.notes).toEqual(["Mid marks from the frozen Mid sheets (AB = absent)", "CIE: units 1, 2 of 5 submitted"]);
    });

    it("lays a Mid not written yet out like the one that was: MID-II with blank D2 / Q2 / CA2", async () => {
      const db = theory({
        [`${CM}/midMarksSheets/ta1__m1`]: { status: "FROZEN", sheet: formatSheet, entries: [{ studentId: "a", total: 24, q: { P1q1: 12, P2q1: 8, P3q1: 4 } }] },
      });
      const { assessment } = await loadM(db);
      expect(assessment?.groups.slice(0, 2).map((g) => [g.label, g.columns.map((c) => [c.name, Object.keys(c.values).length])])).toEqual([
        ["MID-I", [["D1", 1], ["Q1", 1], ["CA1", 1], ["Mid 1", 1]]],
        ["MID-II", [["D2", 0], ["Q2", 0], ["CA2", 0], ["Mid 2", 0]]],
      ]);
    });

    it("keeps a Mid sheet blank until the Exam Cell freezes it", async () => {
      const db = theory();
      await db.doc(`${CM}/midMarksSheets/ta1__m1`).set({ status: "SUBMITTED", sheet: { paperMax: 25 }, entries: [{ studentId: "a", total: 21, q: {} }] });
      expect(vals((await loadM(db)).assessment, "mid1")).toEqual({});
    });

    it("has no Mid or CIE columns for a lab with no plan; with the Faculty Mid Marks page off, Mid columns only once a Mid sheet exists", async () => {
      const lab = theory();
      await lab.doc(`${CM}/subjects/s1`).set({ type: "PRACTICAL", catalogId: "cat1", regulation: "R26" });
      await lab.doc(`${CM}/ceaPlans/s1`).delete();
      expect(ids((await loadM(lab)).assessment)).toEqual(["internal"]);

      const off = theory();
      await off.doc(`${CM}/examSettings/mid`).set({ midCount: 2, midMarksPage: false });
      // the Exam Cell uploaded Mid 1's files (VWU): Mid 1 and Mid 2 (blank) still show
      expect(ids((await loadM(off)).assessment)).toEqual(["mid1", "mid2", "cie", "internal"]);
      await off.doc(`${CM}/midMarksSheets/ta1__m1`).delete();
      expect(ids((await loadM(off)).assessment)).toEqual(["cie", "internal"]);
    });

    it("with the Exam Cell's setup: MID-I over the Mid's parts and the Mid, the other components, Internal = Best x 0.8 + Least x 0.2, External", async () => {
      const db = theory({
        [`${CM}/midMarksSheets/ta1__m1`]: {
          status: "FROZEN", sheet: formatSheet,
          entries: [
            { studentId: "a", total: 24, q: { P1q1: 12, P2q1: 8, P3q1: 4 } },
            { studentId: "b", absent: true, total: 0, q: {} },
          ],
        },
        [`${CM}/midMarksSheets/ta1__m2`]: {
          status: "FROZEN", sheet: formatSheet,
          entries: [{ studentId: "a", total: 30, q: { P1q1: 15, P2q1: 10, P3q1: 5 } }, { studentId: "b", total: 15, q: { P1q1: 10, P2q1: 5, P3q1: 0 } }],
        },
        [`${CM}/examConfigurations/btech_year1_THEORY`]: {
          courseId: "btech", year: 1, examType: "THEORY", internalMaxMarks: 35, externalMaxMarks: 70, midCombine: "BEST_80_20",
          components: [
            { id: "m1", name: "M1", maxMarks: 30, order: 1, isActive: true, combineAs: 1 },
            { id: "m2", name: "M2", maxMarks: 30, order: 2, isActive: true, combineAs: 2 },
            { id: "as", name: "Assignment", maxMarks: 5, order: 3, isActive: true },
          ],
        },
        [`${CM}/internalExamMarks/ta1`]: { status: "SUBMITTED", entries: [{ studentId: "a", componentMarks: { as: 4 } }, { studentId: "b", componentMarks: { as: 5 } }] },
      });
      const { assessment } = await loadM(db);
      expect(assessment?.groups.map((g) => [g.label, g.columns.map((c) => `${c.name} (${c.maxMarks})`)])).toEqual([
        ["MID-I", ["D1 (15)", "Q1 (10)", "CA1 (5)", "M1 (30)"]],
        ["MID-II", ["D2 (15)", "Q2 (10)", "CA2 (5)", "M2 (30)"]],
        [null, ["Assignment (5)"]],
      ]);
      expect(vals(assessment, "mid1_P1")).toEqual({ a: 12, b: "AB" });
      // no internal mark for the Mids: the frozen Mid totals (paper 30 = component 30)
      expect(vals(assessment, "m1")).toEqual({ a: 24, b: "AB" });
      expect(vals(assessment, "m2")).toEqual({ a: 30, b: 15 });
      // a: 0.8 x 30 + 0.2 x 24 + 4 = 32.8; b: absent in Mid 1 (0) -> 0.8 x 15 + 5 = 17
      expect(assessment?.total).toEqual({ name: "Internal", maxMarks: 35, formula: "Best of (M1, M2) × 0.8 + Least × 0.2", values: { a: 32.8, b: 17 } });
      expect(assessment?.external).toEqual({ maxMarks: 70 });
    });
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

});
