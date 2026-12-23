import { describe, expect, it } from "vitest";
import { tallyProgramme } from "./summary";

describe("tallyProgramme", () => {
  it("counts only the sessions a student is on, with On Duty attended", () => {
    const out = tallyProgramme([
      { entries: [{ studentId: "a", status: "PRESENT" }, { studentId: "b", status: "ABSENT" }] },
      { entries: [{ studentId: "a", status: "ON_DUTY" }] },
    ]);
    expect(out.get("a")).toEqual({ held: 2, attended: 2, percentage: 100 });
    expect(out.get("b")).toEqual({ held: 1, attended: 0, percentage: 0 });
  });
});
