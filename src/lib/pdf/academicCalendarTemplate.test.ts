import { describe, expect, it } from "vitest";
import { getAcademicCalendarHTML } from "./academicCalendarTemplate";

const calendar = {
  programme: "Bachelor of Technology", academicYear: "2026-27", year: 1, batch: "2026", refNo: "VIT/AS/ACD/12/2026", issuedOn: "2026-08-14",
  semesters: [{ semester: 1, map: {}, rows: [{ id: "a", kind: "OTHER" as const, description: "Dasara Holidays", from: "2026-10-19", to: "2026-10-24" }] }],
};

describe("academic calendar PDF html", () => {
  it("prints the reference number and the date", () => {
    const html = getAcademicCalendarHTML({ college: { name: "VIT" }, calendar });
    expect(html).toContain("Ref.No. VIT/AS/ACD/12/2026");
    expect(html).toContain("Date: 14/08/2026");
  });
  it("shortens the programme and bolds holiday rows", () => {
    const html = getAcademicCalendarHTML({ college: { name: "VIT" }, calendar });
    expect(html).toContain("ACADEMIC CALENDAR FOR I B.TECH");
    expect(html).toContain('<tr class="bold"><td class="desc">Dasara Holidays');
  });
  it("titles a revised calendar as revised", () => {
    const html = getAcademicCalendarHTML({ college: { name: "VIT" }, calendar, revised: true });
    expect(html).toContain("REVISED ACADEMIC CALENDAR FOR I B.TECH");
    expect(getAcademicCalendarHTML({ college: { name: "VIT" }, calendar })).not.toContain("REVISED");
  });
});
