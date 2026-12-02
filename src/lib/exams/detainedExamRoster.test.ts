import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { sectionRoster } from "./sectionRoster";
import { loadSectionStudents } from "./seatingStudents";

// A detained student sits none of the semester's exams: not on a marks sheet, not in a seating plan.
const S = "colleges/c1/students";
const stu = (over: Record<string, unknown>) => ({ department: "CSE", section: "A", year: 2, courseId: "btech", status: "REGULAR", name: "n", rollNumber: "r1", ...over });
const db = () => new FakeFirestore({
  [`${S}/a`]: stu({ name: "Regular", rollNumber: "r1" }),
  [`${S}/b`]: stu({ name: "Detained", rollNumber: "r2", status: "DETAINED" }),
});

describe("exam rosters leave out detained students", () => {
  it("marks-entry roster", async () => {
    const ref = db().collection("colleges").doc("c1") as unknown as FirebaseFirestore.DocumentReference;
    expect((await sectionRoster(ref, { department: "CSE", sectionName: "A", courseId: "btech", year: 2 })).map((s) => s.name)).toEqual(["Regular"]);
  });
  it("seating roster", async () => {
    const list = await loadSectionStudents(db() as unknown as FirebaseFirestore.Firestore, "c1", { id: "s", name: "A", year: 2, department: "CSE" } as never);
    expect(list.map((s) => s.rollNumber)).toEqual(["r1"]);
  });
});
