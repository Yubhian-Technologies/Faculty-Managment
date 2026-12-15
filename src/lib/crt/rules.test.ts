import { describe, expect, it } from "vitest";
import { addDaysISO, expectedDates, weekdayOf, loadAfterCrt, reductionByHost, activeOn, cleanItem, hostOf, loadReduction, planSync, precheckItem, shouldMirror } from "./rules";

const base = { day: "MON", periodNumber: 3, markerType: "STAFF" as const, markerId: "s1", markerUid: "u1", markerName: "A" };
const item = cleanItem({ ...base, id: "i1" }).item!;

describe("cleanItem", () => {
  it("defaults to counting for the subject and not replacing load", () => {
    expect(item.countsForSubject).toBe(true);
    expect(item.replacesSubjectLoad).toBe(false);
  });
  it("stays off the teaching assignments unless asked, and only for a faculty marker", () => {
    expect(item.inTeachingLoad).toBe(false);
    expect(cleanItem({ ...base, markerType: "FACULTY" as const, id: "i2", inTeachingLoad: true }).item?.inTeachingLoad).toBe(true);
    expect(cleanItem({ ...base, markerType: "FACULTY" as const, id: "i3" }).item?.inTeachingLoad).toBe(false);
    // Supporting staff have no teaching load, so the option never sticks to them.
    expect(cleanItem({ ...base, id: "i4", inTeachingLoad: true }).item?.inTeachingLoad).toBe(false);
  });
  it("refuses a missing marker, bad cell and reversed dates", () => {
    expect(cleanItem({ ...base, markerUid: "" }).item).toBeUndefined();
    expect(cleanItem({ ...base, day: "FUN" }).item).toBeUndefined();
    expect(cleanItem({ ...base, fromDate: "2026-12-10", toDate: "2026-12-01" }).item).toBeUndefined();
  });
});

describe("precheckItem", () => {
  const sub = { assignmentId: "a1", facultyId: "f1", subjectId: "m" };
  it("allows an empty cell, blocks the same person twice, and lets another faculty join the period", () => {
    const same = { id: "x", day: "MON", periodNumber: 3, markerType: "STAFF" as const, markerId: "s1" };
    expect(precheckItem(item, [], [])).toEqual([]);
    expect(precheckItem(item, [sub], [same]).some((i) => i.code === "CELL_HAS_CRT" && i.blocking)).toBe(true);
    expect(precheckItem(item, [], [same]).some((i) => i.code === "CELL_HAS_CRT" && i.blocking)).toBe(true);
    expect(precheckItem(item, [], [{ ...same, markerId: "s2" }])).toEqual([]);
  });
  it("allows a clean cell, and only warns when the marker teaches there", () => {
    expect(precheckItem(item, [sub], [])).toEqual([]);
    const w = precheckItem(item, [{ ...sub, facultyId: "s1" }], []);
    expect(w).toHaveLength(1);
    expect(w[0].blocking).toBe(false);
  });
  it("ignores a counselling slot as the host", () => {
    // Only the person's own subject can be "teaching here" - a counselling slot is not a host, so no warning either.
    expect(precheckItem(item, [{ ...sub, kind: "COUNSELLING", facultyId: "s1" }], [])).toEqual([]);
    expect(hostOf([{ ...sub, kind: "COUNSELLING" }]).reason).toBe("NONE");
  });
});

describe("hostOf", () => {
  it("finds a single subject slot, refuses several", () => {
    expect(hostOf([{ assignmentId: "a", facultyId: "f", subjectId: "m" }]).host?.assignmentId).toBe("a");
    expect(hostOf([{ assignmentId: "a", facultyId: "f", subjectId: "m" }, { assignmentId: "b", facultyId: "g", subjectId: "n" }]).reason).toBe("SEVERAL");
    expect(hostOf([]).reason).toBe("NONE");
  });
});

describe("activeOn / loadReduction / planSync / shouldMirror", () => {
  it("respects the date range and the weekday", () => {
    const i = { day: "MON", fromDate: "2026-12-01", toDate: "2026-12-31" };
    expect(activeOn(i, "2026-12-14", "MON")).toBe(true);
    expect(activeOn(i, "2027-01-04", "MON")).toBe(false);
    expect(activeOn(i, "2026-12-15", "TUE")).toBe(false);
  });
  it("reduces load only while a replacing item is active", () => {
    const items = [{ replacesSubjectLoad: true, toDate: "2026-12-31" }, { replacesSubjectLoad: false }, { replacesSubjectLoad: true }];
    expect(loadReduction(items, "2026-12-14")).toBe(2);
    expect(loadReduction(items, "2027-01-10")).toBe(1);
  });
  it("adds missing slots and removes orphans", () => {
    expect(planSync([{ id: "s1", itemId: "i1" }, { id: "s2", itemId: "gone" }], [{ id: "i1" }, { id: "i2" }])).toEqual({ add: ["i2"], remove: ["s2"] });
  });
  it("mirrors only when asked, a host exists and it is not already submitted", () => {
    expect(shouldMirror({ countsForSubject: true }, true, false).mirror).toBe(true);
    expect(shouldMirror({ countsForSubject: false }, true, false).mirror).toBe(false);
    expect(shouldMirror({ countsForSubject: true }, false, false).mirror).toBe(false);
    expect(shouldMirror({ countsForSubject: true }, true, true).mirror).toBe(false);
  });
});

describe("reductionByHost / loadAfterCrt", () => {
  const crt = (o: object) => ({ crt: true, replacesSubjectLoad: true, hostAssignmentId: "a1", ...o });
  it("counts running, replacing, unretired CRT per subject assignment", () => {
    const m = reductionByHost([crt({}), crt({}), crt({ hostAssignmentId: "a2" }), crt({ replacesSubjectLoad: false }), crt({ isPast: true }), { hostAssignmentId: "a1" }], "2026-12-14");
    expect(m.get("a1")).toBe(2);
    expect(m.get("a2")).toBe(1);
  });
  it("stops outside the item's dates, so the load comes back", () => {
    const list = [crt({ activeFrom: "2026-12-01", activeTo: "2026-12-31" })];
    expect(reductionByHost(list, "2026-12-14").get("a1")).toBe(1);
    expect(reductionByHost(list, "2027-01-05").get("a1")).toBeUndefined();
    expect(reductionByHost(list, "2026-11-20").get("a1")).toBeUndefined();
  });
  it("never goes below zero", () => {
    expect(loadAfterCrt(4, 1)).toBe(3);
    expect(loadAfterCrt(1, 3)).toBe(0);
    expect(loadAfterCrt(undefined, 1)).toBe(0);
    expect(loadAfterCrt(4, undefined)).toBe(4);
  });
});

describe("expectedDates", () => {
  it("knows the weekday and adds days across month ends", () => {
    expect(weekdayOf("2026-12-14")).toBe("MON");
    expect(addDaysISO("2026-12-30", 3)).toBe("2027-01-02");
  });
  it("lists the item's weekday inside the range, never after today, and inside its own dates", () => {
    const item = { day: "MON", fromDate: "2026-12-07", toDate: "2026-12-21" };
    expect(expectedDates(item, "2026-11-30", "2026-12-31", "2026-12-31")).toEqual(["2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(expectedDates(item, "2026-12-01", "2026-12-31", "2026-12-15")).toEqual(["2026-12-07", "2026-12-14"]);
    expect(expectedDates({ day: "TUE" }, "2026-12-14", "2026-12-14", "2026-12-14")).toEqual([]);
  });
});
