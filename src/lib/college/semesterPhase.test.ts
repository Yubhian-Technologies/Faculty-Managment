import { describe, expect, it } from "vitest";
import { attendancePostingCheck, classDaySemester, classRunsOn, classesRunning, isCurrentSemesterItem, semesterState, workingSemester } from "./semesterPhase";
import { toStored, type SemesterDates } from "./semesterDates";

const sem = (semester: number, start: string, cwStart: string, cwEnd: string, end: string, academicYear = "2026-27"): SemesterDates =>
  ({ semester, start, classWorkStart: cwStart, classWorkEnd: cwEnd, end, academicYear });

// II Year, 2026-27: Semester 3 (classes start a week late, then a posting-only month), Semester 4 (all four the same).
const s3 = sem(3, "2026-07-01", "2026-07-07", "2026-10-31", "2026-11-30");
const s4 = sem(4, "2026-12-07", "2026-12-07", "2027-04-10", "2027-04-10");
const lastYearS3 = sem(3, "2025-07-01", "2025-07-01", "2025-11-15", "2025-11-30", "2025-26");
const timing = { semesters: toStored([s3, s4]), pastSemesters: toStored([lastYearS3]) };

describe("phase on each date", () => {
  const phase = (d: string) => semesterState(timing, d).phase;
  it("walks Setup -> Opened -> Class Work -> Posting Only -> Setup -> next semester", () => {
    expect(phase("2026-06-30")).toBe("SETUP");
    expect(phase("2026-07-01")).toBe("OPENED");
    expect(phase("2026-07-06")).toBe("OPENED");
    expect(phase("2026-07-07")).toBe("CLASS_WORK");
    expect(phase("2026-10-31")).toBe("CLASS_WORK");
    expect(phase("2026-11-01")).toBe("POSTING_ONLY");
    expect(phase("2026-11-30")).toBe("POSTING_ONLY");
    expect(phase("2026-12-01")).toBe("SETUP");
    expect(phase("2026-12-07")).toBe("CLASS_WORK"); // Semester Start = Class-Work Start: no Opened days
    expect(phase("2027-04-11")).toBe("SETUP");
  });

  it("uses IST days for instants (00:01 IST on 1 Nov is after class work)", () => {
    expect(semesterState(timing, new Date("2026-10-31T18:29:00Z")).phase).toBe("CLASS_WORK");
    expect(semesterState(timing, new Date("2026-10-31T18:31:00Z")).phase).toBe("POSTING_ONLY");
  });

  it("no semester dates = NONE (old behaviour)", () => {
    expect(semesterState({ semesters: [] }, "2026-08-01").phase).toBe("NONE");
    expect(semesterState(null, "2026-08-01").phase).toBe("NONE");
  });

  it("only Class Work runs classes", () => {
    expect(classesRunning(semesterState(timing, "2026-07-03"))).toBe(false);
    expect(classesRunning(semesterState(timing, "2026-08-03"))).toBe(true);
    expect(classesRunning(semesterState(timing, "2026-11-03"))).toBe(false);
  });
});

describe("working semester (timetable, teaching load, workload)", () => {
  const working = (d: string) => workingSemester(semesterState(timing, d))?.semester ?? null;
  it("is the running semester, kept through Posting Only, then the next one in Setup", () => {
    expect(working("2026-08-01")).toBe(3);
    expect(working("2026-11-15")).toBe(3);
    expect(working("2026-12-03")).toBe(4); // Setup: preparing Semester 4
    expect(working("2027-05-01")).toBeNull(); // every semester ended, next not set: nothing current (reset)
  });

  it("previous includes last year's kept semester", () => {
    expect(semesterState(timing, "2026-06-15").previous?.academicYear).toBe("2025-26");
    expect(semesterState(timing, "2026-12-03").previous?.semester).toBe(3);
  });
});

describe("class days", () => {
  it("are Class-Work Start .. End, past years included", () => {
    expect(classDaySemester(timing, "2026-07-03")).toBeNull();
    expect(classDaySemester(timing, "2026-07-07")?.semester).toBe(3);
    expect(classDaySemester(timing, "2026-11-05")).toBeNull();
    expect(classDaySemester(timing, "2025-09-01")?.academicYear).toBe("2025-26");
  });
});

