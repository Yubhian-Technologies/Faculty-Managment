import { describe, expect, it } from "vitest";
import { showsOnFacultyTimetable, type AssignmentLike } from "./visibleSlots";

const by = (...a: (AssignmentLike & { id: string })[]) => new Map(a.map((x) => [x.id, x as AssignmentLike]));

describe("showsOnFacultyTimetable", () => {
  it("shows a subject marked not in teaching load (Counselling, Library ...)", () => {
    const m = by({ id: "a1", isNonTeachingLoad: true, excludeFromResume: true });
    expect(showsOnFacultyTimetable({ id: "s1", assignmentId: "a1" }, m)).toBe(true);
  });
  it("shows a CRT period whether or not it is in the person's teaching assignments", () => {
    const off = by({ id: "c1", crt: true, isNonTeachingLoad: true, excludeFromResume: true });
    const on = by({ id: "c2", crt: true, isNonTeachingLoad: false, excludeFromResume: false });
    expect(showsOnFacultyTimetable({ id: "s2", assignmentId: "c1", kind: "CRT" }, off)).toBe(true);
    expect(showsOnFacultyTimetable({ id: "s3", assignmentId: "c2", kind: "CRT" }, on)).toBe(true);
  });
  it("leaves out substitute rows", () => {
    expect(showsOnFacultyTimetable({ id: "substitute_1", assignmentId: "a1" }, by({ id: "a1" }))).toBe(false);
  });
});
