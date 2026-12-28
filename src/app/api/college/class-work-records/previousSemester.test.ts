import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toStored } from "@/lib/college/semesterDates";

// Year 2: Semester 3 ended 30/11/2026, Semester 4 runs from 07/12/2026.
const timing = {
  semesters: toStored([
    { semester: 3, start: "2026-07-01", classWorkStart: "2026-07-01", classWorkEnd: "2026-10-31", end: "2026-11-30" },
    { semester: 4, start: "2026-12-07", classWorkStart: "2026-12-07", classWorkEnd: "2027-04-10", end: "2027-04-30" },
  ]),
};
const section = (name: string) => ({ name, department: "CSE", courseId: "bt", courseName: "B.Tech", year: 2 });
const h = vi.hoisted(() => ({ lists: {} as Record<string, unknown[]>, sections: {} as Record<string, unknown> }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ uid: "u", collegeId: "c", role: "PANEL_MEMBER" }) }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async () => "f" }));
vi.mock("@/lib/students/sectionRoster", () => ({ countSectionStudents: async () => 60, fetchSectionStudentsWithFormer: async () => [] }));
vi.mock("@/lib/studentAttendance/subjectRegisterServer", () => ({ loadRegisterMids: async () => [], loadBfSpread: async () => null, loadRegisterExtras: async () => ({}) }));
vi.mock("@/lib/college/semester", async (orig) => ({ ...(await orig<typeof import("@/lib/college/semester")>()), loadEffectiveTiming: async () => timing }));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => ({ collection: () => ({ doc: () => ({ collection: (name: string) => {
    const q = {
      where: () => q,
      get: async () => ({ docs: (h.lists[name] ?? []).map((x) => ({ data: () => x })) }),
      doc: (id: string) => ({ get: async () => ({ id, exists: !!h.sections[id], data: () => h.sections[id] }) }),
    };
    return q;
  } }) }) }),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-27T06:00:00Z") });
  h.sections = { old: section("A"), now: section("B"), both: section("C"), untagged: section("D") };
});
afterEach(() => vi.useRealTimers());

describe("attendance register: finished semesters", () => {
  it("flags a class taught only in a finished semester", async () => {
    h.lists.teachingAssignments = [
      { sectionId: "old", timetableSemester: 3 },
      { sectionId: "now", timetableSemester: 4 },
      { sectionId: "both", timetableSemester: 3 }, { sectionId: "both", timetableSemester: 4 },
      { sectionId: "untagged" },
    ];
    const { GET } = await import("./sections/route");
    const body = (await (await GET(new Request("http://x/api?report=1"))).json()) as { sections: { sectionId: string; previous?: boolean; currentSemester: number }[] };
    expect(body.sections.map((s) => [s.sectionId, !!s.previous])).toEqual([["old", true], ["now", false], ["both", false], ["untagged", false]]);
    expect(body.sections[0].currentSemester).toBe(4);
  });

  it("flags a register subject posted only in a finished semester, by its date when untagged", async () => {
    const posted = (assignmentId: string, date: string, semester?: number) => ({ assignmentId, subjectId: assignmentId, subjectName: assignmentId, subjectCode: "", date, semester });
    h.lists.studentAttendance = [posted("a-old", "2026-08-03", 3), posted("b-old-untagged", "2026-08-04"), posted("c-now", "2026-12-10", 4)];
    const { GET } = await import("./register/route");
    const body = (await (await GET(new Request("http://x/api?sectionId=now&optionsOnly=true"))).json()) as { subjects: { assignmentId: string; previous?: boolean }[] };
    expect(Object.fromEntries(body.subjects.map((s) => [s.assignmentId, !!s.previous]))).toEqual({ "a-old": true, "b-old-untagged": true, "c-now": false });
  });
});