describe("attendance posting", () => {
  const check = (classDate: string, today: string) => attendancePostingCheck(timing, classDate, today);
  it("is open for this semester's class days from Semester Start to Semester End", () => {
    expect(check("2026-08-03", "2026-08-03").ok).toBe(true);
    expect(check("2026-10-31", "2026-11-20").ok).toBe(true); // Posting Only: last class day, posted late
    expect(check("2026-10-31", "2026-11-30").ok).toBe(true); // last day of posting
  });

  it("refuses once the semester has ended, before it starts, or outside class days", () => {
    const after = check("2026-10-31", "2026-12-01");
    expect(after.ok === false && after.reason).toBe("NO_SEMESTER");
    expect(after.ok === false && after.message).toMatch(/closed on 30\/11\/2026\. Semester 4 starts on 07\/12\/2026/);
    const opened = check("2026-07-03", "2026-07-03");
    expect(opened.ok === false && opened.reason).toBe("NOT_A_CLASS_DAY");
    const exam = check("2026-11-05", "2026-11-10");
    expect(exam.ok === false && exam.reason).toBe("NOT_A_CLASS_DAY");
    const earlier = check("2026-06-20", "2026-08-03");
    expect(earlier.ok === false && earlier.reason).toBe("OTHER_SEMESTER");
    const future = check("2026-08-05", "2026-08-03");
    expect(future.ok === false && future.reason).toBe("FUTURE_DATE");
  });

  it("applies no semester rule where none is configured", () => {
    expect(attendancePostingCheck({ semesters: [] }, "2026-08-03", "2026-08-03").ok).toBe(true);
  });
});

describe("is this item current", () => {
  const at = (d: string) => semesterState(timing, d);
  it("matches the working semester (and academic year when both carry one)", () => {
    expect(isCurrentSemesterItem({ semester: 3, academicYear: "2026-27" }, at("2026-08-01"))).toBe(true);
    expect(isCurrentSemesterItem({ semester: 3 }, at("2026-08-01"))).toBe(true); // assignment without a year tag
    expect(isCurrentSemesterItem({ semester: 3, academicYear: "2025-26" }, at("2026-08-01"))).toBe(false); // last year's
    expect(isCurrentSemesterItem({ semester: 4 }, at("2026-08-01"))).toBe(false);
    expect(isCurrentSemesterItem({ semester: 3 }, at("2026-12-03"))).toBe(false); // Setup for Semester 4: fresh
    expect(isCurrentSemesterItem({ semester: 4 }, at("2026-12-03"))).toBe(true);
  });

  it("treats untagged items as history, except where there are no semesters", () => {
    expect(isCurrentSemesterItem({}, at("2026-08-01"))).toBe(false);
    expect(isCurrentSemesterItem({}, semesterState({ semesters: [] }, "2026-08-01"))).toBe(true);
  });

  it("nothing is current after the last semester ends with no next one set", () => {
    expect(isCurrentSemesterItem({ semester: 4 }, at("2027-05-01"))).toBe(false);
  });
});

describe("classRunsOn (Free Faculty, Invigilation, leave cover)", () => {
  it("runs only on class days of the slot's own semester", () => {
    expect(classRunsOn(timing, "2026-08-03", 3, "2026-27")).toBe(true);
    expect(classRunsOn(timing, "2026-07-03", 3)).toBe(false); // Opened, before class work
    expect(classRunsOn(timing, "2026-11-05", 3)).toBe(false); // exam weeks (Posting Only)
    expect(classRunsOn(timing, "2026-12-03", 3)).toBe(false); // between semesters
    expect(classRunsOn(timing, "2026-12-10", 3)).toBe(false); // Semester 4's day, a Semester 3 slot
    expect(classRunsOn(timing, "2026-12-10", 4)).toBe(true);
    expect(classRunsOn(timing, "2026-08-03", 3, "2025-26")).toBe(false); // last year's slot
  });

  it("keeps the old behaviour with no semester dates or no timing", () => {
    expect(classRunsOn({ semesters: [] }, "2026-11-05", 3)).toBe(true);
    expect(classRunsOn(null, "2026-11-05", 3)).toBe(true);
  });
});
