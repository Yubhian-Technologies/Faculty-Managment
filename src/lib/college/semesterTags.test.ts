import { describe, expect, it } from "vitest";
import { planSemesterTags, workingSemesterOn } from "../../../scripts/lib/semesterTagsCore.mjs";

const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const timing = { semesters: [
  { semester: 3, startDate: d("2026-07-01"), endDate: d("2026-11-30") },
  { semester: 4, startDate: d("2026-12-07"), endDate: d("2027-04-30") },
] };

describe("backfill-semester-tags", () => {
  it("uses the working semester: the running one, else the next to start", () => {
    expect(workingSemesterOn(timing.semesters, "2026-08-01")).toBe(3);
    expect(workingSemesterOn(timing.semesters, "2026-12-02")).toBe(4);
    expect(workingSemesterOn(timing.semesters, "2027-05-10")).toBeNull();
  });

  it("tags only untagged, live records of course-years with semester dates", () => {
    const timings = new Map([["co1_year2", timing], ["co9_year1", { semesters: [] }]]);
    const plan = planSemesterTags([
      { id: "a1", kind: "assignment", data: { courseId: "co1", year: 2 } },
      { id: "a2", kind: "assignment", data: { courseId: "co1", year: 2, timetableSemester: 3 } }, // already tagged
      { id: "a3", kind: "assignment", data: { courseId: "co1", year: 2, isPast: true } }, // recorded past
      { id: "s1", kind: "slot", data: { courseId: "co1", year: 2 } },
      { id: "s2", kind: "slot", data: { courseId: "co9", year: 1 } }, // no semester dates
      { id: "s3", kind: "slot", data: { courseId: "co5", year: 1 } }, // shared year, no own timing
    ], timings, "2026-08-01");
    expect(plan.tag).toEqual([
      { id: "a1", kind: "assignment", field: "timetableSemester", semester: 3 },
      { id: "s1", kind: "slot", field: "semester", semester: 3 },
    ]);
    expect(plan.skipped.map((s) => s.id)).toEqual(["s3"]);
  });
});
