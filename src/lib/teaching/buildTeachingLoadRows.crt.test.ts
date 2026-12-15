import { describe, expect, it } from "vitest";
import { buildTeachingLoadRows } from "./buildTeachingLoadRows";

const a = (o: object) => ({ courseName: "B.Tech", year: 2, sectionName: "A", subjectName: "Maths", subjectCode: "M1", hoursPerWeek: 4, ...o });

describe("Teaching Load with CRT", () => {
  it("shows the planned hours less the periods CRT replaces", () => {
    const rows = buildTeachingLoadRows({ currentAssignments: [a({ crtReducedHours: 1 })], department: "CSE" });
    expect(rows.current[0].hoursPerWeek).toBe(3);
  });
  it("is unchanged when CRT does not replace the subject", () => {
    expect(buildTeachingLoadRows({ currentAssignments: [a({})], department: "CSE" }).current[0].hoursPerWeek).toBe(4);
  });
  it("keeps the CRT assignment itself off the load", () => {
    const rows = buildTeachingLoadRows({ currentAssignments: [a({ subjectName: "CRT", isNonTeachingLoad: true, excludeFromResume: true })], department: "CSE" });
    expect(rows.current).toHaveLength(0);
  });
});
