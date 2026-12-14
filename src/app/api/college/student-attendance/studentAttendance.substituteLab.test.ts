import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// A leave substitute covering a LAB who also teaches theory in that section, with a second lab running beside it
// (12/2026: the period became the substitute's theory subject, the batch was lost and marking was refused). They
// must open the absent faculty's lab with only that batch. Real timetable / substitute / batch / clash rules.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  roster: [] as { id: string; rollNumber: string; name: string; labBatch: string }[],
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: "c1", uid: "uG", role: "PANEL_MEMBER" }),
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async () => "fG", resolveSlotOwnerId: async () => "fG" }));
vi.mock("@/lib/studentAttendance/classDay", () => ({ getNoClassReason: async () => null, getNoClassReasonCached: async () => null, getTimetableDay: async () => null, sectionsOffOn: async () => new Map() }));
vi.mock("@/lib/students/sectionRosterCache", () => ({
  fetchSectionStudentsCached: async (_ref: unknown, q: { labBatch?: string }) => h.roster.filter((s) => !q.labBatch || s.labBatch === q.labBatch),
}));
vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));
vi.mock("@/lib/studentAttendance/academicYearWindow", () => ({ resolveAcademicYearForDate: async () => "2026-27" }));
vi.mock("@/lib/leave/periodCoverage", () => ({
  resolveSubstituteSlotsForDate: async () => new Map(["slotH6", "slotH7", "slotH8"].map((id) => [id, { originalFacultyId: "uA", originalFacultyName: "Asha" }])),
}));
vi.mock("@/lib/studentAttendance/onDuty", async () => ({
  ...(await vi.importActual<typeof import("@/lib/studentAttendance/onDuty")>("@/lib/studentAttendance/onDuty")),
  loadOnDutyDay: async () => null,
}));

import { invalidateClassAdjustmentCache } from "@/lib/classAdjustments/inForce";
import { POST } from "./route";

const C = "colleges/c1";
const DATE = "2026-10-06"; // a Tuesday
const slot = (facultyId: string, assignmentId: string, subjectId: string, subjectName: string, periodNumber: number) =>
  ({ facultyId, assignmentId, subjectId, subjectName, periodNumber, day: "TUE", sectionId: "sec1", courseId: "co1", year: 3, department: "ME" });
const post = (assignmentId: string, periodNumber: number) =>
  POST(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ assignmentId, date: DATE, periodNumber }) }));

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-10-06T13:15:00+05:30"));
  invalidateClassAdjustmentCache();
  h.roster = [
    { id: "s1", rollNumber: "1", name: "A", labBatch: "Batch 1" },
    { id: "s2", rollNumber: "2", name: "B", labBatch: "Batch 2" },
  ];
  h.db = new FakeFirestore({
    [`${C}/sections/sec1`]: { department: "ME", name: "A", year: 3, courseId: "co1" },
    [`${C}/courseYearTimings/co1_year3`]: { courseId: "co1", year: 3, collegeEndTime: "17:00", periods: [{ period: 6, startTime: "13:00", endTime: "13:50" }, { period: 7, startTime: "13:50", endTime: "14:40" }, { period: 8, startTime: "14:40", endTime: "15:30" }] },
    [`${C}/subjects/subH`]: { type: "PRACTICAL" },
    [`${C}/subjects/subR`]: { type: "PRACTICAL" },
    [`${C}/subjects/subM`]: { type: "THEORY" },
    [`${C}/teachingAssignments/aH`]: { facultyId: "fA", facultyName: "Asha", sectionId: "sec1", sectionName: "A", subjectId: "subH", subjectName: "Heat Transfer Lab", subjectCode: "HT", subjectType: "PRACTICAL" },
    [`${C}/teachingAssignments/aG`]: { facultyId: "fG", facultyName: "Gopal", sectionId: "sec1", sectionName: "A", subjectId: "subM", subjectName: "AI and ML", subjectCode: "AI", subjectType: "THEORY" },
    ...Object.fromEntries([6, 7, 8].flatMap((n) => [
      [`${C}/timetableSlots/slotH${n}`, slot("fA", "aH", "subH", "Heat Transfer Lab", n)],
      [`${C}/timetableSlots/slotR${n}`, slot("fR", "aR", "subR", "Robotics Lab", n)],
    ])),
    [`${C}/sectionLabBatchSettings/sec1_subH`]: { batchWise: true, batchByFaculty: { fA: "Batch 1" } },
    [`${C}/sectionLabBatchSettings/sec1_subR`]: { batchWise: true, batchByFaculty: { fR: "Batch 2" } },
    [`${C}/facultyMembers/fG`]: { legalName: "Gopal" },
  });
});
afterEach(() => vi.useRealTimers());

describe("POST student-attendance: leave substitute on a lab", () => {
  it("opens all three periods of the absent faculty's lab with only that lab's batch", async () => {
    for (const n of [6, 7, 8]) {
      const res = await post("aH", n);
      expect(res.status).toBe(201);
      const stored = h.db.get(`${C}/studentAttendance/aH_${DATE}_${n}`) as { entries: { studentId: string }[] };
      expect(stored).toMatchObject({ subjectName: "Heat Transfer Lab", labBatch: "Batch 1", facultyId: "uG", substituteForFacultyName: "Asha", attendanceOnly: true });
      expect(stored.entries.map((e) => e.studentId)).toEqual(["s1"]);
    }
  });

  it("can't record the covered lab period under the substitute's own theory subject", async () => {
    const res = await post("aG", 6);
    expect(res.status).toBe(403);
    expect(h.db.get(`${C}/studentAttendance/aG_${DATE}_6`)).toBeUndefined();
  });
});
