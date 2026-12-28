import { describe, expect, it, vi } from "vitest";
import { toStored } from "@/lib/college/semesterDates";

// Year 2: Semester 3 ended 12/12/2026, Semester 4 runs from 16/12/2026.
const timing = {
  semesters: toStored([
    { semester: 3, start: "2026-07-20", classWorkStart: "2026-07-20", classWorkEnd: "2026-11-21", end: "2026-12-12" },
    { semester: 4, start: "2026-12-16", classWorkStart: "2026-12-16", classWorkEnd: "2027-04-17", end: "2027-05-08" },
  ]),
};
const posted = (subjectId: string, date: string, semester?: number) =>
  ({ subjectId, subjectName: subjectId, subjectCode: subjectId, date, semester, status: "SUBMITTED", periodNumber: 1, entries: [{ studentId: "s", status: "PRESENT" }] });
const assigned = (subjectId: string, timetableSemester?: number) => ({ subjectId, subjectName: subjectId, subjectCode: subjectId, timetableSemester });
const h = vi.hoisted(() => ({ lists: {} as Record<string, unknown[]> }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ uid: "u", collegeId: "c", role: "PRINCIPAL" }) }));
vi.mock("@/lib/students/sectionRoster", () => ({ fetchSectionStudentsWithFormer: async () => [{ id: "s", name: "S", rollNumber: "1" }] }));
vi.mock("@/lib/college/semester", async (orig) => ({ ...(await orig<typeof import("@/lib/college/semester")>()), loadEffectiveTiming: async () => timing }));
vi.mock("@/lib/studentAttendance/broughtForward", async (orig) => ({
  ...(await orig<typeof import("@/lib/studentAttendance/broughtForward")>()),
  loadSectionBroughtForward: async () => new Map([["s", [{ from: "2026-08-01", to: "2026-10-31", rows: [{ subjectId: null, key: "bf:OLD", name: "OLD", code: "OLD", held: 5, attended: 5 }] }]]]),
}));
vi.mock("@/lib/studentAttendance/academicYearWindow", async (orig) => ({
  ...(await orig<typeof import("@/lib/studentAttendance/academicYearWindow")>()),
  loadAcademicYearConfig: async () => ({}), resolveAcademicYearRequest: () => ({}),
}));
vi.mock("@/lib/studentAttendance/heldDenominator", async (orig) => ({
  ...(await orig<typeof import("@/lib/studentAttendance/heldDenominator")>()),
  resolveDenominatorMode: async () => "SUBMITTED",
}));
vi.mock("@/lib/firebase/admin", () => ({
  getAdminDb: () => ({ collection: () => ({ doc: () => ({ get: async () => ({ data: () => ({}) }), collection: (name: string) => {
    const q = {
      where: () => q, select: () => q,
      get: async () => ({ docs: (h.lists[name] ?? []).map((x) => ({ data: () => x })) }),
      doc: (id: string) => ({ id, get: async () => ({ exists: true, data: () => ({ name: "IT-A", year: 2, courseId: "bt" }) }) }),
    };
    return q;
  }, firestore: { getAll: async () => [] } }) }) }),
}));

const columns = async (semester: number) => {
  const { GET } = await import("./route");
  const body = (await (await GET(new Request(`http://x/api?sectionId=x&tillNow=true&semester=${semester}`))).json()) as { subjects: { subjectId: string }[] };
  return body.subjects.map((s) => s.subjectId).sort();
};

describe("section attendance report: one semester's subjects", () => {
  it("places classes and totals with no semester tag by their date", async () => {
    h.lists.teachingAssignments = [assigned("maths"), assigned("os", 4), assigned("stats"), assigned("library")];
    h.lists.studentAttendance = [posted("maths", "2026-11-16"), posted("os", "2026-12-17", 4), posted("stats", "2026-12-18")];
    expect(await columns(4)).toEqual(["library", "os", "stats"]);
    expect(await columns(3)).toEqual(["bf:OLD", "library", "maths"]);
  });
});
