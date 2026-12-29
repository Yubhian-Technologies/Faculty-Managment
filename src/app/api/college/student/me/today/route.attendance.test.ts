import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { seedStudentWorld, SUNDAY, WEDNESDAY } from "@/test-support/studentSectionWorld";
import { programmeAttendanceId } from "@/lib/programmes/rules";
import type { TodayAttendance } from "@/lib/studentAttendance/todayStatus";

// GET student/me/today?view=attendance: the student's mark per period, and what it reads. Wednesday 16/12/2026, 10:30 IST
// (periods start 09:00, 10:00, 11:00 ...).

let fake: FakeFirestore;
let caller = { uid: "u1", role: "STUDENT", collegeId: "c1" };
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => caller }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(WEDNESDAY); fake = new FakeFirestore({ latencyMs: 0 }); });

const C = "colleges/c1";
const DATE = "2026-12-16";
type Entry = { studentId: string; status: string | null; locked?: string; lockLabel?: string };
const mark = (id: string, periodNumber: number, subjectId: string, entries: Entry[], extra: Record<string, unknown> = {}) =>
  fake.seed(`${C}/studentAttendance/${id}`, {
    status: "SUBMITTED", sectionId: "secA", date: DATE, periodNumber, subjectId, subjectName: `Subject ${subjectId}`, subjectCode: subjectId.toUpperCase(),
    facultyName: `Took ${id}`, entries: entries.map((e) => ({ name: "X", rollNumber: "R", ...e })), ...extra,
  });

async function fresh() {
  vi.resetModules();
  const { GET } = await import("./route");
  return async (uid: string, query = "?view=attendance") => {
    caller = { ...caller, uid };
    const before = fake.readCount;
    const res = await GET(new Request(`http://x/api/college/student/me/today${query}`));
    const body = (await res.json()) as { attendance?: TodayAttendance; periods?: unknown[] };
    return { status: res.status, body, reads: fake.readCount - before };
  };
}
const line = (a?: TodayAttendance) => (a?.rows ?? []).map((r) => `${r.periodNumber}:${r.code}:${r.status}${r.note ? `(${r.note})` : ""}`);

