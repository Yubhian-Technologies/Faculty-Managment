import { describe, expect, it } from "vitest";
import {
  campaignStatus, canRetry, claimId, countRecipients, fromTreeexStatus, ineligibleReasons, maskNumber,
  attendanceStatusOf, classSectionOf, fitMidReportVariables, midReportVariables, midTotalOf, subjectMarksLine,
} from "./midReport";

describe("HOD WhatsApp Mid report - variables", () => {
  const marks = [
    { name: "Linear Algebra for AI", code: "LAAI", total: 43, outOf: 50, absent: false },
    { name: "Physics for AI", code: "PHY", total: null, outOf: 50, absent: true },
  ];
  it("fills the 8 variables in the approved order", () => {
    const v = midReportVariables({ studentName: "K. Anjali", rollNumber: "26BV1A05A1", reportDate: "2026-12-04", held: 198, attended: 166, percent: 83.8383, midNumber: 1, marks });
    expect(v).toEqual(["K. Anjali", "26BV1A05A1", "04/12/2026", "198", "166", "83.84", "MID-1", "Linear Algebra for AI: 43/50 | Physics for AI: AB"]);
  });
  it("never puts a new-line or tab in a parameter (WhatsApp refuses them)", () => {
    const v = midReportVariables({ studentName: "A\nB\tC", rollNumber: "", reportDate: "2026-12-04", held: 0, attended: 0, percent: null, midNumber: 2, marks: [] });
    for (const x of v) expect(x).not.toMatch(/[\n\t]/);
    expect(v[1]).toBe("-");
    expect(v[5]).toBe("0.00");
    expect(v[7]).toBe("-");
  });
  it("cuts long names to fit, then uses subject codes", () => {
    const long = Array.from({ length: 12 }, (_, i) => ({ name: `A Very Long Subject Name Number ${i} For Testing`, code: `S${i}`, total: 10, outOf: 25, absent: false }));
    const line = subjectMarksLine(long, 300);
    expect(line.length).toBeLessThanOrEqual(300);
    expect(line.startsWith("A Very Long...: 10/25")).toBe(true);
    expect(line.split(" | ")).toHaveLength(12);
    expect(subjectMarksLine(long, 150).startsWith("S0: 10/25")).toBe(true);
  });
  it("masks the number", () => expect(maskNumber("+919876543210")).toBe("+9198XXXXX210"));
});

describe("eligibility", () => {
  const ok = { to: "+919876543210", expectedSubjects: 5, publishedSubjects: 5, hasMarks: true, alreadySent: false, held: 100 };
  it("eligible only with a number, every subject published, marks, attendance, not sent", () => {
    expect(ineligibleReasons(ok)).toEqual([]);
    expect(ineligibleReasons({ ...ok, to: null })).toEqual(["NO_PARENT_NUMBER"]);
    expect(ineligibleReasons({ ...ok, publishedSubjects: 3 })).toEqual(["MARKS_NOT_PUBLISHED"]);
    expect(ineligibleReasons({ ...ok, expectedSubjects: 0, publishedSubjects: 0 })).toEqual(["MARKS_NOT_PUBLISHED"]);
    expect(ineligibleReasons({ ...ok, hasMarks: false })).toEqual(["NO_MARKS"]);
    expect(ineligibleReasons({ ...ok, alreadySent: true })).toEqual(["ALREADY_SENT"]);
  });
  it("one claim per student, academic year, semester, Mid", () => expect(claimId("s1", "2026-27", 1, 2)).toBe("s1__2026-27__s1__m2"));
});

describe("delivery", () => {
  it("maps Treeex statuses", () => {
    expect(fromTreeexStatus("enqueued")).toBe("SUBMITTED");
    expect(fromTreeexStatus("delivered")).toBe("DELIVERED");
    expect(fromTreeexStatus("read")).toBe("READ");
    expect(fromTreeexStatus("failed")).toBe("FAILED");
  });
  it("rolls up the campaign - submitted is never counted as delivered", () => {
    expect(campaignStatus(countRecipients(["QUEUED", "QUEUED"]), false)).toBe("READY");
    expect(campaignStatus(countRecipients(["QUEUED", "SUBMITTED"]), true)).toBe("SENDING");
    expect(campaignStatus(countRecipients(["SUBMITTED", "DELIVERED"]), true)).toBe("SUBMITTED");
    expect(campaignStatus(countRecipients(["DELIVERED", "READ"]), true)).toBe("DELIVERED");
    expect(campaignStatus(countRecipients(["DELIVERED", "FAILED"]), true)).toBe("PARTIALLY_DELIVERED");
    expect(campaignStatus(countRecipients(["FAILED"]), true)).toBe("FAILED");
  });
  it("retries only failed messages that may be retried", () => {
    expect(canRetry({ status: "FAILED", messageId: "m", errorCode: "130429", isRetryable: true })).toBe(true);
    expect(canRetry({ status: "FAILED", messageId: "m", errorCode: "131026", isRetryable: null })).toBe(false); // not on WhatsApp
    expect(canRetry({ status: "FAILED", messageId: "m", errorCode: null, isRetryable: false })).toBe(false);
    expect(canRetry({ status: "FAILED", messageId: null })).toBe(false); // never sent - nothing to retry
    expect(canRetry({ status: "DELIVERED", messageId: "m" })).toBe(false);
    expect(canRetry({ status: "SUBMITTED", messageId: "m" })).toBe(false);
  });
});

