import { describe, expect, it } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { fetchSectionStudents } from "./sectionRoster";
import { fetchSectionStudentsCached } from "./sectionRosterCache";

const C = "colleges/c1/students";
const stu = (name: string, mentorUid?: string) => ({ name, department: "CSE", section: "A", year: 2, courseId: "k", status: "REGULAR", ...(mentorUid ? { mentorUid } : {}) });
const seed = () => fakeFs({ [`${C}/s1`]: stu("S1", "u1"), [`${C}/s2`]: stu("S2", "u2"), [`${C}/s3`]: stu("S3", "u1"), [`${C}/s4`]: stu("S4") });
const where = { department: "CSE", sectionName: "A", year: 2, courseId: "k" };

describe("a Counselling roster", () => {
  it("is only the counsellor's own students of the section", async () => {
    const { firestore } = seed();
    const ref = firestore.collection("colleges").doc("c1");
    expect((await fetchSectionStudents(ref, { ...where, counsellorUid: "u1" })).map((s) => s.id).sort()).toEqual(["s1", "s3"]);
    expect((await fetchSectionStudents(ref, { ...where, counsellorUid: "u2" })).map((s) => s.id)).toEqual(["s2"]);
    expect(await fetchSectionStudents(ref, where)).toHaveLength(4);
  });
  it("is cached per counsellor, never shared with the whole section or another counsellor", async () => {
    const { firestore } = seed();
    const ref = firestore.collection("colleges").doc("c1");
    const whole = await fetchSectionStudentsCached(ref, where);
    const one = await fetchSectionStudentsCached(ref, { ...where, counsellorUid: "u1" });
    const two = await fetchSectionStudentsCached(ref, { ...where, counsellorUid: "u2" });
    expect([whole.length, one.length, two.length]).toEqual([4, 2, 1]);
  });
});
