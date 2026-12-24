import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { buildPeriodCoverage } from "./periodCoverage";

// Leave cover with Mid 1 / Mid 2 periods. Faculty fA teaches a Mid 1 lab (periods 2-4, until Mid 1 begins) and, in the
// SAME cells, a Mid 2 lab for another section (from the day after Mid 1 ends). A leave must ask for cover only for the
// periods in force that day: after Mid 1 begins the Mid 1 lab is gone, and the Mid 2 lab is what needs cover.

const C = "colleges/c1";
const lab = (periodNumber: number, id: string, name: string, sectionId: string, midScope: number) =>
  ({ facultyId: "fA", assignmentId: `a_${id}`, day: "TUE", periodNumber, sectionId, subjectId: id, subjectName: name, courseId: "co1", year: 2, semester: 3, midScope });
const slots: Record<string, unknown> = {};
for (const p of [2, 3, 4]) {
  slots[`${C}/timetableSlots/m1_${p}`] = lab(p, "labA", "Physics Lab", "secA", 1);
  slots[`${C}/timetableSlots/m2_${p}`] = lab(p, "labB", "Chemistry Lab", "secB", 2);
}
const db = new FakeFirestore({
  ...slots,
  [`${C}/subjects/labA`]: { type: "PRACTICAL" },
  [`${C}/subjects/labB`]: { type: "PRACTICAL" },
  [`${C}/sections/secA`]: { name: "A" },
  [`${C}/sections/secB`]: { name: "B" },
  [`${C}/examMidSchedules/s1`]: { courseId: "co1", semester: 3, midNumber: 1, fromDate: "2026-09-14", toDate: "2026-09-19" },
  [`${C}/examMidSchedules/s2`]: { courseId: "co1", semester: 3, midNumber: 2, fromDate: "2026-11-16", toDate: "2026-11-21" },
  [`${C}/facultyMembers/fG`]: { legalName: "Gopal", department: "ME", status: "ACTIVE", designation: "Assistant Professor" },
}) as unknown as FirebaseFirestore.Firestore;

const need = async (y: number, m: number, d: number) =>
  (await buildPeriodCoverage(db, "c1", "fA", "ME", new Date(y, m, d), new Date(y, m, d), new Set()))
    .map((p) => `${p.subjectName} P${p.periodNumber}`);

describe("leave cover with Mid 1 / Mid 2 lab periods", () => {
  it("asks for the Mid 1 lab while Mid 1 has not begun (Tuesday 08/09/2026)", async () => {
    expect(await need(2026, 8, 8)).toEqual(["Physics Lab P2", "Physics Lab P3", "Physics Lab P4"]);
  });

  it("after Mid 1 begins the Mid 1 lab needs no cover; the Mid 2 lab does (Tuesday 06/10/2026)", async () => {
    expect(await need(2026, 9, 6)).toEqual(["Chemistry Lab P2", "Chemistry Lab P3", "Chemistry Lab P4"]);
  });

  it("on the first day of Mid 1 neither lab is taught (Tuesday 15/09/2026)", async () => {
    expect(await need(2026, 8, 15)).toEqual([]);
  });
});

// A faculty member whose ONLY periods are Mid 1 (fM), and a colleague (fB) with a whole-semester class in the same hour.
const db2 = new FakeFirestore({
  [`${C}/timetableSlots/mOnly`]: { facultyId: "fM", assignmentId: "a_m", day: "TUE", periodNumber: 2, sectionId: "secA", subjectId: "th1", subjectName: "Maths", courseId: "co1", year: 2, semester: 3, midScope: 1 },
  [`${C}/timetableSlots/bAll`]: { facultyId: "fB", assignmentId: "a_b", day: "TUE", periodNumber: 2, sectionId: "secB", subjectId: "th2", subjectName: "Physics", courseId: "co1", year: 2, semester: 3 },
  [`${C}/subjects/th1`]: { type: "THEORY" },
  [`${C}/subjects/th2`]: { type: "THEORY" },
  [`${C}/sections/secA`]: { name: "A" },
  [`${C}/sections/secB`]: { name: "B" },
  [`${C}/examMidSchedules/s1`]: { courseId: "co1", semester: 3, midNumber: 1, fromDate: "2026-09-14", toDate: "2026-09-19" },
  [`${C}/examMidSchedules/s2`]: { courseId: "co1", semester: 3, midNumber: 2, fromDate: "2026-11-16", toDate: "2026-11-21" },
  [`${C}/facultyMembers/fM`]: { legalName: "Mid One Only", department: "ME", status: "ACTIVE", designation: "Assistant Professor" },
  [`${C}/facultyMembers/fB`]: { legalName: "Whole Sem", department: "ME", status: "ACTIVE", designation: "Assistant Professor" },
}) as unknown as FirebaseFirestore.Firestore;
const cover = (who: string, y: number, m: number, d: number) => buildPeriodCoverage(db2, "c1", who, "ME", new Date(y, m, d), new Date(y, m, d), new Set());

describe("a faculty member whose Mid 1 classes have ended", () => {
  it("applies for leave in Mid 2 with no substitute to name (nothing of theirs is taught), but still in Mid 1", async () => {
    expect((await cover("fM", 2026, 9, 6)).map((p) => p.periodNumber)).toEqual([]);
    expect((await cover("fM", 2026, 8, 8)).map((p) => p.subjectName)).toEqual(["Maths"]);
  });
  it("is offered as a substitute for a colleague's class in that very hour in Mid 2, but not in Mid 1", async () => {
    const mid2 = await cover("fB", 2026, 9, 6);
    expect(mid2[0].candidates.map((c) => c.facultyId)).toContain("fM");
    const mid1 = await cover("fB", 2026, 8, 8);
    expect(mid1[0].candidates.map((c) => c.facultyId)).not.toContain("fM");
  });
});
