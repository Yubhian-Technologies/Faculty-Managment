import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { getFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import { waitingAdjustmentClash } from "@/lib/leave/adjustmentClash";
import { classAdjustmentLegsBetween, classAdjustmentLegsOn, invalidateClassAdjustmentCache } from "./inForce";
import { actOn, buildOptions, createAdjustment, describe as describeAdjustment, AdjustmentError } from "./server";
import { adjustmentDates, lastDateOf, legDateOf, returnDateProblem, slotLockId, storedDates } from "./rules";
import type { ClassAdjustment } from "@/types";

// A swap whose two periods are on DIFFERENT days (the requester picks a return date). Each leg carries its own `date`;
// `ClassAdjustment.date` is the earlier day and `swapDate` the later one. Every day is judged on its own, the two legs
// are created / accepted / cancelled together, and each leg applies only on its own day.

const C = "colleges/c1";
const TODAY = "2026-10-05"; // a Monday, 09:30 IST
const MON = "2026-10-05";
const TUE = "2026-10-06";
const WED = "2026-10-07";

const asha = { uid: "uA", name: "Asha", facultyId: "fA", hodDepartments: [] as string[] };
const bala = { uid: "uB", name: "Bala", facultyId: "fB", hodDepartments: [] as string[] };
const actor = { uid: "uA", name: "Asha", asHod: false };

const slot = (over: Record<string, unknown>) => ({
  day: "TUE", periodNumber: 1, sectionId: "sec1", courseId: "co1", year: 2, department: "CSE", ...over,
});

function seedDocs(extra: Record<string, Record<string, unknown>> = {}): Record<string, Record<string, unknown>> {
  return {
    [`${C}/facultyMembers/fA`]: { legalName: "Asha", department: "CSE", userUid: "uA" },
    [`${C}/facultyMembers/fB`]: { legalName: "Bala", department: "CSE", userUid: "uB" },
    [`${C}/courseYearTimings/co1_year2`]: {
      courseId: "co1", year: 2, collegeEndTime: "16:00",
      periods: [{ period: 1, startTime: "09:00", endTime: "10:00" }, { period: 2, startTime: "10:00", endTime: "11:00" }, { period: 3, startTime: "11:00", endTime: "12:00" }],
    },
    // Both teach section sec1: Asha Maths, Bala Physics - so each can take the other's period with their OWN subject.
    [`${C}/teachingAssignments/aA`]: { facultyId: "fA", sectionId: "sec1", sectionName: "CSE-A", subjectId: "subA", subjectName: "Maths", courseId: "co1", year: 2, department: "CSE", semester: 3 },
    [`${C}/teachingAssignments/aB`]: { facultyId: "fB", sectionId: "sec1", sectionName: "CSE-A", subjectId: "subB", subjectName: "Physics", courseId: "co1", year: 2, department: "CSE", semester: 3 },
    // Asha's Tuesday period 1, Bala's Wednesday period 2 (and his Monday period 2, for a return day EARLIER than the first).
    [`${C}/timetableSlots/slotA_tue1`]: slot({ facultyId: "fA", assignmentId: "aA", day: "TUE", periodNumber: 1, subjectId: "subA", subjectName: "Maths" }),
    [`${C}/timetableSlots/slotB_wed2`]: slot({ facultyId: "fB", assignmentId: "aB", day: "WED", periodNumber: 2, subjectId: "subB", subjectName: "Physics" }),
    [`${C}/timetableSlots/slotB_mon2`]: slot({ facultyId: "fB", assignmentId: "aB", day: "MON", periodNumber: 2, subjectId: "subB", subjectName: "Physics" }),
    ...extra,
  };
}

const crossInput = (over: Record<string, unknown> = {}) => ({
  kind: "SWAP" as const, date: TUE, swapDate: WED, requesterFacultyId: "fA", slotId: "slotA_tue1",
  toFacultyId: "fB", toAssignmentId: "aB", swapSlotId: "slotB_wed2", swapAssignmentId: "aA", ...over,
});

const adjustments = (fake: FakeFirestore) =>
  [...fake.docs.entries()].filter(([k]) => k.startsWith(`${C}/classAdjustments/`)).map(([k, v]) => ({ id: k.split("/").pop()!, ...(v as unknown as ClassAdjustment) }));
const locks = (fake: FakeFirestore) =>
  [...fake.docs.entries()].filter(([k]) => k.startsWith(`${C}/classAdjustmentLocks/`)).map(([k, v]) => ({ id: k.split("/").pop()!, date: (v as { date: string }).date }));
const asDb = (fake: FakeFirestore) => fake as unknown as FirebaseFirestore.Firestore;
const nowIS = (iso: string) => { vi.setSystemTime(new Date(iso)); invalidateClassAdjustmentCache(); };

async function create(fake: FakeFirestore, over: Record<string, unknown> = {}) {
  return createAdjustment(asDb(fake), "c1", actor, crossInput(over));
}

describe("cross-day swap: pure rules", () => {
  it("legDateOf: a leg's own day, else the adjustment's (records made before this feature)", () => {
    expect(legDateOf({ date: TUE }, {})).toBe(TUE);
    expect(legDateOf({ date: TUE }, { date: WED })).toBe(WED);
  });

  it("lastDateOf / adjustmentDates / storedDates: the earlier day in `date`, the later in `swapDate`", () => {
    expect(storedDates(TUE, WED)).toEqual({ date: TUE, swapDate: WED });
    expect(storedDates(WED, TUE)).toEqual({ date: TUE, swapDate: WED });
    expect(storedDates(TUE, TUE)).toEqual({ date: TUE });
    expect(storedDates(TUE)).toEqual({ date: TUE });
    expect(lastDateOf({ date: TUE })).toBe(TUE);
    expect(lastDateOf({ date: TUE, swapDate: WED })).toBe(WED);
    expect(adjustmentDates({ date: TUE, legs: [{ date: WED }, { date: TUE }] })).toEqual([TUE, WED]);
    expect(adjustmentDates({ date: TUE, legs: [{}, {}] })).toEqual([TUE]);
  });

  it("returnDateProblem judges the return day by itself: today .. 14 days, a real date", () => {
    expect(returnDateProblem(TODAY, TODAY)).toBeNull();
    expect(returnDateProblem("2026-10-19", TODAY)).toBeNull();
    expect(returnDateProblem("2026-10-20", TODAY)).toMatch(/14 days/);
    expect(returnDateProblem("2026-10-04", TODAY)).toMatch(/today or a later date/);
    expect(returnDateProblem("", TODAY)).toMatch(/Select a date/);
    expect(returnDateProblem("2026-13-45", TODAY)).toMatch(/Select a date/);
    expect(returnDateProblem("2030-01-01", TODAY, null)).toBeNull(); // an HOD arranging: no limit
  });

  it("describe names the day of each period of a two-day swap, one date for a same-day one", () => {
    const l = (date: string, p: number) => ({ date, sectionName: "CSE-A", periodNumber: p, toFacultyName: "X", toSubjectName: "S" }) as never;
    expect(describeAdjustment({ date: TUE, swapDate: WED, legs: [l(TUE, 1), l(WED, 2)] })).toBe("06/10/2026: CSE-A Period 1 to X (S); 07/10/2026: CSE-A Period 2 to X (S)");
    expect(describeAdjustment({ date: TUE, legs: [l(TUE, 1), l(TUE, 2)] })).toBe("06/10/2026 - CSE-A Period 1 to X (S); CSE-A Period 2 to X (S)");
  });
});

describe("cross-day swap: options", () => {
  beforeEach(() => { invalidateClassAdjustmentCache(); vi.useFakeTimers({ toFake: ["Date"] }); nowIS("2026-10-05T04:00:00Z"); });
  afterEach(() => vi.useRealTimers());

  it("the colleague's swap periods are read on the RETURN day, not on the first day", async () => {
    const db = asDb(new FakeFirestore(seedDocs()));
    const sameDay = await buildOptions(db, "c1", "fA", TUE);
    expect(sameDay.periods[0].candidates[0].swaps).toEqual([]); // Bala has nothing on Tuesday
    const cross = await buildOptions(db, "c1", "fA", TUE, { swapDate: WED });
    const swaps = cross.periods[0].candidates[0].swaps;
    expect(swaps.map((s) => [s.slotId, s.periodNumber, s.blocked])).toEqual([["slotB_wed2", 2, null]]);
    expect(swaps[0].myAssignments).toEqual([{ id: "aA", subjectName: "Maths" }]);
  });

  it("a return day equal to the first day is the ordinary same-day swap", async () => {
    const fake = new FakeFirestore(seedDocs({ [`${C}/timetableSlots/slotB_tue2`]: slot({ facultyId: "fB", assignmentId: "aB", day: "TUE", periodNumber: 2, subjectId: "subB", subjectName: "Physics" }) }));
    const same = await buildOptions(asDb(fake), "c1", "fA", TUE, { swapDate: TUE });
    expect(same.periods[0].candidates[0].swaps.map((s) => s.slotId)).toEqual(["slotB_tue2"]);
  });

  it("the return day is validated by itself: past, too far ahead, not a date", async () => {
    const db = asDb(new FakeFirestore(seedDocs()));
    await expect(buildOptions(db, "c1", "fA", TUE, { swapDate: "2026-10-04" })).rejects.toThrow(/today or a later date/);
    await expect(buildOptions(db, "c1", "fA", TUE, { swapDate: "2026-10-20" })).rejects.toThrow(/14 days/);
    await expect(buildOptions(db, "c1", "fA", TUE, { swapDate: "soon" })).rejects.toThrow(/Select a date/);
    // an HOD arranging has no limit on either day
    await expect(buildOptions(db, "c1", "fA", TUE, { swapDate: "2026-11-30", noLimit: true })).resolves.toBeTruthy();
    // and the FIRST day keeps its own check whatever the return day is
    await expect(buildOptions(db, "c1", "fA", "2026-10-04", { swapDate: WED })).rejects.toThrow(/today or a later date/);
  });

  it("a return day with no classes (not a working day) gives no swaps and says why", async () => {
    const fake = new FakeFirestore(seedDocs({ [`${C}/settings/timetableRules`]: { workingDays: ["MON", "TUE", "THU", "FRI", "SAT"] } }));
    const r = await buildOptions(asDb(fake), "c1", "fA", TUE, { swapDate: WED });
    expect(r.swapNoClassReason).toBeTruthy();
    expect(r.periods[0].candidates[0].swaps).toEqual([]);
  });

  it("the requester is blocked on the return day when busy then, and the colleague when away", async () => {
    const busy = new FakeFirestore(seedDocs({ [`${C}/timetableSlots/slotA_wed2`]: slot({ facultyId: "fA", assignmentId: "aA", day: "WED", periodNumber: 2, subjectId: "subA", subjectName: "Maths" }) }));
    const a = await buildOptions(asDb(busy), "c1", "fA", TUE, { swapDate: WED });
    expect(a.periods[0].candidates[0].swaps[0].blocked).toMatch(/ASHA is teaching Maths/);

    const away = new FakeFirestore(seedDocs({
      [`${C}/leaveRequests/l1`]: { uid: "uB", status: "APPROVED", fromDate: new Date("2026-10-07T00:00:00Z"), toDate: new Date("2026-10-07T00:00:00Z"), isHalfDay: false },
    }));
    const b = await buildOptions(asDb(away), "c1", "fA", TUE, { swapDate: WED });
    // away at the return period: not offered as a free swap (blocked) - or, if the whole day is leave, not listed at all
    const swaps = b.periods[0].candidates[0]?.swaps ?? [];
    expect(swaps.every((s) => !!s.blocked)).toBe(true);
  });

  it("a return period already locked in another adjustment, or already marked, is blocked", async () => {
    const lockedFake = new FakeFirestore(seedDocs({
      [`${C}/classAdjustmentLocks/${slotLockId(WED, { sectionId: "sec1", day: "WED", periodNumber: 2, fromFacultyId: "fB" })}`]: { date: WED, adjustmentId: "other" },
    }));
    const a = await buildOptions(asDb(lockedFake), "c1", "fA", TUE, { swapDate: WED });
    expect(a.periods[0].candidates[0].swaps[0].blocked).toMatch(/already in an adjustment/);

    const markedFake = new FakeFirestore(seedDocs({ [`${C}/studentAttendance/aB_${WED}_2`]: { status: "SUBMITTED" } }));
    const b = await buildOptions(asDb(markedFake), "c1", "fA", TUE, { swapDate: WED });
    expect(b.periods[0].candidates[0].swaps[0].blocked).toMatch(/Attendance is already taken/);
  });

  it("a return period that has already started today is blocked", async () => {
    nowIS("2026-10-05T05:00:00Z"); // 10:30 IST on Monday, Bala's Monday period 2 started at 10:00
    const db = asDb(new FakeFirestore(seedDocs()));
    const r = await buildOptions(db, "c1", "fA", TUE, { swapDate: MON });
    expect(r.periods[0].candidates[0].swaps[0].blocked).toMatch(/already started/);
  });
});

describe("cross-day swap: create", () => {
  beforeEach(() => { invalidateClassAdjustmentCache(); vi.useFakeTimers({ toFake: ["Date"] }); nowIS("2026-10-05T04:00:00Z"); });
  afterEach(() => vi.useRealTimers());

  it("stores ONE adjustment: date = earlier day, swapDate = later day, each leg on its own day, a lock per leg day", async () => {
    const fake = new FakeFirestore(seedDocs());
    const r = await create(fake);
    expect(r.status).toBe("PENDING");
    const [a] = adjustments(fake);
    expect(adjustments(fake)).toHaveLength(1);
    expect([a.kind, a.date, a.swapDate]).toEqual(["SWAP", TUE, WED]);
    expect(a.legs.map((l) => [l.date, l.slotId, l.fromFacultyId, l.toFacultyId, l.toAssignmentId])).toEqual([
      [TUE, "slotA_tue1", "fA", "fB", "aB"], [WED, "slotB_wed2", "fB", "fA", "aA"],
    ]);
    expect(locks(fake).map((l) => l.date).sort()).toEqual([TUE, WED]);
    expect(adjustmentDates(a)).toEqual([TUE, WED]);
  });

  it("a return day EARLIER than the first day: the adjustment starts at the earlier day, legs keep their order", async () => {
    const fake = new FakeFirestore(seedDocs());
    await create(fake, { swapDate: MON, swapSlotId: "slotB_mon2" });
    const [a] = adjustments(fake);
    expect([a.date, a.swapDate]).toEqual([MON, TUE]);
    expect(a.legs.map((l) => l.date)).toEqual([TUE, MON]); // legs[0] is still the requester's period
  });

  it("a notice names both days", async () => {
    const fake = new FakeFirestore(seedDocs());
    await create(fake);
    const note = [...fake.docs.entries()].find(([k]) => k.includes("/notifications/"));
    expect(JSON.stringify(note?.[1] ?? "")).toMatch(/06\/10\/2026.*07\/10\/2026/);
  });

  it("a return day equal to the first day is stored as an ordinary same-day swap (no swapDate)", async () => {
    const fake = new FakeFirestore(seedDocs({ [`${C}/timetableSlots/slotB_tue2`]: slot({ facultyId: "fB", assignmentId: "aB", day: "TUE", periodNumber: 2, subjectId: "subB", subjectName: "Physics" }) }));
    await create(fake, { swapDate: TUE, swapSlotId: "slotB_tue2" });
    const [a] = adjustments(fake);
    expect(a.swapDate).toBeUndefined();
    expect(a.legs.map((l) => l.date)).toEqual([TUE, TUE]);
  });

  it("each day is validated independently: past / too far / invalid return day, and a return day on an Adjust", async () => {
    const fake = new FakeFirestore(seedDocs());
    await expect(create(fake, { swapDate: "2026-10-04" })).rejects.toThrow(/today or a later date/);
    await expect(create(fake, { swapDate: "2026-10-20" })).rejects.toThrow(/14 days/);
    await expect(create(fake, { swapDate: "garbage" })).rejects.toThrow(/Select a date/);
    await expect(create(fake, { date: "2026-10-04" })).rejects.toThrow(/today or a later date/);
    await expect(create(fake, { date: "2026-10-20", swapDate: WED })).rejects.toThrow(/14 days/);
    await expect(create(fake, { kind: "ADJUST", swapSlotId: undefined, swapAssignmentId: undefined })).rejects.toThrow(/only for a swap/);
    expect(adjustments(fake)).toHaveLength(0);
    expect(locks(fake)).toHaveLength(0);
  });

  it("a return period that is not the colleague's on that day is refused (the same slot id on the wrong day)", async () => {
    const fake = new FakeFirestore(seedDocs());
    await expect(create(fake, { swapDate: TUE })).rejects.toBeInstanceOf(AdjustmentError); // slotB_wed2 is not on Tuesday
    await expect(create(fake, { swapSlotId: "slotB_mon2" })).rejects.toThrow(/period you will take in return/);
    expect(adjustments(fake)).toHaveLength(0);
  });

  it("refused when the colleague is busy at the FIRST period's time (nothing is handed back then), nothing written", async () => {
    const fake = new FakeFirestore(seedDocs({
      [`${C}/teachingAssignments/aB2`]: { facultyId: "fB", sectionId: "sec2", sectionName: "CSE-B", subjectId: "subC", subjectName: "Chemistry", courseId: "co1", year: 2, department: "CSE", semester: 3 },
      [`${C}/timetableSlots/slotB_tue1`]: slot({ facultyId: "fB", assignmentId: "aB2", sectionId: "sec2", day: "TUE", periodNumber: 1, subjectId: "subC", subjectName: "Chemistry" }),
    }));
    await expect(create(fake)).rejects.toThrow(/BALA is teaching Chemistry/);
    expect(adjustments(fake)).toHaveLength(0);
    expect(locks(fake)).toHaveLength(0);
  });

  it("refused when the requester is busy at the RETURN period's time on the return day", async () => {
    const fake = new FakeFirestore(seedDocs({ [`${C}/timetableSlots/slotA_wed2`]: slot({ facultyId: "fA", assignmentId: "aA", day: "WED", periodNumber: 2, subjectId: "subA", subjectName: "Maths" }) }));
    await expect(create(fake)).rejects.toThrow(/ASHA is teaching Maths/);
    expect(adjustments(fake)).toHaveLength(0);
  });

  it("refused when the return day has no classes", async () => {
    const fake = new FakeFirestore(seedDocs({ [`${C}/settings/timetableRules`]: { workingDays: ["MON", "TUE", "THU", "FRI", "SAT"] } }));
    await expect(create(fake)).rejects.toThrow(/No classes on 07\/10\/2026/);
    expect(adjustments(fake)).toHaveLength(0);
  });

  it("refused when attendance is already taken in the colleague's return period", async () => {
    const fake = new FakeFirestore(seedDocs({ [`${C}/studentAttendance/aB_${WED}_2`]: { status: "SUBMITTED" } }));
    await expect(create(fake)).rejects.toThrow(/Attendance is already taken/);
    expect(adjustments(fake)).toHaveLength(0);
  });

  it("both legs or neither: a lock already held on EITHER day refuses the whole request and writes nothing", async () => {
    const wedLock = slotLockId(WED, { sectionId: "sec1", day: "WED", periodNumber: 2, fromFacultyId: "fB" });
    const fake = new FakeFirestore(seedDocs());
    // the return period is locked by someone else after the options were read: simulate by seeding the lock, bypassing options
    fake.docs.set(`${C}/classAdjustmentLocks/${wedLock}`, { date: WED, adjustmentId: "other" });
    await expect(create(fake)).rejects.toThrow(/already in an adjustment/);
    expect(adjustments(fake)).toHaveLength(0);
    expect(locks(fake).map((l) => l.id)).toEqual([wedLock]); // no lock was left behind for the Tuesday leg

    const tueLock = slotLockId(TUE, { sectionId: "sec1", day: "TUE", periodNumber: 1, fromFacultyId: "fA" });
    const fake2 = new FakeFirestore(seedDocs());
    fake2.docs.set(`${C}/classAdjustmentLocks/${tueLock}`, { date: TUE, adjustmentId: "other" });
    await expect(create(fake2)).rejects.toThrow(/already in an adjustment/);
    expect(adjustments(fake2)).toHaveLength(0);
    expect(locks(fake2).map((l) => l.id)).toEqual([tueLock]);
  });

  it("a second request for the same two periods is refused while the first is open", async () => {
    const fake = new FakeFirestore(seedDocs());
    await create(fake);
    await expect(create(fake)).rejects.toThrow(/already in an adjustment/);
    expect(adjustments(fake)).toHaveLength(1);
  });

  it("an HOD arranging it: in force at once, with both locks and no 14-day limit", async () => {
    const fake = new FakeFirestore(seedDocs());
    const r = await createAdjustment(asDb(fake), "c1", { uid: "uH", name: "Hod", asHod: true, hodDepartments: ["CSE"] }, crossInput());
    expect(r.status).toBe("ACCEPTED");
    expect(locks(fake)).toHaveLength(2);
    invalidateClassAdjustmentCache();
    expect((await getFacultyPeriodsForDate(asDb(fake), "c1", "fA", WED)).map((p) => [p.slot.periodNumber, p.slot.subjectName])).toEqual([[2, "Maths"]]);
  });
});

describe("cross-day swap: in force on each leg's own day only", () => {
  beforeEach(() => { invalidateClassAdjustmentCache(); vi.useFakeTimers({ toFake: ["Date"] }); nowIS("2026-10-05T04:00:00Z"); });
  afterEach(() => vi.useRealTimers());

  async function accepted() {
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    await actOn(asDb(fake), "c1", id, "ACCEPT", bala);
    invalidateClassAdjustmentCache();
    return { fake, id };
  }

  it("PENDING changes neither day", async () => {
    const fake = new FakeFirestore(seedDocs());
    await create(fake);
    invalidateClassAdjustmentCache();
    expect((await getFacultyPeriodsForDate(asDb(fake), "c1", "fA", TUE)).map((p) => p.slot.id)).toEqual(["slotA_tue1"]);
    expect((await getFacultyPeriodsForDate(asDb(fake), "c1", "fB", WED)).map((p) => p.slot.id)).toEqual(["slotB_wed2"]);
    expect(await classAdjustmentLegsOn(asDb(fake), "c1", TUE)).toEqual([]);
  });

  it("ACCEPTED: Tuesday period 1 is Bala's (Physics), Wednesday period 2 is Asha's (Maths) - and not the other way round", async () => {
    const { fake } = await accepted();
    const db = asDb(fake);
    // Tuesday: Asha lost P1, Bala gained it - Bala did NOT lose anything on Tuesday, Asha gained nothing
    expect(await getFacultyPeriodsForDate(db, "c1", "fA", TUE)).toEqual([]);
    const balaTue = await getFacultyPeriodsForDate(db, "c1", "fB", TUE);
    expect(balaTue.map((p) => [p.slot.periodNumber, p.slot.subjectName, p.slot.assignmentId, !!p.adjustedFrom])).toEqual([[1, "Physics", "aB", true]]);
    // Wednesday: Bala lost P2, Asha gained it with her own subject
    expect(await getFacultyPeriodsForDate(db, "c1", "fB", WED)).toEqual([]);
    const ashaWed = await getFacultyPeriodsForDate(db, "c1", "fA", WED);
    expect(ashaWed.map((p) => [p.slot.periodNumber, p.slot.subjectName, p.slot.assignmentId, !!p.adjustedFrom])).toEqual([[2, "Maths", "aA", true]]);
    expect(ashaWed[0].adjustedFrom).toMatchObject({ fromFacultyName: "BALA", fromSubjectName: "Physics" });
  });

  it("a day with no leg is untouched (the following Wednesday is not affected by a Tuesday/Wednesday swap)", async () => {
    const { fake } = await accepted();
    const nextTue = "2026-10-13";
    expect((await getFacultyPeriodsForDate(asDb(fake), "c1", "fA", nextTue)).map((p) => p.slot.id)).toEqual(["slotA_tue1"]);
    expect((await getFacultyPeriodsForDate(asDb(fake), "c1", "fB", "2026-10-14")).map((p) => p.slot.id)).toEqual(["slotB_wed2"]);
  });

  it("the day lookup returns only that day's leg, from either date field", async () => {
    const { fake } = await accepted();
    const db = asDb(fake);
    expect((await classAdjustmentLegsOn(db, "c1", TUE)).map((l) => [l.slotId, l.date])).toEqual([["slotA_tue1", TUE]]);
    expect((await classAdjustmentLegsOn(db, "c1", WED)).map((l) => [l.slotId, l.date])).toEqual([["slotB_wed2", WED]]);
    expect(await classAdjustmentLegsOn(db, "c1", MON)).toEqual([]);
  });

  it("the range lookup puts each leg on its own day, and a range that holds only one of the days sees only that leg", async () => {
    const { fake } = await accepted();
    const db = asDb(fake);
    const both = await classAdjustmentLegsBetween(db, "c1", MON, "2026-10-12");
    expect([...both.keys()].sort()).toEqual([TUE, WED]);
    expect(both.get(TUE)!.map((l) => l.slotId)).toEqual(["slotA_tue1"]);
    expect(both.get(WED)!.map((l) => l.slotId)).toEqual(["slotB_wed2"]);
    invalidateClassAdjustmentCache();
    const onlyWed = await classAdjustmentLegsBetween(db, "c1", WED, "2026-10-09");
    expect([...onlyWed.keys()]).toEqual([WED]);
    expect(onlyWed.get(WED)!.map((l) => l.slotId)).toEqual(["slotB_wed2"]);
  });

  it("a record made before this feature (no leg date, no swapDate) still applies on its one day, as before", async () => {
    const leg = (over: Record<string, unknown>) => ({
      slotId: "slotA_tue1", day: "TUE", periodNumber: 1, startTime: "09:00", endTime: "10:00", department: "CSE", courseId: "co1", year: 2, sectionId: "sec1", sectionName: "CSE-A",
      fromFacultyId: "fA", fromFacultyName: "Asha", fromAssignmentId: "aA", fromSubjectId: "subA", fromSubjectName: "Maths",
      toFacultyId: "fB", toFacultyName: "Bala", toAssignmentId: "aB", toSubjectId: "subB", toSubjectName: "Physics", ...over,
    });
    const fake = new FakeFirestore(seedDocs({ [`${C}/classAdjustments/old`]: { date: TUE, status: "ACCEPTED", kind: "ADJUST", legs: [leg({})] } }));
    const db = asDb(fake);
    expect((await classAdjustmentLegsOn(db, "c1", TUE)).map((l) => l.slotId)).toEqual(["slotA_tue1"]);
    expect(await classAdjustmentLegsOn(db, "c1", WED)).toEqual([]);
    expect(await getFacultyPeriodsForDate(db, "c1", "fA", TUE)).toEqual([]);
  });
});

describe("cross-day swap: accept, decline, cancel keep both legs together", () => {
  beforeEach(() => { invalidateClassAdjustmentCache(); vi.useFakeTimers({ toFake: ["Date"] }); nowIS("2026-10-05T04:00:00Z"); });
  afterEach(() => vi.useRealTimers());

  it("only the colleague asked can accept; the requester cannot", async () => {
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    await expect(actOn(asDb(fake), "c1", id, "ACCEPT", asha)).rejects.toThrow(/Only the colleague asked/);
    expect(adjustments(fake)[0].status).toBe("PENDING");
  });

  it("accept is refused once the EARLIER day has passed, and nothing changes", async () => {
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    nowIS("2026-10-06T04:00:00Z"); // Tuesday: the first leg's day has arrived, the earlier day is `date` = Tuesday - still today, so accept works; next day it cannot
    nowIS("2026-10-07T04:00:00Z"); // Wednesday: Tuesday has passed
    await expect(actOn(asDb(fake), "c1", id, "ACCEPT", bala)).rejects.toThrow(/date of this swap has passed/);
    expect(adjustments(fake)[0].status).toBe("PENDING");
    expect(locks(fake)).toHaveLength(2);
  });

  it("accept re-checks each leg on its own day: the taker became busy on the return day, so neither leg goes into force", async () => {
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    // after the request, Asha is given another class at the same time on Wednesday
    fake.docs.set(`${C}/timetableSlots/slotA_wed2`, slot({ facultyId: "fA", assignmentId: "aA", day: "WED", periodNumber: 2, subjectId: "subA", subjectName: "Maths" }));
    await expect(actOn(asDb(fake), "c1", id, "ACCEPT", bala)).rejects.toThrow(/ASHA is teaching Maths/);
    expect(adjustments(fake)[0].status).toBe("PENDING");
    invalidateClassAdjustmentCache();
    expect((await getFacultyPeriodsForDate(asDb(fake), "c1", "fA", TUE)).map((p) => p.slot.id)).toEqual(["slotA_tue1"]); // the Tuesday leg did not go into force either
  });

  it("a period the taker hands over on ANOTHER day does not excuse a clash (only same-day hand-overs are ignored)", async () => {
    // Bala takes Asha's Tuesday P1 while he has his own class at that time on Tuesday: the Wednesday hand-over cannot free it.
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    fake.docs.set(`${C}/teachingAssignments/aB2`, { facultyId: "fB", sectionId: "sec2", sectionName: "CSE-B", subjectId: "subC", subjectName: "Chemistry", courseId: "co1", year: 2, department: "CSE", semester: 3 });
    fake.docs.set(`${C}/timetableSlots/slotB_tue1`, slot({ facultyId: "fB", assignmentId: "aB2", sectionId: "sec2", day: "TUE", periodNumber: 1, subjectId: "subC", subjectName: "Chemistry" }));
    await expect(actOn(asDb(fake), "c1", id, "ACCEPT", bala)).rejects.toThrow(/BALA is teaching Chemistry/);
    expect(adjustments(fake)[0].status).toBe("PENDING");
  });

  it("accept is refused when a leave names a substitute for the return period on the return day", async () => {
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    fake.docs.set(`${C}/leaveRequests/lv1`, {
      uid: "uB", status: "PENDING_HOD",
      periodSubstitutions: [{ date: WED, timetableSlotId: "slotB_wed2", periodNumber: 2, status: "PENDING" }],
    });
    await expect(actOn(asDb(fake), "c1", id, "ACCEPT", bala)).rejects.toThrow(/substitute is already named/);
    expect(adjustments(fake)[0].status).toBe("PENDING");
  });

  it("a substitute named on the OTHER day for the same slot id does not block it (the day matters)", async () => {
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    fake.docs.set(`${C}/leaveRequests/lv1`, {
      uid: "uB", status: "PENDING_HOD",
      periodSubstitutions: [{ date: "2026-10-14", timetableSlotId: "slotB_wed2", periodNumber: 2, status: "PENDING" }],
    });
    await expect(actOn(asDb(fake), "c1", id, "ACCEPT", bala)).resolves.toBe("ACCEPTED");
  });

  it("decline releases the locks of BOTH days and leaves both days as they were", async () => {
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    expect(locks(fake)).toHaveLength(2);
    await actOn(asDb(fake), "c1", id, "DECLINE", bala, "Not possible");
    expect(locks(fake)).toHaveLength(0);
    expect(adjustments(fake)[0].status).toBe("DECLINED");
    invalidateClassAdjustmentCache();
    expect((await getFacultyPeriodsForDate(asDb(fake), "c1", "fA", TUE)).map((p) => p.slot.id)).toEqual(["slotA_tue1"]);
    // and the same two periods can be asked for again
    await expect(create(fake)).resolves.toBeTruthy();
  });

  it("cancel (requester) releases both locks, and both days go back to their own faculty", async () => {
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    await actOn(asDb(fake), "c1", id, "ACCEPT", bala);
    await actOn(asDb(fake), "c1", id, "CANCEL", asha, "Plans changed");
    expect(adjustments(fake)[0].status).toBe("CANCELLED");
    expect(locks(fake)).toHaveLength(0);
    invalidateClassAdjustmentCache();
    expect((await getFacultyPeriodsForDate(asDb(fake), "c1", "fA", TUE)).map((p) => p.slot.id)).toEqual(["slotA_tue1"]);
    expect((await getFacultyPeriodsForDate(asDb(fake), "c1", "fB", WED)).map((p) => p.slot.id)).toEqual(["slotB_wed2"]);
    expect(await classAdjustmentLegsOn(asDb(fake), "c1", WED)).toEqual([]);
  });

  it("cancel is refused when attendance was taken on EITHER leg's day - the whole swap stays, locks included", async () => {
    // attendance already marked for the Tuesday leg (Bala took Asha's P1 under his assignment aB)
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    await actOn(asDb(fake), "c1", id, "ACCEPT", bala);
    fake.docs.set(`${C}/studentAttendance/aB_${TUE}_1`, { status: "SUBMITTED" });
    await expect(actOn(asDb(fake), "c1", id, "CANCEL", asha)).rejects.toThrow(/Attendance is already taken/);
    expect(adjustments(fake)[0].status).toBe("ACCEPTED");
    expect(locks(fake)).toHaveLength(2);

    // ... or on the Wednesday leg (Asha took Bala's P2 under her assignment aA)
    const fake2 = new FakeFirestore(seedDocs());
    const second = await create(fake2);
    await actOn(asDb(fake2), "c1", second.id, "ACCEPT", bala);
    fake2.docs.set(`${C}/studentAttendance/aA_${WED}_2`, { status: "SUBMITTED" });
    await expect(actOn(asDb(fake2), "c1", second.id, "CANCEL", bala)).rejects.toThrow(/Attendance is already taken/);
    expect(adjustments(fake2)[0].status).toBe("ACCEPTED");
    expect(locks(fake2)).toHaveLength(2);
  });

  it("a session on the SAME period number but the OTHER day does not stop a cancel (attendance history is judged per leg day)", async () => {
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    await actOn(asDb(fake), "c1", id, "ACCEPT", bala);
    // aB P1 on some unrelated day (a normal class Bala taught earlier) must not count
    fake.docs.set(`${C}/studentAttendance/aB_2026-10-01_1`, { status: "SUBMITTED" });
    await expect(actOn(asDb(fake), "c1", id, "CANCEL", asha)).resolves.toBe("CANCELLED");
  });

  it("cancel is refused when the taker's own leave already names a substitute for the leg - judged on that leg's day", async () => {
    const fake = new FakeFirestore(seedDocs());
    const { id } = await create(fake);
    await actOn(asDb(fake), "c1", id, "ACCEPT", bala);
    fake.docs.set(`${C}/leaveRequests/lv2`, {
      uid: "uA", status: "APPROVED",
      periodSubstitutions: [{ date: WED, timetableSlotId: "slotB_wed2", periodNumber: 2, status: "ACCEPTED" }],
    });
    await expect(actOn(asDb(fake), "c1", id, "CANCEL", bala)).rejects.toThrow(/already has a substitute/);
    expect(adjustments(fake)[0].status).toBe("ACCEPTED");
  });

  it("attendance history stays intact: a cancel never writes to attendance sessions", async () => {
    const fake = new FakeFirestore(seedDocs({ [`${C}/studentAttendance/aA_${TUE}_9`]: { status: "SUBMITTED", marker: "keep" } }));
    const { id } = await create(fake);
    await actOn(asDb(fake), "c1", id, "ACCEPT", bala);
    await actOn(asDb(fake), "c1", id, "CANCEL", asha);
    expect(fake.writeLog.filter((w) => w.path.includes("/studentAttendance/"))).toEqual([]);
    expect(fake.docs.get(`${C}/studentAttendance/aA_${TUE}_9`)).toEqual({ status: "SUBMITTED", marker: "keep" });
  });
});

describe("cross-day swap: other readers follow each leg's own day", () => {
  beforeEach(() => { invalidateClassAdjustmentCache(); vi.useFakeTimers({ toFake: ["Date"] }); nowIS("2026-10-05T04:00:00Z"); });
  afterEach(() => vi.useRealTimers());

  it("leave clash: a waiting swap holds the period on ITS day, not on the other day", async () => {
    const fake = new FakeFirestore(seedDocs());
    await create(fake);
    const db = asDb(fake);
    // Asha's own period is the Tuesday leg
    expect(await waitingAdjustmentClash(db, "c1", "fA", [{ date: TUE, timetableSlotId: "slotA_tue1" }])).toMatch(/waiting for CSE-A period 1 on 06\/10\/2026/);
    expect(await waitingAdjustmentClash(db, "c1", "fA", [{ date: WED, timetableSlotId: "slotA_tue1" }])).toBeNull();
    // Bala's own period is the Wednesday leg
    expect(await waitingAdjustmentClash(db, "c1", "fB", [{ date: WED, timetableSlotId: "slotB_wed2" }])).toMatch(/period 2 on 07\/10\/2026/);
    expect(await waitingAdjustmentClash(db, "c1", "fB", [{ date: TUE, timetableSlotId: "slotB_wed2" }])).toBeNull();
  });

  it("a pending swap does not appear as an in-force change on either day", async () => {
    const fake = new FakeFirestore(seedDocs());
    await create(fake);
    expect(await classAdjustmentLegsOn(asDb(fake), "c1", TUE)).toEqual([]);
    expect(await classAdjustmentLegsOn(asDb(fake), "c1", WED)).toEqual([]);
  });
});
