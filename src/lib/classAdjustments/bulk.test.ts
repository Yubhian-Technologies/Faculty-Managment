import { describe, expect, it } from "vitest";
import { countsLabel, cleanItems, datesBetween, MAX_BULK_ITEMS, runBulk, spanLabel, type BulkItem } from "./bulk";
import { dateProblem } from "./rules";
import { AdjustmentError } from "./server";

const TODAY = "2026-10-06";
const item = (over: Partial<BulkItem> = {}): BulkItem => ({ date: "2026-10-07", slotId: "s1", toFacultyId: "fB", toAssignmentId: "aB", ...over });

describe("HOD bulk adjustment: dates", () => {
  it("an HOD has no limit on how far ahead; a faculty member keeps 14 days", () => {
    expect(dateProblem("2027-03-01", TODAY, null)).toBeNull();
    expect(dateProblem("2027-03-01", TODAY)).toMatch(/14 days/);
    expect(dateProblem("2026-10-05", TODAY, null)).toMatch(/today or a later date/);
  });

  it("lists every date of a range, and nothing for a bad range", () => {
    expect(datesBetween("2026-10-06", "2026-10-08")).toEqual(["2026-10-06", "2026-10-07", "2026-10-08"]);
    expect(datesBetween("2026-10-06", "2026-10-06")).toEqual(["2026-10-06"]);
    expect(datesBetween("2026-10-08", "2026-10-06")).toEqual([]);
    expect(datesBetween("x", "2026-10-06")).toEqual([]);
    expect(datesBetween("2026-12-30", "2027-01-02")).toEqual(["2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  });
});

describe("HOD bulk adjustment: items", () => {
  it("keeps a period once and orders by date", () => {
    const out = cleanItems([item({ date: "2026-10-09", slotId: "s2" }), item(), item()], TODAY);
    expect(out.map((i) => `${i.date}|${i.slotId}`)).toEqual(["2026-10-07|s1", "2026-10-09|s2"]);
  });

  it("refuses an empty list, too many, a missing colleague / subject / period and a past date", () => {
    expect(() => cleanItems([], TODAY)).toThrow(/at least one period/);
    expect(() => cleanItems("x", TODAY)).toThrow(AdjustmentError);
    expect(() => cleanItems(Array.from({ length: MAX_BULK_ITEMS + 1 }, (_, i) => item({ slotId: `s${i}` })), TODAY)).toThrow(/up to 60/);
    expect(() => cleanItems([item({ toFacultyId: "" })], TODAY)).toThrow(/colleague/);
    expect(() => cleanItems([item({ toAssignmentId: "" })], TODAY)).toThrow(/subject/);
    expect(() => cleanItems([item({ slotId: "" })], TODAY)).toThrow(/period/);
    expect(() => cleanItems([item({ date: "2026-10-05" })], TODAY)).toThrow(/today or a later date/);
  });

  it("accepts a date months ahead for an HOD", () => {
    expect(cleanItems([item({ date: "2027-02-15" })], TODAY)).toHaveLength(1);
  });
});

describe("HOD bulk adjustment: running", () => {
  it("runs one after another, and a refused period does not stop the rest", async () => {
    const order: string[] = [];
    const items = [item({ slotId: "a" }), item({ slotId: "b" }), item({ slotId: "c" })];
    const result = await runBulk(items, async (i) => {
      order.push(i.slotId);
      if (i.slotId === "b") throw new AdjustmentError("Bala is teaching Physics in Period 2 (10:00-11:00).", 409);
      return { id: `id_${i.slotId}` };
    });
    expect(order).toEqual(["a", "b", "c"]);
    expect(result.created.map((c) => c.id)).toEqual(["id_a", "id_c"]);
    expect(result.failed).toEqual([{ item: items[1], reason: "Bala is teaching Physics in Period 2 (10:00-11:00)." }]);
  });

  it("an unexpected error is reported without its detail", async () => {
    const quiet = console.error;
    console.error = () => {};
    try {
      const result = await runBulk([item()], async () => { throw new Error("firestore exploded: secret"); });
      expect(result.created).toEqual([]);
      expect(result.failed[0].reason).toBe("Unable to arrange this period. Try again.");
    } finally { console.error = quiet; }
  });
});

describe("HOD bulk adjustment: summary wording", () => {
  it("spans and counts", () => {
    expect(spanLabel(["2026-10-08", "2026-10-06", "2026-10-07"])).toBe("3 classes (06/10/2026 - 08/10/2026)");
    expect(spanLabel(["2026-10-06"])).toBe("1 class (06/10/2026)");
    expect(countsLabel(["Asha", "Bala", "Asha"])).toBe("Asha (2), Bala (1)");
  });
});