describe("values in the college's order", () => {
  it("fills the picked keys, new-line free", () => {
    const v = midReportVariables({ studentName: "A", rollNumber: "R1", reportDate: "2026-12-04", held: 10, attended: 9, percent: 90, midNumber: 1, marks: [], classInCharge: "Mrs. X\nY", hodName: "Dr. H", year: 1, semester: 2 }, ["hodName", "classInCharge", "yearSemester", "percent"]);
    expect(v).toEqual(["Dr. H", "Mrs. X Y", "I Year, Semester II", "90.00"]);
  });
});

describe("staff mobiles", () => {
  it("10 digits, whatever way they were typed", () => {
    const v = midReportVariables({ studentName: "A", rollNumber: "R", reportDate: "2026-12-04", held: 1, attended: 1, percent: 100, midNumber: 1, marks: [], classInChargeMobile: "+91 98765-43210", hodMobile: "" }, ["classInChargeMobile", "hodMobile"]);
    expect(v).toEqual(["9876543210", "-"]);
  });
});

describe("attendance status and Mid total", () => {
  it("bands: below 65 shortage, 65 to below 75 condonation, 75 and above good", () => {
    expect(attendanceStatusOf(64.99)).toBe("Shortage of Attendance");
    expect(attendanceStatusOf(65)).toBe("Attendance under Condonation");
    expect(attendanceStatusOf(74.99)).toBe("Attendance under Condonation");
    expect(attendanceStatusOf(75)).toBe("Good Attendance");
    expect(attendanceStatusOf(null)).toBe("Shortage of Attendance");
  });
  it("adds every subject, absent as 0", () => {
    expect(midTotalOf([{ name: "A", total: 43, outOf: 50, absent: false }, { name: "B", total: null, outOf: 50, absent: true }, { name: "C", total: 36.5, outOf: 50, absent: false }])).toBe("79.5/150");
    expect(midTotalOf([])).toBe("-");
  });
});

describe("class label", () => {
  it("I B.Tech-I Sem.- CSE-A", () => {
    expect(classSectionOf(1, "Bachelor of Technology", 1, "CSE-A")).toBe("I B.Tech-I Sem.- CSE-A");
    expect(classSectionOf(2, "Master of Business Administration", 4, "A")).toBe("II MBA-II Sem.- A");
    expect(classSectionOf(3, "B.Tech", 6, "CE")).toBe("III B.Tech-II Sem.- CE");
  });
});

describe("fits WhatsApp's 1,024 characters", () => {
  const marks = [
    { name: "Engineering Mathematics for Civil and Mechanical Engineering", code: "UG26BS1T04", total: 50, outOf: 50, absent: false },
    { name: "Applied Chemistry", code: "UG26BS1T10", total: 49, outOf: 50, absent: false },
    { name: "Elements of Building Construction Materials and MEP", code: "UG26CE1T01", total: 45, outOf: 50, absent: false },
    { name: "Programming for Problem Solving", code: "UG26CS1T01", total: 49, outOf: 50, absent: false },
    { name: "Engineering Drawing", code: "UG26ME1T02", total: 48, outOf: 50, absent: false },
  ];
  const body = `${"x".repeat(850)} {{1}} {{2}}`;
  it("a message that fits is left alone", () => {
    const v = ["A", subjectMarksLine(marks)];
    expect(fitMidReportVariables("{{1}} {{2}}", ["studentName", "subjectMarks"], v, marks)).toEqual(v);
  });
  it("cuts long subject names first, every mark kept", () => {
    const v = fitMidReportVariables(body, ["studentName", "subjectMarks"], ["A", subjectMarksLine(marks)], marks);
    const text = body.replace(/\{\{(\d)\}\}/g, (_, n) => v[Number(n) - 1]);
    expect(text.length).toBeLessThanOrEqual(1024);
    expect(v[1]).toContain("Applied Chemistry: 49/50");
    expect(v[1]).toContain("...");
    expect(v[1].split(" | ")).toHaveLength(5);
  });
  it("falls back to subject codes when names can't fit", () => {
    const v = fitMidReportVariables(`${"x".repeat(920)} {{1}}`, ["subjectMarks"], [subjectMarksLine(marks)], marks);
    expect(v[0]).toBe("UG26BS1T04: 50/50 | UG26BS1T10: 49/50 | UG26CE1T01: 45/50 | UG26CS1T01: 49/50 | UG26ME1T02: 48/50");
  });
  it("132005 is not retried", () => {
    expect(canRetry({ status: "FAILED", messageId: "m", errorCode: "132005" })).toBe(false);
  });
});
