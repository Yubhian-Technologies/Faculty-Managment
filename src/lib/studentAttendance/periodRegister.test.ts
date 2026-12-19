import { describe, expect, it } from "vitest";
import { orderSessions, registerCells } from "./periodRegister";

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

  it("shows A for absent and a running count of classes attended otherwise", () => {
    expect(registerCells(classes, "a")).toEqual({ cells: ["A", "1", "2", "3", "OD"], attended: 3 });
    expect(registerCells(classes, "b")).toEqual({ cells: ["A", "A", "A", "1", "2"], attended: 2 });
  });

  it("marks a class the student is not on the list of with - and does not move the count", () => {
    expect(registerCells(classes, "c")).toEqual({ cells: ["1", "A", "2", "-", "3"], attended: 3 });
  });
});
