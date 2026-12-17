import { describe, expect, it, vi } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";
import { sectionRoster } from "./sectionRoster";

vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));

const C = "colleges/c1";
const where = { department: "CSE", sectionName: "A", courseId: "bt", year: 3 };

function setup() {
  const fake = new FakeFirestore();
  fake.seed(C, { name: "VWU" });
  for (const id of ["st1", "st2", "st3"]) {
    fake.seed(`${C}/students/${id}`, { name: id, rollNumber: id, department: "CSE", section: "A", courseId: "bt", year: 3, status: "REGULAR" });
  }
  fake.seed(`${C}/openElectiveGroups/g1`, { subjectIds: ["s1", "s2"] });
  const enroll = (studentId: string, subjectId: string) =>
    fake.seed(`${C}/openElectiveEnrollments/g1__2026-27__s5__${studentId}`, { groupId: "g1", subjectId, studentId, academicYear: "2026-27", semester: 5 });
  enroll("st1", "s1");
  enroll("st2", "s2");
  const db = asFirestore(fake);
  return { db, college: db.collection("colleges").doc("c1") };
}

describe("sectionRoster for an elective subject", () => {
  it("lists only the students enrolled in that subject", async () => {
    const { db, college } = setup();
    const s1 = await sectionRoster(college, { ...where, db, subjectId: "s1", semester: 5 });
    const s2 = await sectionRoster(college, { ...where, db, subjectId: "s2", semester: 5 });
    expect(s1.map((s) => s.id)).toEqual(["st1"]);
    expect(s2.map((s) => s.id)).toEqual(["st2"]);
  });
  it("a subject in no group lists the whole section", async () => {
    const { db, college } = setup();
    const all = await sectionRoster(college, { ...where, db, subjectId: "core", semester: 5 });
    expect(all.map((s) => s.id)).toEqual(["st1", "st2", "st3"]);
  });
  it("without a subject nothing changes", async () => {
    const { college } = setup();
    expect((await sectionRoster(college, where)).length).toBe(3);
  });
});
