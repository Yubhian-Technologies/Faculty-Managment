import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { fetchSectionStudents, fetchSectionStudentsWithFormer } from "./sectionRoster";

// A student who has left the section (detained and taken out, placed with a junior batch, discontinued) is in the
// REPORT roster only for the periods whose sessions list them; the marking roster never has them.

const S = "colleges/c1/students";
const stu = (over: Record<string, unknown>) => ({ department: "CSE", section: "A", year: 2, courseId: "btech", status: "REGULAR", name: "n", rollNumber: "r", ...over });
const identity = { department: "CSE", sectionName: "A", year: 2, courseId: "btech" };
const session = (...ids: string[]) => ({ entries: ids.map((studentId) => ({ studentId })) });

function setup() {
  const db = new FakeFirestore({
    [`${S}/cur`]: stu({ name: "Current" }),
    [`${S}/det`]: stu({ name: "Detained out", status: "DETAINED", section: "", detainedFromSection: "A", detainedFromYear: 2, detainedFromDepartment: "CSE", detainedFromCourseId: "btech" }),
    [`${S}/placed`]: stu({ name: "Repeating", section: "A2", detainedFromSection: "A", detainedFromYear: 2, detainedFromDepartment: "CSE", detainedFromCourseId: "btech" }),
    [`${S}/disc`]: stu({ name: "Discontinued", status: "DISCONTINUED", section: "", discontinuedFrom: { department: "CSE", section: "A", year: 2, courseId: "btech" } }),
    [`${S}/other`]: stu({ name: "Other year", status: "DETAINED", section: "", detainedFromSection: "A", detainedFromYear: 3, detainedFromDepartment: "CSE", detainedFromCourseId: "btech" }),
  });
  return db.collection("colleges").doc("c1") as unknown as FirebaseFirestore.DocumentReference;
}

describe("report roster with former members", () => {
  it("adds students who left, only when a session lists them", async () => {
    const names = (await fetchSectionStudentsWithFormer(setup(), identity, [session("cur", "det", "placed", "disc", "other")])).map((s) => s.name).sort();
    expect(names).toEqual(["Current", "Detained out", "Discontinued", "Repeating"]);
  });

  it("adds nobody for a period after they left (no session lists them)", async () => {
    const names = (await fetchSectionStudentsWithFormer(setup(), identity, [session("cur")])).map((s) => s.name);
    expect(names).toEqual(["Current"]);
  });

  it("leaves the marking roster untouched", async () => {
    const names = (await fetchSectionStudents(setup(), identity)).map((s) => s.name);
    expect(names).toEqual(["Current"]);
  });
});

describe("roster as it was on a past date", () => {
  const ts = (iso: string) => ({ toDate: () => new Date(iso) });
  function withDates() {
    const db = new FakeFirestore({
      [`${S}/cur`]: stu({ name: "Current" }),
      [`${S}/det`]: stu({ name: "Detained out", status: "DETAINED", section: "", detainedOutAt: ts("2026-10-10T05:00:00Z"), detainedFromSection: "A", detainedFromYear: 2, detainedFromDepartment: "CSE", detainedFromCourseId: "btech" }),
    });
    return db.collection("colleges").doc("c1") as unknown as FirebaseFirestore.DocumentReference;
  }
  it("includes a student for days before they left the section, not on or after", async () => {
    const { fetchSectionStudentsOn } = await import("./sectionRoster");
    expect((await fetchSectionStudentsOn(withDates(), identity, "2026-10-05")).map((s) => s.name).sort()).toEqual(["Current", "Detained out"]);
    expect((await fetchSectionStudentsOn(withDates(), identity, "2026-10-10")).map((s) => s.name)).toEqual(["Current"]);
    expect((await fetchSectionStudentsOn(withDates(), identity, "2026-11-01")).map((s) => s.name)).toEqual(["Current"]);
  });
});
