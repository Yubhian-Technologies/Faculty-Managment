import { describe, expect, it } from "vitest";
import { lockIdOf, planAfterClassWork, semesterWindow } from "../../../scripts/lib/afterClassWorkCore.mjs";

const session = (id: string, date: string, sectionId = "s1", extra: Record<string, unknown> = {}) => ({ id, data: { date, sectionId, status: "SUBMITTED", ...extra } });
const leg = (sectionId: string) => ({ sectionId, day: "TUE", periodNumber: 2, fromFacultyId: "f1" });

describe("remove-after-classwork-end", () => {
  const base = { cutoff: "2026-11-21", nextStart: "2027-02-08", semester: 3, sectionIds: new Set(["s1", "s2"]) };

  it("takes only sessions after the cut-off and before the next semester's first class day", () => {
    const plan = planAfterClassWork({
      ...base, adjustments: [],
      sessions: [
        session("a", "2026-11-21"), // the last class day: kept
        session("b", "2026-11-22"), session("c", "2026-11-30", "s2"), // after: removed
        session("d", "2027-02-08"), // the next semester's first class day: kept
      ],
    });
    expect(plan.sessions.map((s: { id: string }) => s.id)).toEqual(["b", "c"]);
  });

  it("leaves other sections and other semesters' sessions alone", () => {
    const plan = planAfterClassWork({
      ...base, adjustments: [],
      sessions: [session("x", "2026-11-25", "other-section"), session("y", "2026-11-25", "s1", { semester: 4 }), session("z", "2026-11-25", "s1", { semester: 3 }), session("u", "2026-11-26")],
    });
    expect(plan.sessions.map((s: { id: string }) => s.id)).toEqual(["z", "u"]); // tagged 3 and untagged
  });

  it("takes an adjustment only when every leg is in a targeted section, with its locks", () => {
    const adj = (id: string, date: string, sections: string[]) => ({ id, data: { date, legs: sections.map(leg) } });
    const plan = planAfterClassWork({ ...base, sessions: [], adjustments: [adj("p", "2026-11-25", ["s1"]), adj("q", "2026-11-25", ["s1", "elsewhere"]), adj("r", "2026-11-20", ["s1"])] });
    expect(plan.adjustments.map((a: { id: string }) => a.id)).toEqual(["p"]);
    expect(plan.lockIds).toEqual([lockIdOf("2026-11-25", leg("s1"))]);
    expect(plan.lockIds[0]).toBe("2026-11-25__s1__TUE__P2__f1");
  });

  it("works out the window from a timing's semester list", () => {
    const list = [
      { semester: 3, start: "2026-08-24", classWorkStart: "2026-08-24", classWorkEnd: "2026-11-21", end: "2026-12-12" },
      { semester: 4, start: "2027-02-08", classWorkStart: "2027-02-10", classWorkEnd: "2027-04-03", end: "2027-04-03" },
    ];
    expect(semesterWindow(list, 3)).toEqual({ classWorkEnd: "2026-11-21", nextStart: "2027-02-10" });
    expect(semesterWindow(list, 4)).toEqual({ classWorkEnd: "2027-04-03", nextStart: null });
    expect(semesterWindow(list, 9)).toBeNull();
  });
});