describe("student/me/today?view=attendance", () => {
  it("shows each mark, a draft as not marked, later periods as upcoming", async () => {
    seedStudentWorld(fake, { labSettings: "none" });
    mark("a", 1, "m1", [{ studentId: "s1", status: "PRESENT" }, { studentId: "s2", status: "ABSENT" }]);
    mark("b", 2, "m2", [{ studentId: "s1", status: "PRESENT" }], { status: "DRAFT" });
    mark("other", 2, "m2", [{ studentId: "s1", status: "ABSENT" }], { date: "2026-12-15" });
    const get = await fresh();
    const one = await get("u1");
    expect(one.status).toBe(200);
    expect(line(one.body.attendance)).toEqual(["1:S-m1:PRESENT", "2:S-m2:NOT_MARKED", "3:S-m3:UPCOMING", "4:S-m4:UPCOMING", "5:S-l1:UPCOMING", "6:S-l1:UPCOMING", "7:S-l2:UPCOMING"]);
    expect(one.body.attendance!.rows[0]).toMatchObject({ faculty: "Took a", startTime: "09:00", room: "R1" });
    expect(one.body.attendance!.summary).toEqual({ held: 1, attended: 1, present: 1, absent: 0, permission: 0, notMarked: 1, upcoming: 5 });
    expect(one.body.periods).toBeUndefined();
    const two = await get("u2");
    expect(line(two.body.attendance)[0]).toBe("1:S-m1:ABSENT");
    expect(JSON.stringify(two.body)).not.toContain('"s1"'); // a classmate's mark never leaves the server
  });

  it("permission counts as attended; a gate pass and a unit permission say why", async () => {
    vi.setSystemTime(new Date("2026-12-16T11:00:00Z"));
    seedStudentWorld(fake, { labSettings: "none" });
    mark("a", 1, "m1", [{ studentId: "s1", status: "ON_DUTY" }]);
    mark("b", 2, "m2", [{ studentId: "s1", status: "ABSENT", locked: "GATE_PASS" }]);
    mark("c", 3, "m3", [{ studentId: "s1", status: "PRESENT", locked: "UNIT", lockLabel: "NSS" }]);
    const { body } = await (await fresh())("u1");
    expect(line(body.attendance).slice(0, 4)).toEqual(["1:S-m1:ON_DUTY", "2:S-m2:ABSENT(Approved Exit)", "3:S-m3:PRESENT(Unit Permission (NSS))", "4:S-m4:NOT_MARKED"]);
    expect(body.attendance!.summary).toMatchObject({ held: 3, attended: 2, permission: 1, absent: 1 });
  });

  it("a swapped class shows the subject really taken; a session without the student is not theirs", async () => {
    seedStudentWorld(fake, { labSettings: "none" });
    mark("swap", 1, "m4", [{ studentId: "s1", status: "PRESENT" }]);
    mark("batch2", 2, "m2", [{ studentId: "s2", status: "PRESENT" }], { labBatch: "Batch 2" });
    const { body } = await (await fresh())("u1");
    expect(line(body.attendance).slice(0, 2)).toEqual(["1:S-m4:PRESENT", "2:S-m2:NOT_MARKED"]);
  });

  it("an elective shows only the student's own batch; an Honors period is read by id and left out of the totals", async () => {
    vi.setSystemTime(new Date("2026-12-16T11:00:00Z"));
    seedStudentWorld(fake, { labSettings: "none", extras: true });
    fake.seed(`${C}/openElectiveEnrollments/e1`, { studentId: "s1", academicYear: "2026-27", semester: 3, groupId: "g1", subjectId: "el2", electiveBatch: "E2" });
    fake.seed(`${C}/openElectiveEnrollments/e2`, { studentId: "s1", academicYear: "2026-27", semester: 3, groupId: "prog_h", subjectId: "m4", electiveBatch: "1", programme: "HONORS" });
    fake.seed(`${C}/timetableSlots/hon`, { sectionId: "secA", day: "WED", periodNumber: 7, subjectId: "m4", subjectName: "Honors Subject", semester: 3, academicYear: "2026-27", electiveGroupId: "prog_h", electiveBatch: "1", programme: "HONORS" });
    fake.seed(`${C}/programmeAttendance/${programmeAttendanceId("prog_h", "2026-27", 3, DATE, 7)}`, { status: "SUBMITTED", periodNumber: 7, subjectId: "m4", subjectName: "Honors Subject", facultyName: "H", entries: [{ studentId: "s1", status: "PRESENT" }] });
    const { body } = await (await fresh())("u1");
    const rows = line(body.attendance);
    expect(rows.some((r) => r.includes("EL1"))).toBe(false);
    expect(rows).toContain("3:E-2:NOT_MARKED");
    expect(body.attendance!.rows.find((r) => r.programme)).toMatchObject({ periodNumber: 7, status: "PRESENT" });
    expect(body.attendance!.summary.held).toBe(0);
  });

  it("reads: the section's marks once for its students, none before the first period, on Sunday, or for the plain view", async () => {
    seedStudentWorld(fake, { labSettings: "none" });
    const plain = await (await fresh())("u1", "");
    for (let p = 1; p <= 2; p++) mark(`p${p}`, p, `m${p}`, [{ studentId: "s1", status: "PRESENT" }, { studentId: "s2", status: "PRESENT" }]);
    expect((await (await fresh())("u1", "")).reads).toBe(plain.reads);

    const get = await fresh();
    const first = await get("u1");
    const classmate = await get("u2");
    console.log(`READCOST today plain ${plain.reads}, attendance first ${first.reads}, classmate ${classmate.reads}`);
    expect(first.reads).toBeLessThanOrEqual(plain.reads + 2); // one per marked period
    expect(classmate.reads).toBeLessThanOrEqual(first.reads - 2);

    vi.setSystemTime(new Date("2026-12-16T03:00:00Z")); // 08:30 IST
    expect((await (await fresh())("u1")).reads).toBeLessThanOrEqual(plain.reads);
    vi.setSystemTime(SUNDAY);
    const sunday = await (await fresh())("u1");
    expect(sunday.body.attendance).toBeUndefined();
    expect(sunday.reads).toBeLessThan(plain.reads);
  });
});
