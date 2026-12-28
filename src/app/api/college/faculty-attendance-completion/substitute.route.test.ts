import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Faculty Attendance Completion and leave substitutes (lib/leave/heldBySubstitute.ts). Real route.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "uP", role: "PRINCIPAL" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/studentAttendance/classDay", () => ({ getNoClassReason: async () => null, getNoClassReasonCached: async () => null, getTimetableDay: async () => null, sectionsOffOn: async () => new Map() }));

import { invalidateSubstitutionCache } from "@/lib/leave/periodCoverage";
import { GET } from "./route";

const C = "colleges/c1";
const DATE = "2026-10-06"; // a Tuesday
const slot = (assignmentId: string, periodNumber: number) =>
  ({ facultyId: "fA", assignmentId, sectionId: "sec1", subjectId: "subA", subjectName: "Thermodynamics", periodNumber, day: "TUE", courseId: "co1", year: 3, department: "ME" });

type Row = { periodNumber: number; status: string; substituteName: string | null };
const report = async (query: string) => (await GET(new Request(`http://localhost/x?${query}`))).json();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(`${DATE}T16:00:00+05:30`));
  invalidateSubstitutionCache("c1");
  h.db = new FakeFirestore({
    [`${C}/courseYearTimings/co1_year3`]: { courseId: "co1", year: 3, collegeEndTime: "17:00", periods: [{ period: 1, startTime: "09:00", endTime: "09:50" }, { period: 2, startTime: "10:00", endTime: "10:50" }, { period: 3, startTime: "11:00", endTime: "11:50" }] },
    [`${C}/sections/sec1`]: { department: "ME", name: "A", year: 3, courseId: "co1" },
    [`${C}/facultyMembers/fA`]: { legalName: "Asha", userUid: "uA", department: "ME", status: "ACTIVE" },
    [`${C}/teachingAssignments/aA`]: { facultyId: "fA", sectionId: "sec1", sectionName: "A", subjectId: "subA", department: "ME" },
    [`${C}/timetableSlots/s1`]: slot("aA", 1),
    [`${C}/timetableSlots/s2`]: slot("aA", 2),
    [`${C}/timetableSlots/s3`]: slot("aA", 3),
    // Periods 1 and 2 have a substitute; period 2 was posted under Asha (attendance only). Period 3 is Asha's own.
    [`${C}/leaveRequests/l1`]: {
      status: "APPROVED", uid: "uA", employeeName: "Asha", toDate: new Date(`${DATE}T00:00:00Z`),
      periodSubstitutions: [1, 2].map((p) => ({ date: DATE, day: "TUE", periodNumber: p, timetableSlotId: `s${p}`, sectionId: "sec1", subjectId: "subA", subjectName: "Thermodynamics", substituteFacultyId: "fB", substituteFacultyName: "Bala" })),
    },
    [`${C}/studentAttendance/aA_${DATE}_2`]: { assignmentId: "aA", sectionId: "sec1", subjectId: "subA", date: DATE, periodNumber: 2, status: "SUBMITTED", entries: [] },
  });
});
afterEach(() => vi.useRealTimers());

describe("attendance completion for a faculty member with a leave substitute", () => {
  it("shows the day's substitute periods as theirs and keeps the one posted under this person", async () => {
    const { periods } = (await report(`date=${DATE}&facultyId=fA`)) as { periods: Row[] };
    expect(periods.map((p) => [p.periodNumber, p.status === "WITH_SUBSTITUTE", p.substituteName])).toEqual([[1, true, "Bala"], [2, false, null], [3, false, null]]);
  });

  it("leaves an unposted substitute period out of the counts", async () => {
    const range = (await report(`facultyId=fA&from=${DATE}&to=${DATE}`)) as { totalPeriods: number; notMarked: number };
    expect(range.totalPeriods).toBe(2);
    const all = (await report(`all=true&date=${DATE}`)) as { rows: { facultyId: string; totalPeriods: number }[] };
    expect(all.rows.find((r) => r.facultyId === "fA")?.totalPeriods).toBe(2);
  });
});
