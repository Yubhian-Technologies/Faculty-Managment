import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { loadRegisterExtras } from "./subjectRegisterServer";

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

const load = (db: FakeFirestore) =>
  loadRegisterExtras(db as never, db.doc(C) as never, { assignmentId: "ta1", subjectId: "s1", courseId: "btech-cse", year: 2 });

const entries = [
  { studentId: "a", componentMarks: { d2d: 14, lab: 12 } },
  { studentId: "b", componentMarks: { d2d: 9 } },
];

describe("subject register extras", () => {
  it("takes the header from the teaching assignment", async () => {
    const { meta } = await load(world(null));
    expect(meta).toEqual({ facultyName: "Faculty One", courseName: "B.Tech", year: 2, semester: 3, academicYear: "2026-27" });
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
