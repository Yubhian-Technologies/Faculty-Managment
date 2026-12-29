import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// GET student-attendance/my-day: a past day's classes on the Faculty dashboard (the date box), view only.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  periods: [] as unknown[],
  held: new Map<string, string>(),
  closed: null as string | null,
  shared: null as null | { facultyName: string },
}));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "u1", role: "PANEL_MEMBER" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveSlotOwnerId: async () => "f1" }));
vi.mock("@/lib/leave/dayCounter", () => ({ nowInIndia: () => ({ dateISO: "2026-12-27", timeHHMM: "10:00", date: new Date() }) }));
vi.mock("@/lib/studentAttendance/classDay", () => ({ getNoClassReason: async () => h.closed }));
vi.mock("@/lib/timetable/currentPeriod", () => ({ getFacultyPeriodsForDate: async () => h.periods }));
vi.mock("@/lib/leave/heldBySubstitute", () => ({ periodsHeldBySubstitute: async () => h.held }));
vi.mock("@/lib/students/labBatchMode", () => ({ loadLabBatchModes: async () => ({}), effectiveLabBatch: () => undefined }));
vi.mock("@/lib/studentAttendance/labClash", () => ({
  loadSubmittedForSectionsOnDate: async () => [],
  findSharedSubmittedSession: () => (h.shared ? { assignmentId: "a9", periodNumber: 2, facultyName: h.shared.facultyName } : null),
}));
vi.mock("@/lib/openElectives/groupPeriods", () => ({ electivePeriodsFrom: async () => [], isElectiveSlot: () => false }));
vi.mock("@/lib/programmes/rules", () => ({ isProgramme: () => false }));
vi.mock("@/lib/programmes/marking", () => ({ programmeTodayPeriods: async () => [] }));

import { GET } from "./my-day/route";

const DAY = "2026-12-24";
const period = (n: number, assignmentId: string, start: string) => ({
  slot: { id: `s${n}`, assignmentId, periodNumber: n, subjectName: `Subject ${n}`, sectionId: "sec1", subjectId: "sub1", facultyId: "f1", classroom: null },
  startTime: start, endTime: start.replace(/:\d\d$/, ":50"), closeTime: "16:30",
});
const get = (date: string) => GET(new Request(`http://x/api/college/student-attendance/my-day?date=${date}`));

beforeEach(() => {
  h.db = new FakeFirestore({
    "colleges/c1/teachingAssignments/a1": { sectionName: "CSE-A" },
    "colleges/c1/teachingAssignments/a2": { sectionName: "CSE-B" },
    [`colleges/c1/studentAttendance/a1_${DAY}_1`]: { status: "SUBMITTED" },
    [`colleges/c1/studentAttendance/a2_${DAY}_2`]: { status: "DRAFT" },
  });
  h.periods = [period(2, "a2", "10:00"), period(1, "a1", "09:00")];
  h.held = new Map();
  h.closed = null;
  h.shared = null;
});

describe("a past day's classes on the Faculty dashboard", () => {
  it("lists the day's classes in time order with whether each was posted", async () => {
    const res = await get(DAY);
    expect(res.status).toBe(200);
    const body = await res.json() as { classes: { periodNumber: number; sectionName: string; posted: boolean }[] };
    expect(body.classes.map((c) => [c.periodNumber, c.sectionName, c.posted])).toEqual([[1, "CSE-A", true], [2, "CSE-B", false]]);
  });

  it("a shared lab posted by the co-faculty counts as posted, by them", async () => {
    h.shared = { facultyName: "Dr. Rao" };
    const body = await (await get(DAY)).json() as { classes: { periodNumber: number; posted: boolean; postedBy: string | null }[] };
    expect(body.classes.find((c) => c.periodNumber === 2)).toMatchObject({ posted: true, postedBy: "Dr. Rao" });
  });

  it("a class a leave substitute held (and did not post under this subject) is not listed", async () => {
    h.held = new Map([["s2", "sub-faculty"]]);
    const body = await (await get(DAY)).json() as { classes: { periodNumber: number }[] };
    expect(body.classes.map((c) => c.periodNumber)).toEqual([1]);
  });

  it("a holiday says why there were no classes", async () => {
    h.closed = "Christmas Eve";
    expect(await (await get(DAY)).json()).toMatchObject({ classes: [], noClassReason: "Christmas Eve" });
  });

  it("today, a later day or a bad date is refused", async () => {
    for (const d of ["2026-12-27", "2026-12-28", "24-12-2026"]) expect((await get(d)).status).toBe(400);
  });
});
