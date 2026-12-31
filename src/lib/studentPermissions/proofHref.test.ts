import { describe, expect, it } from "vitest";
import { auditActionText, auditFieldText, auditValueText } from "./auditText";
import { proofHref } from "./proofHref";
import { MAX_STUDENT_DAYS, checkLimits } from "./rules";
import { startedPeriods } from "./revokeCutoff";
import { DEFAULT_LIMITS } from "./types";

const stored = "https://firebasestorage.googleapis.com/v0/b/b/o/student-permission-proofs%2Fc1%2Fu1%2Fa.pdf?alt=media&token=t";

describe("proofHref", () => {
  it("sends an uploaded file through the signed-in route, with the request it belongs to", () => {
    expect(proofHref(stored, "r1")).toBe(`/api/college/student-permissions/proof?file=${encodeURIComponent(stored)}&request=r1`);
    expect(proofHref(stored)).toBe(`/api/college/student-permissions/proof?file=${encodeURIComponent(stored)}`);
  });
  it("leaves a link that is not one of our uploads as it is", () => {
    expect(proofHref("https://example.com/letter.pdf", "r1")).toBe("https://example.com/letter.pdf");
  });
});

describe("students x class days ceiling", () => {
  const input = { categoryId: "external-participation.hackathons", fromDate: "2027-01-05", toDate: "2027-01-05", proof: [] };
  const limits = { ...DEFAULT_LIMITS, proofRequired: false, maxStudentsPerRequest: 500 };
  const errors = (studentCount: number, classDays: number) => checkLimits(input, limits, { studentCount, classDays, typeDisabled: false });

  it("lets the default cap of students run for a full year", () => {
    expect(errors(100, 366)).toEqual([]);
    expect(errors(MAX_STUDENT_DAYS, 1)).not.toContain("too large");
  });
  it("refuses more than the ceiling and says how many students fit", () => {
    expect(errors(500, 312)).toEqual([`500 students over 312 class days is too large for one request. Choose up to 128 students, or fewer days, and raise the rest separately`]);
  });
});

describe("the change trail in words", () => {
  it("says actions, fields and values as the form does", () => {
    expect(auditActionText("DOCUMENTS_ADDED")).toBe("Documents Added");
    expect(auditFieldText("fromDate")).toBe("From");
    expect(auditValueText("fromDate", "2027-01-05")).toBe("05/01/2027");
    expect(auditValueText("periods", [1, 2])).toBe("1, 2");
    expect(auditValueText("periods", "ALL")).toBe("All periods");
    expect(auditValueText("eventLocation", "EXTERNAL")).toBe("External");
    expect(auditValueText("coverageDates", ["2027-01-05", "2027-01-06"])).toBe("2 days");
    expect(auditValueText("proof", [{ name: "Letter" }])).toBe("Letter");
    expect(auditValueText("periodsByDate", { "2027-01-05": [1] })).toBe("05/01/2027: 1");
    expect(auditValueText("venue", null)).toBe("None");
    expect(auditValueText("pastAttendance", "REMOVE")).toBe("Removed");
  });
});

describe("revoking during a day", () => {
  const timings = [{ period: 1, startTime: "09:00" }, { period: 2, startTime: "10:00" }, { period: 3, startTime: "11:00" }];
  it("keeps only the periods that have started", () => {
    expect(startedPeriods("ALL", timings, 9 * 60 - 1)).toEqual([]);
    expect(startedPeriods("ALL", timings, 10 * 60)).toEqual([1, 2]);
    expect(startedPeriods([2, 3], timings, 10 * 60 + 30)).toEqual([2]);
  });
});
