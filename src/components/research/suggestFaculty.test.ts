import { describe, expect, it } from "vitest";
import { suggestFaculty } from "./InternalFacultyPicker";

const people = [
  { employeeId: "VIT0153", name: "Dr.SRIDEVI BONTHU", department: "CSE" },
  { employeeId: "VIT0900", name: "KOLLI HIMA BINDU", department: "IT", former: true },
  { employeeId: "VIT0678", name: "DIRSUMILLI HIMAJA", department: "IT" },
];

describe("suggestFaculty", () => {
  it("matches a DOI name with initials and titles", () => {
    expect(suggestFaculty("Dr. K. Hima Bindu", people).map((p) => p.employeeId)).toEqual(["VIT0900"]);
    expect(suggestFaculty("Sridevi Bonthu", people).map((p) => p.employeeId)).toEqual(["VIT0153"]);
  });
  it("matches surname-first and initial forms, best match first", () => {
    expect(suggestFaculty("Bonthu S", people).map((p) => p.employeeId)).toEqual(["VIT0153"]);
    expect(suggestFaculty("Hima Bindu Valiveti", people).map((p) => p.employeeId)).toEqual(["VIT0900"]);
  });
  it("suggests nobody for a name that is not on the list", () => {
    expect(suggestFaculty("Sun Huh", people)).toEqual([]);
    expect(suggestFaculty("K", people)).toEqual([]);
  });
});
