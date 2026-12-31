import { describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";

// The Day Report's "On Permissions" (students on approved permission all day) is the same for the HOD's report and the
// Principal / VP / College Admin's whole-college report (it used to be left empty for the college).

vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => { throw new Error("not used"); } }));

const C = "colleges/c1";
const entry = (id: string, roll: string, status: string) => ({ studentId: id, name: `Student ${roll}`, rollNumber: roll, status });
const seed = () => fakeFs({
  [C]: { name: "Test College" },
  [`${C}/departments/d1`]: { name: "IT" },
  [`${C}/sections/secA`]: { name: "IT-C", department: "IT", year: 3, courseId: "" },
  [`${C}/users/hod1`]: { role: "HOD", department: "IT" },
  [`${C}/studentAttendance/s1`]: { date: "2026-12-16", status: "SUBMITTED", sectionId: "secA", department: "IT", year: 3, section: "IT-C", periodNumber: 3, subjectName: "Cloud Computing",
    entries: [entry("st1", "24A1", "ON_DUTY"), entry("st2", "24A2", "PRESENT"), entry("st3", "24A3", "ABSENT")] },
});

describe("Day Report: On Permissions", () => {
  it("the whole-college report lists a student on permission in every marked class", async () => {
    const { firestore } = seed();
    const { loadDashDay } = await import("./hodDashboardServer");
    const day = await loadDashDay(firestore as never, "c1", { kind: "college" }, "2026-12-16", true);
    expect(day.students.onDuty.map((s) => s.rollNumber)).toEqual(["24A1"]);
    expect(day.students.absentees.map((s) => s.rollNumber)).toEqual(["24A3"]);
  });
});
