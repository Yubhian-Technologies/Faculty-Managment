import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { fetchSectionStudentsCached, invalidateSectionRosterCache } from "./sectionRosterCache";

// A student taken out of the section must leave today's marking lists at once, not after the 10-hour cache.
const S = "colleges/c1/students";
const stu = (over: Record<string, unknown>) => ({ department: "CSE", section: "A", year: 2, courseId: "btech", status: "REGULAR", name: "n", rollNumber: "r", ...over });
const identity = { department: "CSE", sectionName: "A", year: 2, courseId: "btech" };

describe("section roster cache", () => {
  it("keeps a student on the list until invalidated, then drops them", async () => {
    const db = new FakeFirestore({ [`${S}/a`]: stu({ name: "A" }), [`${S}/b`]: stu({ name: "B", status: "DETAINED" }) });
    const ref = db.collection("colleges").doc("c1") as unknown as FirebaseFirestore.DocumentReference;
    expect((await fetchSectionStudentsCached(ref, identity)).map((s) => s.name).sort()).toEqual(["A", "B"]);
    await db.collection("colleges").doc("c1").collection("students").doc("b").update({ section: "" });
    expect((await fetchSectionStudentsCached(ref, identity)).length).toBe(2); // still cached
    invalidateSectionRosterCache("c1");
    expect((await fetchSectionStudentsCached(ref, identity)).map((s) => s.name)).toEqual(["A"]);
  });
});
