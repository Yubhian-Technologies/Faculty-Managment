import { describe, expect, it } from "vitest";
import { filterFacultyTimetableSlots } from "./facultyTimetableSlots";

describe("filterFacultyTimetableSlots", () => {
  const slots = [
    { id: "slot1", subjectName: "Environmental Engineering Lab", subjectType: "PRACTICAL" },
    { id: "slot2", subjectName: "Technical Talks", subjectType: "THEORY", isNonTeachingLoad: true },
    { id: "slot3", subjectName: "Counselling", subjectType: "NON_TEACHING", kind: "COUNSELLING" },
    { id: "crt_1", subjectName: "CRT", subjectType: "NON_TEACHING", kind: "CRT" },
    { id: "substitute_slot4", subjectName: "Gate" },
  ];

  it("keeps subjects marked Not in teaching load, NON_TEACHING and CRT periods while excluding substitutions by default", () => {
    expect(filterFacultyTimetableSlots(slots).map((s) => s.id)).toEqual(["slot1", "slot2", "slot3", "crt_1"]);
  });

  it("keeps substitution slots when includeSubstitutes is true", () => {
    expect(filterFacultyTimetableSlots(slots, { includeSubstitutes: true }).map((s) => s.id)).toEqual([
      "slot1",
      "slot2",
      "slot3",
      "crt_1",
      "substitute_slot4",
    ]);
  });
});
