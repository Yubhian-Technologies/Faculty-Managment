import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { missedPeriods } from "./lateMarkServer";

// Missed Classes and leave substitutes: a period the substitute posted under their own subject is done (not listed);
// one they have not posted yet stays listed, greyed with their name.

const C = "colleges/c1";
const NOW = new Date("2026-12-21T12:00:00Z"); // Monday, 17:30 IST
const DATE = "2026-12-19"; // Saturday

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(NOW); });
afterAll(() => { vi.useRealTimers(); });

describe("missedPeriods with a leave substitute", () => {
  it("drops the period the substitute has submitted and keeps the other one blocked", async () => {
    const fake = new FakeFirestore({ latencyMs: 0 });
    const put = (path: string, data: Record<string, unknown>) => fake.seed(`${C}/${path}`, data);
    put("settings/attendancePosting", { lateMarkDays: 3 });
    put("courseYearTimings/co1_year2", {
      courseId: "co1", year: 2, collegeEndTime: "16:30",
      periods: [1, 3].map((p) => ({ period: p, startTime: `${String(8 + p).padStart(2, "0")}:00`, endTime: `${String(8 + p).padStart(2, "0")}:50` })),
    });
    for (const s of ["secA", "secB"]) put(`sections/${s}`, { name: s, department: "CSE", year: 2, courseId: "co1" });
    const slot = (periodNumber: number, sectionId: string) => ({ facultyId: "f1", day: "SAT", periodNumber, assignmentId: `mine_${sectionId}`, sectionId, subjectId: "sub1", subjectName: "Economics", courseId: "co1", year: 2, department: "CSE" });
    put("timetableSlots/s1", slot(1, "secA"));
    put("timetableSlots/s3", slot(3, "secB"));
    const cover = (timetableSlotId: string, sectionId: string, periodNumber: number) => ({ date: DATE, timetableSlotId, sectionId, periodNumber, substituteFacultyId: "f2", substituteFacultyName: "Colleague" });
    put("leaveRequests/l1", {
      uid: "u1", employeeName: "Me", status: "EXPIRED", leaveType: "CL",
      fromDate: Timestamp.fromDate(new Date(`${DATE}T00:00:00Z`)), toDate: Timestamp.fromDate(new Date(`${DATE}T00:00:00Z`)),
      periodSubstitutions: [cover("s1", "secA", 1), cover("s3", "secB", 3)],
      adjustmentRequests: [{ kind: "SUBSTITUTE", assigneeFacultyId: "f2", periods: ["s1", "s3"].map((timetableSlotId) => ({ date: DATE, timetableSlotId, status: "ACCEPTED" })) }],
    });
    put("teachingAssignments/theirs_secA", { facultyId: "f2", sectionId: "secA", subjectId: "sub2" });
    put(`studentAttendance/theirs_secA_${DATE}_1`, { assignmentId: "theirs_secA", sectionId: "secA", subjectId: "sub2", date: DATE, periodNumber: 1, status: "SUBMITTED", entries: [] });

    const { periods } = await missedPeriods(asFirestore(fake), "c1", { uid: "u1", facultyMemberId: "f1" }, NOW);

    expect(periods.filter((p) => p.date === DATE).map((p) => [p.periodNumber, p.blocked])).toEqual([
      [3, "Colleague is taking this class as your substitute."],
    ]);
  });
});
