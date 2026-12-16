import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";

vi.mock("@/lib/notify", () => ({ notify: async () => undefined }));
vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));
vi.mock("@/lib/college/semester", async (orig) => ({
  ...(await orig<typeof import("@/lib/college/semester")>()),
  resolveSectionCurrentSemester: async () => 1,
}));

import { addCounsellingPeriod, syncCounsellingSlots } from "./server";

const C = "colleges/c1";
const actor = { uid: "hod1", name: "HOD" };
const seed = () => fakeFs({
  [`${C}/sections/sec1`]: { name: "CSE-A", department: "CSE", courseId: "course1", year: 2 },
  [`${C}/courses/course1`]: { name: "B.Tech", departmentId: "d1" },
  [`${C}/subjectSemesterAssignments/a1`]: { courseId: "course1", year: 2, semester: 1, subjectId: "sub1", subjectName: "Counselling", subjectCode: "CNS" },
  [`${C}/subjects/sub1`]: { type: "NON_TEACHING", name: "Counselling" },
  [`${C}/facultyMembers/f1`]: { userUid: "u1", legalName: "Ann" },
  [`${C}/facultyMembers/f2`]: { userUid: "u2", legalName: "Bob" },
  [`${C}/students/s1`]: { name: "S1", rollNumber: "1", department: "CSE", section: "CSE-A", year: 2, courseId: "course1", status: "REGULAR", mentorUid: "u1", mentorName: "Ann" },
  [`${C}/students/s2`]: { name: "S2", rollNumber: "2", department: "CSE", section: "CSE-A", year: 2, courseId: "course1", status: "REGULAR", mentorUid: "u2", mentorName: "Bob" },
  [`${C}/students/s3`]: { name: "S3", rollNumber: "3", department: "CSE", section: "CSE-A", year: 2, courseId: "course1", status: "REGULAR" },
});

let fs: ReturnType<typeof seed>;
const counsellingSlots = () => [...fs.db.docs.entries()].filter(([p, d]) => p.startsWith(`${C}/timetableSlots/`) && (d as { kind?: string }).kind === "COUNSELLING");

// The switch the College Admin sets (settings/counselling) turns the feature on with no environment value at all.
beforeEach(() => { vi.stubEnv("COUNSELLING_PERIOD_COLLEGES", ""); fs = seed(); });

describe("Counselling periods follow the College Admin's switch", () => {
  it("is refused with the switch off, and works once the setting is on (no environment value)", async () => {
    const off = await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, { confirmPartial: true, actor });
    expect(off).toMatchObject({ ok: false, code: "NOT_ENABLED" });
    fs.db.docs.set(`${C}/settings/counselling`, { periodsEnabled: true });
    const on = await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, { confirmPartial: true, actor });
    expect(on).toMatchObject({ ok: true });
    expect(counsellingSlots()).toHaveLength(2);
  });

  it("the sync does nothing with the switch off and runs with it on", async () => {
    fs.db.docs.set(`${C}/settings/counselling`, { periodsEnabled: true });
    await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, { confirmPartial: true, actor });
    fs.db.docs.set(`${C}/settings/counselling`, { periodsEnabled: false });
    fs.db.docs.set(`${C}/students/s3`, { ...(fs.db.docs.get(`${C}/students/s3`) as object), mentorUid: "u1", mentorName: "Ann" });
    const off = await syncCounsellingSlots(fs.firestore, "c1", "sec1", actor);
    expect(off).toEqual({ added: 0, removed: 0, withoutFacultyRecord: [] });
  });
});
