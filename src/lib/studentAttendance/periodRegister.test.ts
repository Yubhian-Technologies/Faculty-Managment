import { describe, expect, it } from "vitest";
import { heldByBatch, heldFromCells, orderSessions, registerCells } from "./periodRegister";

const s = (date: string, periodNumber: number, marks: Record<string, string>) => ({
  date, periodNumber, entries: Object.entries(marks).map(([studentId, status]) => ({ studentId, status })),
});

describe("period-wise register cells", () => {
  const classes = orderSessions([
    s("2026-07-21", 5, { a: "PRESENT", b: "ABSENT", c: "PRESENT" }),
    s("2026-07-20", 2, { a: "PRESENT", b: "ABSENT", c: "ABSENT" }),
    s("2026-07-20", 1, { a: "ABSENT", b: "ABSENT", c: "PRESENT" }),
    s("2026-07-22", 1, { a: "PRESENT", b: "PRESENT" }), // c is not on this class's list
    s("2026-07-23", 1, { a: "ON_DUTY", b: "PRESENT", c: "PRESENT" }),
  ]);

  it("puts the classes in date then period order", () => {
    expect(classes.map((x) => `${x.date}/${x.periodNumber}`)).toEqual([
      "2026-07-20/1", "2026-07-20/2", "2026-07-21/5", "2026-07-22/1", "2026-07-23/1",
    ]);
  });

  it("shows A for absent, OD for on duty (attended, so it is in the total) and a running count of classes attended otherwise", () => {
    expect(registerCells(classes, "a")).toEqual({ cells: ["A", "1", "2", "3", "OD"], attended: 4 });
    expect(registerCells(classes, "b")).toEqual({ cells: ["A", "A", "A", "1", "2"], attended: 2 });
  });

  it("marks a class the student is not on the list of with - and does not move the count", () => {
    expect(registerCells(classes, "c")).toEqual({ cells: ["1", "A", "2", "-", "3"], attended: 3 });
  });
});

describe("held per student and per lab batch", () => {
  // On Duty is held AND attended (counting.ts), so held never falls below attended (OD was once left out: 4 of 3).
  it("counts every class on the student's list, on-duty ones included", () => {
    expect(heldFromCells(["A", "1", "-", "OD", "2"])).toBe(4);
  });

  // VWU, Civil II year, 17-18/12/2026: batch 2 had 2 lab classes, then 1 whole-section class, then batch 1 had 2.
  it("a batch's held = its own classes + the whole-section ones, not the total of all batches", () => {
    const sessions = [{ labBatch: "Batch 2" }, { labBatch: "Batch 2" }, { labBatch: "" }, { labBatch: "Batch 1" }, { labBatch: "Batch 1" }];
    expect(heldByBatch(sessions)).toEqual([{ label: "Batch 1", held: 3 }, { label: "Batch 2", held: 3 }]);
  });

  it("is empty when nothing was taken by batch", () => {
    expect(heldByBatch([{ labBatch: null }, {}])).toEqual([]);
  });

  it("goes on counting from the brought-forward classes attended", () => {
    const list = [
      { date: "2026-12-03", periodNumber: 6, entries: [{ studentId: "x", status: "PRESENT" }] },
      { date: "2026-12-03", periodNumber: 7, entries: [{ studentId: "x", status: "ABSENT" }] },
      { date: "2026-12-10", periodNumber: 6, entries: [{ studentId: "x", status: "PRESENT" }] },
    ];
    expect(registerCells(list, "x", 24)).toEqual({ cells: ["25", "A", "26"], attended: 26 });
  });
});
