import { describe, expect, it } from "vitest";
import { studentTallyInRange, tallyProgramme } from "./summary";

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

describe("studentTallyInRange", () => {
  const term = { academicYear: "2026-27", semester: 3 };
  const at = (date: string, status: string, over: Record<string, unknown> = {}) => ({ academicYear: "2026-27", semester: 3, date, entries: [{ studentId: "a", status }], ...over });
  it("counts only sessions dated inside the range", () => {
    const sessions = [at("2026-08-01", "PRESENT"), at("2026-08-10", "ABSENT"), at("2026-09-01", "PRESENT")];
    expect(studentTallyInRange(sessions, "a", term, { from: "2026-08-01", to: "2026-08-31" })).toEqual({ held: 2, attended: 1 });
  });
  it("an open end takes everything on that side", () => {
    const sessions = [at("2026-08-01", "PRESENT"), at("2026-09-01", "PRESENT")];
    expect(studentTallyInRange(sessions, "a", term, { from: null, to: null })).toEqual({ held: 2, attended: 2 });
    expect(studentTallyInRange(sessions, "a", term, { from: "2026-08-15", to: null })).toEqual({ held: 1, attended: 1 });
  });
  it("leaves out another semester or year, and a session the student is not on", () => {
    const sessions = [at("2026-08-01", "PRESENT", { semester: 4 }), at("2026-08-02", "PRESENT", { academicYear: "2025-26" }), at("2026-08-03", "PRESENT", { entries: [{ studentId: "b", status: "PRESENT" }] })];
    expect(studentTallyInRange(sessions, "a", term, { from: null, to: null })).toEqual({ held: 0, attended: 0 });
  });
  it("counts On Duty as attended", () => {
    expect(studentTallyInRange([at("2026-08-01", "ON_DUTY")], "a", term, { from: null, to: null })).toEqual({ held: 1, attended: 1 });
  });
});
