import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { closeUnansweredAdjustments } from "@/lib/leave/dailySweep";
import { replaceBlockedReason } from "@/lib/teaching/replaceFaculty";
import { adjustmentsBetween } from "@/lib/dashboard/hodDayReportServer";
import { invalidateClassAdjustmentCache } from "./inForce";
import { createAdjustment } from "./server";
import { slotLockId } from "./rules";

// The readers of an adjustment OTHER than the day's timetable lookup, for a swap whose two legs are on different days:
// the nightly "not answered" sweep, Replace Faculty's "still in force" check and the HOD day report.

const C = "colleges/c1";
const TUE = "2026-10-06";
const WED = "2026-10-07";
const THU = "2026-10-08";
const asDb = (f: FakeFirestore) => f as unknown as FirebaseFirestore.Firestore;
const slot = (over: Record<string, unknown>) => ({ day: "TUE", periodNumber: 1, sectionId: "sec1", courseId: "co1", year: 2, department: "CSE", ...over });

function seed() {
  return new FakeFirestore({
    [`${C}/facultyMembers/fA`]: { legalName: "Asha", department: "CSE", userUid: "uA" },
    [`${C}/facultyMembers/fB`]: { legalName: "Bala", department: "CSE", userUid: "uB" },
    [`${C}/courseYearTimings/co1_year2`]: { courseId: "co1", year: 2, collegeEndTime: "16:00", periods: [{ period: 1, startTime: "09:00", endTime: "10:00" }, { period: 2, startTime: "10:00", endTime: "11:00" }] },
    [`${C}/teachingAssignments/aA`]: { facultyId: "fA", sectionId: "sec1", sectionName: "CSE-A", subjectId: "subA", subjectName: "Maths", courseId: "co1", year: 2, department: "CSE", semester: 3 },
    [`${C}/teachingAssignments/aB`]: { facultyId: "fB", sectionId: "sec1", sectionName: "CSE-A", subjectId: "subB", subjectName: "Physics", courseId: "co1", year: 2, department: "CSE", semester: 3 },
    [`${C}/timetableSlots/slotA_tue1`]: slot({ facultyId: "fA", assignmentId: "aA", day: "TUE", periodNumber: 1, subjectId: "subA", subjectName: "Maths" }),
    [`${C}/timetableSlots/slotB_wed2`]: slot({ facultyId: "fB", assignmentId: "aB", day: "WED", periodNumber: 2, subjectId: "subB", subjectName: "Physics" }),
  });
}

async function pendingSwap(fake: FakeFirestore) {
  return createAdjustment(asDb(fake), "c1", { uid: "uA", name: "Asha", asHod: false }, {
    kind: "SWAP", date: TUE, swapDate: WED, requesterFacultyId: "fA", slotId: "slotA_tue1", toFacultyId: "fB", toAssignmentId: "aB", swapSlotId: "slotB_wed2", swapAssignmentId: "aA",
  });
}
const locks = (f: FakeFirestore) => [...f.docs.keys()].filter((k) => k.startsWith(`${C}/classAdjustmentLocks/`));
const status = (f: FakeFirestore, id: string) => (f.docs.get(`${C}/classAdjustments/${id}`) as { status: string }).status;

describe("cross-day swap: nightly sweep of unanswered requests", () => {
  beforeEach(() => { invalidateClassAdjustmentCache(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-05T04:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  it("is left alone while its earliest day has not passed (even on that day itself)", async () => {
    const fake = seed();
    const { id } = await pendingSwap(fake);
    expect(await closeUnansweredAdjustments(asDb(fake), "c1", new Date("2026-10-06T10:00:00Z"))).toBe(0); // Tuesday evening: date = Tuesday
    expect(status(fake, id)).toBe("PENDING");
    expect(locks(fake)).toHaveLength(2);
  });

  it("is closed once the EARLIER day has passed - and BOTH day locks are released", async () => {
    const fake = seed();
    const { id } = await pendingSwap(fake);
    expect(locks(fake)).toHaveLength(2);
    // Wednesday: Tuesday is over, but Wednesday's leg is still in the future - it can no longer be accepted as a whole
    expect(await closeUnansweredAdjustments(asDb(fake), "c1", new Date("2026-10-07T04:00:00Z"))).toBe(1);
    expect(status(fake, id)).toBe("CANCELLED");
    expect(locks(fake)).toEqual([]);
  });

  it("an ACCEPTED swap is never touched by the sweep", async () => {
    const fake = seed();
    const { id } = await pendingSwap(fake);
    fake.docs.set(`${C}/classAdjustments/${id}`, { ...(fake.docs.get(`${C}/classAdjustments/${id}`) as object), status: "ACCEPTED" });
    expect(await closeUnansweredAdjustments(asDb(fake), "c1", new Date("2026-10-09T04:00:00Z"))).toBe(0);
    expect(status(fake, id)).toBe("ACCEPTED");
  });
});

describe("cross-day swap: Replace Faculty counts it as in force until its LAST day", () => {
  afterEach(() => vi.useRealTimers());

  async function accepted() {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-05T04:00:00Z")); // asked on Monday
    invalidateClassAdjustmentCache();
    const fake = seed();
    const { id } = await pendingSwap(fake);
    fake.docs.set(`${C}/classAdjustments/${id}`, { ...(fake.docs.get(`${C}/classAdjustments/${id}`) as object), status: "ACCEPTED" });
    return fake;
  }

  it("blocks while any leg's day is today or later, releases after the last day", async () => {
    const fake = await accepted();
    vi.setSystemTime(new Date("2026-10-07T04:00:00Z")); // Wednesday: Tuesday leg over, Wednesday leg today
    expect(await replaceBlockedReason(asDb(fake), "c1", "aA", "fA", [])).toMatch(/adjust/i);
    expect(await replaceBlockedReason(asDb(fake), "c1", "aB", "fB", [])).toMatch(/adjust/i);
    vi.setSystemTime(new Date("2026-10-08T04:00:00Z")); // Thursday: both legs over
    expect(await replaceBlockedReason(asDb(fake), "c1", "aA", "fA", [])).toBeNull();
  });
});

describe("cross-day swap: the HOD day report keeps each leg on its own day", () => {
  beforeEach(() => { invalidateClassAdjustmentCache(); vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-10-05T04:00:00Z")); });
  afterEach(() => vi.useRealTimers());

  it("a one-day report shows only that day's leg; a range shows each leg once, found through either date field", async () => {
    const fake = seed();
    await pendingSwap(fake);
    const db = asDb(fake);
    const tue = await adjustmentsBetween(db, "c1", TUE, TUE, null);
    expect(tue).toHaveLength(1);
    expect(tue[0].legs.map((l) => l.slotId)).toEqual(["slotA_tue1"]);
    const wed = await adjustmentsBetween(db, "c1", WED, WED, null);
    expect(wed).toHaveLength(1); // found through `swapDate`
    expect(wed[0].legs.map((l) => l.slotId)).toEqual(["slotB_wed2"]);
    expect(await adjustmentsBetween(db, "c1", THU, THU, null)).toEqual([]);
    const range = await adjustmentsBetween(db, "c1", TUE, WED, null);
    expect(range).toHaveLength(1); // one adjustment, not two
    expect(range[0].legs).toHaveLength(2);
  });

  it("slotLockId stays per day (the two legs never share a lock)", () => {
    const l = { sectionId: "sec1", day: "TUE" as const, periodNumber: 1, fromFacultyId: "fA" };
    expect(slotLockId(TUE, l)).not.toBe(slotLockId(WED, l));
  });
});
