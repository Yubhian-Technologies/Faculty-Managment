import { describe, expect, it, vi } from "vitest";

// The day view's subject percentage for a subject taught partly in lab batches.
const session = (date: string, periodNumber: number, students: [string, string][]) => ({
  assignmentId: "a1", sectionId: "sec", sectionName: "A", subjectId: "rs", subjectName: "Remote Sensing", facultyId: "fac", status: "SUBMITTED",
  date, periodNumber, totalStudents: students.length, presentCount: students.filter(([, st]) => st === "PRESENT").length,
  entries: students.map(([studentId, status]) => ({ studentId, rollNumber: studentId, name: studentId, status })),
});
const sessions = [
  session("2026-12-17", 5, [["b2", "PRESENT"]]),
  session("2026-12-17", 6, [["b2", "PRESENT"]]),
  session("2026-12-18", 1, [["b1", "PRESENT"], ["b2", "PRESENT"]]),
  session("2026-12-18", 5, [["b1", "PRESENT"]]),
  session("2026-12-18", 6, [["b1", "ABSENT"]]),
];
const query = { where: () => query, get: async () => ({ docs: sessions.map((s) => ({ data: () => s })) }) };
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ uid: "fac", collegeId: "c", role: "PANEL_MEMBER" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => ({ collection: () => ({ doc: () => ({ collection: () => query }) }) }) }));

describe("class work records day view", () => {
  it("counts each student out of their own classes only, not the other batch's", async () => {
    const { GET } = await import("./route");
    const res = await GET(new Request("http://x/api?sectionId=sec&year=2026&month=12&date=2026-12-18"));
    const body = (await res.json()) as { subjects: { percentageByStudent: Record<string, number> }[] };
    expect(body.subjects[0].percentageByStudent).toEqual({ b1: 67, b2: 100 });
  });
});
