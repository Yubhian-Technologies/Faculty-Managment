import { describe, expect, it } from "vitest";
import { classLine, semesterPosition } from "./classLabels";

const btech = { name: "Bachelor of Technology", code: "BTECH" };
const at = (d: string) => new Date(`${d}T00:00:00Z`);
const range = (semester: number, from: string, to: string) => ({ semester, startDate: at(from), endDate: at(to) });
// Numbered across the course: III year is 5 and 6.
const timing = { semesters: [range(5, "2026-06-29", "2026-11-28"), range(6, "2026-12-10", "2027-05-08")] } as unknown as Parameters<typeof semesterPosition>[0];

describe("class labels on permission cards", () => {
  it("writes the class the way the college does", () => {
    expect(classLine({ department: "CSE", year: 3, section: "CSE-D" }, btech, 2)).toBe("III B.Tech. II Sem. CSE-D");
    expect(classLine({ department: "CSE", year: 3, section: "D" }, btech, 1)).toBe("III B.Tech. I Sem. CSE-D");
    expect(classLine({ department: "MECHANICAL ENGINEERING", year: 1, section: "ME" }, btech, 1)).toBe("I B.Tech. I Sem. ME");
  });

  it("leaves out what is not known", () => {
    expect(classLine({ department: "CSE", year: 3, section: "CSE-D" }, btech)).toBe("III B.Tech. CSE-D");
    expect(classLine({ department: "CSE", year: 3, section: "CSE-D" })).toBe("III Year CSE-D");
  });

  it("finds the semester's place in the year from the first date that falls in one", () => {
    expect(semesterPosition(timing, [at("2026-12-19")])).toBe(2);
    expect(semesterPosition(timing, [at("2026-12-01"), at("2026-09-01")])).toBe(1);
    expect(semesterPosition(timing, [at("2025-12-19")])).toBeUndefined();
    expect(semesterPosition(null, [at("2026-12-19")])).toBeUndefined();
  });
});
