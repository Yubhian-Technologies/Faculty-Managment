import { describe, expect, it, vi } from "vitest";

// Mark Attendance / check-out list a faculty member's classes of the day (facultyDayPeriods). A period of ANOTHER
// semester's timetable (the section moved on; its old slots are still stored) is not a class: it is left out. A
// period with a setup problem (no college timings) is still listed with its reason.

const slot = (id: string, periodNumber: number, extra: Record<string, unknown> = {}) => ({
  slot: { id, assignmentId: `a${id}`, periodNumber, sectionId: "sec1", subjectId: `sub${id}`, facultyId: "f1", subjectName: `S${id}` },
  startTime: `0${periodNumber + 7}:00`, endTime: `0${periodNumber + 7}:50`, closeTime: "17:00", ...extra,
});
vi.mock("@/lib/timetable/currentPeriod", async () => ({
  ...(await vi.importActual<typeof import("@/lib/timetable/currentPeriod")>("@/lib/timetable/currentPeriod")),
  getFacultyPeriodsForDate: async () => [
    slot("old", 2, { unavailableReason: "OTHER_SEMESTER" }),
    slot("now", 3),
    slot("notime", 1, { startTime: "", endTime: "", closeTime: "", unavailableReason: "NO_TIMING" }),
  ],
}));
vi.mock("@/lib/studentAttendance/labAllocation", async () => ({
  ...(await vi.importActual<typeof import("@/lib/studentAttendance/labAllocation")>("@/lib/studentAttendance/labAllocation")),
  loadFacultyAllocations: async () => [],
  getAllocatedPeriodsForDate: async () => [],
}));
vi.mock("@/lib/students/labFacultyWindow", () => ({ loadLabWindows: async () => ({}), facultyActiveOn: () => true }));

import { facultyDayPeriods } from "./checkInRuleServer";

describe("a faculty member's classes of the day", () => {
  it("leaves out another semester's period, keeps a setup problem with its reason", async () => {
    const list = await facultyDayPeriods({} as FirebaseFirestore.Firestore, "c1", "f1", "2026-12-08", { isToday: true, allocations: [] as never });
    expect(list.map((p) => p.slot.id)).toEqual(["now", "notime"]);
    expect(list.find((p) => p.slot.id === "notime")?.unavailableReason).toBe("NO_TIMING");
  });
});
