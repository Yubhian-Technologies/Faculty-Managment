import { beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { findOnDutyClash, onDutyDayRef, swapOnDutyInTx } from "./onDuty";

const C = "c1";
let fake: FakeFirestore;
const db = () => asFirestore(fake) as unknown as FirebaseFirestore.Firestore;
beforeEach(() => { fake = new FakeFirestore({ latencyMs: 0 }); });

// Class days: 366 consecutive dates (the longest a request may run).
const DATES = Array.from({ length: 366 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));

describe("findOnDutyClash reads in batches", () => {
  it("reads a year of days in a few calls, not one call per day", async () => {
    const spy = vi.spyOn(fake, "getAll");
    expect(await findOnDutyClash(db(), C, DATES, ["s1"])).toBeNull();
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("returns the EARLIEST clashing day, even when it is in a later batch than a later clash", async () => {
    await onDutyDayRef(db(), C, DATES[300]).set({ date: DATES[300], byStudent: { s1: { "permission:a": "ALL" } } });
    await onDutyDayRef(db(), C, DATES[250]).set({ date: DATES[250], byStudent: { s1: { "permission:b": "ALL" } } });
    expect(await findOnDutyClash(db(), C, DATES, ["s1"])).toEqual({ studentId: "s1", date: DATES[250] });
  });

  it("stops reading once a batch has a clash", async () => {
    await onDutyDayRef(db(), C, DATES[3]).set({ date: DATES[3], byStudent: { s1: { "permission:a": "ALL" } } });
    const spy = vi.spyOn(fake, "getAll");
    await findOnDutyClash(db(), C, DATES, ["s1"]);
    expect(spy.mock.calls.length).toBe(1);
  });

  it("an empty list of days clashes with nothing", async () => {
    expect(await findOnDutyClash(db(), C, [], ["s1"])).toBeNull();
  });
});

describe("swapOnDutyInTx (On Duty -> Present cover in one write per day)", () => {
  it("writes each day once, not once to remove and once to add", async () => {
    const set = vi.fn();
    swapOnDutyInTx({ set } as never, db(), C, { fromSourceId: "permission:r1", toSourceId: "present:permission:r1", dates: DATES.slice(0, 5), periods: [2], studentIds: ["s1", "s2"] });
    expect(set).toHaveBeenCalledTimes(5);
  });

  it("removes the permission's cover and adds the Present cover, leaving another source alone", async () => {
    const date = DATES[0];
    await onDutyDayRef(db(), C, date).set({ date, byStudent: { s1: { "permission:r1": [2], "permission:other": "ALL" } } });
    await db().runTransaction(async (tx) => {
      swapOnDutyInTx(tx, db(), C, { fromSourceId: "permission:r1", toSourceId: "present:permission:r1", dates: [date], periods: [2], studentIds: ["s1"] });
    });
    const day = (await onDutyDayRef(db(), C, date).get()).data() as { byStudent: Record<string, Record<string, unknown>> };
    expect(day.byStudent.s1).toEqual({ "present:permission:r1": [2], "permission:other": "ALL" });
  });
});
