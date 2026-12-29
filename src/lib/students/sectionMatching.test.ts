import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { findCurrentSectionDoc } from "./findCurrentSectionDoc";
import { SECTION_AMBIGUOUS, sectionForNewStudent } from "./sectionForNewStudent";

// M1 / M13 of the students audit: two departments or courses may each run a section "A".

const C = "colleges/c1";
const make = () => new FakeFirestore({
  [`${C}/departments/cse`]: { name: "CSE", code: "CS" },
  [`${C}/departments/ece`]: { name: "ECE" },
  [`${C}/courses/btech`]: { name: "B.Tech", code: "BT" },
  [`${C}/courses/mtech`]: { name: "M.Tech" },
  [`${C}/sections/cseB`]: { department: "CSE", name: "A", year: 1, courseId: "btech" },
  [`${C}/sections/cseM`]: { department: "CSE", name: "A", year: 1, courseId: "mtech" },
  [`${C}/sections/eceB`]: { department: "ECE", name: "A", year: 1, courseId: "btech" },
});
const db = (fake: FakeFirestore) => fake as unknown as FirebaseFirestore.Firestore;
const add = (wanted: Record<string, unknown>) => sectionForNewStudent(db(make()).collection("colleges").doc("c1"), { year: 1, ...wanted });

describe("adding a student into a section (M1)", () => {
  it("never takes the first of several", async () => {
    expect(await add({ section: "a" })).toEqual({ error: SECTION_AMBIGUOUS });
    expect(await add({ section: "A", department: "CSE" })).toEqual({ error: SECTION_AMBIGUOUS });
  });
  it("uses the department and course to single one out", async () => {
    expect(await add({ section: "A", department: "ECE" })).toMatchObject({ section: { department: "ECE" } });
    expect(await add({ section: "A", department: "CS", course: "M.Tech" })).toMatchObject({ section: { courseId: "mtech" } });
    expect(await add({ section: "A", departmentId: "cse", course: "bt" })).toMatchObject({ section: { courseId: "btech" } });
  });
  it("takes a section ID as given, and only in that year", async () => {
    expect(await add({ sectionId: "eceB" })).toMatchObject({ section: { department: "ECE" } });
    expect(await add({ sectionId: "eceB", year: 2 })).toHaveProperty("error");
    expect(await add({ sectionId: "nope" })).toHaveProperty("error");
  });
  it("needs nothing else when the name is unique", async () => {
    const fake = make();
    fake.docs.set(`${C}/sections/only`, { department: "IT", name: "Z", year: 1 });
    expect(await sectionForNewStudent(db(fake).collection("colleges").doc("c1"), { section: "Z", year: 1 })).toMatchObject({ section: { department: "IT" } });
  });
});

describe("a student's current section (M13)", () => {
  const student = { department: "CSE", section: "A", year: 1 };
  const find = async (extra: Record<string, unknown>) => (await findCurrentSectionDoc(db(make()), "c1", { ...student, ...extra }))?.id ?? null;
  it("picks the student's own course between two same-named sections", async () => {
    expect(await find({ courseId: "mtech" })).toBe("cseM");
  });
  it("still refuses to guess without a course, or with one that fits none", async () => {
    expect(await find({})).toBeNull();
    expect(await find({ courseId: "other" })).toBeNull();
  });
});
