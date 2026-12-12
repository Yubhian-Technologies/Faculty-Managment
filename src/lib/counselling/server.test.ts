import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";

vi.mock("@/lib/notify", () => ({ notify: async () => undefined }));
vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));
vi.mock("@/lib/college/semester", async (orig) => ({
  ...(await orig<typeof import("@/lib/college/semester")>()),
  resolveSectionCurrentSemester: async () => 1,
}));

import { addCounsellingPeriod, removeCounsellingPeriod, syncCounsellingSlots, describePeriods } from "./server";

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
const slots = () => [...fs.db.docs.entries()].filter(([p]) => p.startsWith(`${C}/timetableSlots/`)).map(([id, d]) => ({ id, ...(d as Record<string, unknown>) })) as { id: string; kind?: string; counsellorUid?: string; day: string; periodNumber: number; assignmentId: string }[];
const counsellingSlots = () => slots().filter((s) => s.kind === "COUNSELLING");
const assignments = () => [...fs.db.docs.entries()].filter(([p]) => p.startsWith(`${C}/teachingAssignments/`)).map(([id, d]) => ({ id, ...(d as Record<string, unknown>) })) as { id: string; counselling?: boolean; isPast?: boolean; counsellorUid?: string }[];

beforeEach(() => { vi.stubEnv("COUNSELLING_PERIOD_COLLEGES", "c1"); fs = seed(); });

describe("Counselling periods", () => {
  it("is refused while the switch is off", async () => {
    vi.stubEnv("COUNSELLING_PERIOD_COLLEGES", "");
    const r = await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, { confirmPartial: true, actor });
    expect(r).toMatchObject({ ok: false, code: "NOT_ENABLED" });
  });

  it("asks for confirmation when some students have no counsellor, then adds one slot per counsellor", async () => {
    const first = await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, { confirmPartial: false, actor });
    expect(first).toMatchObject({ ok: false, code: "PARTIAL", needsConfirm: { unassigned: 1, counsellors: 2, students: 3 } });
    expect(counsellingSlots()).toHaveLength(0);

    const r = await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, { confirmPartial: true, actor });
    expect(r).toEqual({ ok: true, added: 2 });
    expect(counsellingSlots().map((s) => s.counsellorUid).sort()).toEqual(["u1", "u2"]);
    expect(assignments().filter((a) => a.counselling)).toHaveLength(2);
    // Same cell, same section: the existing slots count as the period being taken by Counselling only.
    const view = await describePeriods(fs.firestore, "c1", "sec1");
    expect(view?.cells).toEqual([{ day: "FRI", periodNumber: 3 }]);
  });

  it("blocks a cell that holds another class and a section with nobody counselled", async () => {
    fs.db.docs.set(`${C}/timetableSlots/x`, { sectionId: "sec1", day: "TUE", periodNumber: 2, subjectId: "maths", assignmentId: "a9", semester: 1, academicYear: "2026-27" });
    expect(await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "TUE", periodNumber: 2 }, { confirmPartial: true, actor })).toMatchObject({ ok: false, code: "CELL_OCCUPIED" });
    for (const id of ["s1", "s2"]) { const d = fs.db.docs.get(`${C}/students/${id}`)!; delete d.mentorUid; }
    expect(await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, { confirmPartial: true, actor })).toMatchObject({ ok: false, code: "NO_COUNSELLORS" });
  });

  it("follows the counsellors: a new one gets a slot, one with no students loses it, and a second sync changes nothing", async () => {
    await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, { confirmPartial: true, actor });
    // s3 goes to Cara (u3, with a faculty record); Bob's only student leaves him.
    fs.db.docs.set(`${C}/facultyMembers/f3`, { userUid: "u3", legalName: "Cara" });
    Object.assign(fs.db.docs.get(`${C}/students/s3`)!, { mentorUid: "u3", mentorName: "Cara" });
    delete fs.db.docs.get(`${C}/students/s2`)!.mentorUid;
    const r = await syncCounsellingSlots(fs.firestore, "c1", "sec1", actor);
    expect(r).toMatchObject({ added: 1, removed: 1 });
    expect(counsellingSlots().map((s) => s.counsellorUid).sort()).toEqual(["u1", "u3"]);
    expect(assignments().find((a) => a.counsellorUid === "u2")?.isPast).toBe(true);
    expect(await syncCounsellingSlots(fs.firestore, "c1", "sec1", actor)).toMatchObject({ added: 0, removed: 0 });
  });

  it("lists a counsellor with no faculty record instead of failing", async () => {
    await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, { confirmPartial: true, actor });
    Object.assign(fs.db.docs.get(`${C}/students/s3`)!, { mentorUid: "ghost", mentorName: "Ghost" });
    const r = await syncCounsellingSlots(fs.firestore, "c1", "sec1", actor);
    expect(r.withoutFacultyRecord).toEqual(["Ghost"]);
    expect(counsellingSlots().some((s) => s.counsellorUid === "ghost")).toBe(false);
  });

  it("removing the period removes the slots", async () => {
    await addCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, { confirmPartial: true, actor });
    expect(await removeCounsellingPeriod(fs.firestore, "c1", "sec1", { day: "FRI", periodNumber: 3 }, actor)).toEqual({ ok: true, removed: 2 });
    expect(counsellingSlots()).toHaveLength(0);
    expect((await describePeriods(fs.firestore, "c1", "sec1"))?.cells).toEqual([]);
  });
});
