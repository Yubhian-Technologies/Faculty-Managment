import { describe, expect, it } from "vitest";
import { isOverlaySlot, withoutCrtReplaced } from "./overlay";

const subject = { id: "s", sectionId: "sec1", day: "MON", periodNumber: 8, semester: 1 };
const crt = { id: "c", kind: "CRT", sectionId: "sec1", day: "MON", periodNumber: 8, semester: 1, replacesInTimetable: true, replacesFrom: "2026-12-01", activeTo: "2026-12-31" };
const ids = (slots: { id: string }[]) => slots.map((s) => s.id);

describe("withoutCrtReplaced", () => {
  it("leaves only CRT in the period while it runs", () => {
    expect(ids(withoutCrtReplaced([subject, crt], "2026-12-14"))).toEqual(["c"]);
  });

  it("keeps the subject before and after the CRT dates", () => {
    expect(ids(withoutCrtReplaced([subject, crt], "2026-11-30"))).toEqual(["s", "c"]);
    expect(ids(withoutCrtReplaced([subject, crt], "2027-01-04"))).toEqual(["s", "c"]);
  });

  it("keeps the subject when the box is not ticked, and other periods of a lab", () => {
    expect(ids(withoutCrtReplaced([subject, { ...crt, replacesInTimetable: false }], "2026-12-14"))).toEqual(["s", "c"]);
    const period7 = { ...subject, id: "s7", periodNumber: 7 };
    expect(ids(withoutCrtReplaced([period7, subject, crt], "2026-12-14"))).toEqual(["s7", "c"]);
  });

  it("uses CRT slots passed separately, only for the same section and semester", () => {
    const other = { ...subject, id: "o", sectionId: "sec2" };
    const later = { ...subject, id: "n", semester: 2 };
    expect(ids(withoutCrtReplaced([subject, other, later], "2026-12-14", [crt]))).toEqual(["o", "n"]);
  });
});

describe("isOverlaySlot", () => {
  it("recognizes CRT slots by kind, crt_ assignmentId, or crt-overlay subjectId", () => {
    expect(isOverlaySlot({ kind: "CRT" })).toBe(true);
    expect(isOverlaySlot({ assignmentId: "crt_sec1_item1" })).toBe(true);
    expect(isOverlaySlot({ subjectId: "crt-overlay" })).toBe(true);
    expect(isOverlaySlot({ assignmentId: "regular123", subjectId: "sub1" })).toBe(false);
    expect(isOverlaySlot(null)).toBe(false);
  });
});
