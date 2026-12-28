import { describe, expect, it } from "vitest";
import { assignmentSemesterStatus, completedSemesterLockError, loadSemester, semesterIsOver } from "./assignmentSemester";
import { toStored } from "@/lib/college/semesterDates";

// Year 2: Semester 3 runs 01/07 - 30/11/2026 (class work to 31/10), Semester 4 from 07/12/2026.
const timing = {
  semesters: toStored([
    { semester: 3, start: "2026-07-01", classWorkStart: "2026-07-01", classWorkEnd: "2026-10-31", end: "2026-11-30" },
    { semester: 4, start: "2026-12-07", classWorkStart: "2026-12-07", classWorkEnd: "2027-04-10", end: "2027-04-30" },
  ]),
} as never;
const at = (iso: string) => new Date(`${iso}T06:00:00Z`);

describe("teaching assignment vs semester", () => {
  it("counts only the working semester's assignments", () => {
    expect(assignmentSemesterStatus({ timetableSemester: 3 }, timing, at("2026-08-01"))).toBe("CURRENT");
    expect(assignmentSemesterStatus({ timetableSemester: 4 }, timing, at("2026-08-01"))).toBe("UPCOMING"); // assigned ahead
    expect(assignmentSemesterStatus({ timetableSemester: 3 }, timing, at("2026-10-31"))).toBe("CURRENT"); // last class-work day
    expect(assignmentSemesterStatus({ timetableSemester: 3 }, timing, at("2026-11-15"))).toBe("ENDED"); // posting only: class work over, load ends
    expect(assignmentSemesterStatus({ timetableSemester: 4 }, timing, at("2026-11-15"))).toBe("CURRENT"); // the next one, once assigned, counts
  });

  it("after the Semester End the old one is history and the next one is current (fresh)", () => {
    expect(assignmentSemesterStatus({ timetableSemester: 3 }, timing, at("2026-12-02"))).toBe("ENDED");
    expect(assignmentSemesterStatus({ timetableSemester: 4 }, timing, at("2026-12-02"))).toBe("CURRENT");
  });

  it("recorded past ones are history; untagged or no-semester ones stay current as before", () => {
    expect(assignmentSemesterStatus({ isPast: true, timetableSemester: 3 }, timing, at("2026-08-01"))).toBe("ENDED");
    expect(assignmentSemesterStatus({}, timing, at("2026-12-02"))).toBe("CURRENT");
    expect(assignmentSemesterStatus({ timetableSemester: 3 }, { semesters: [] } as never, at("2026-12-02"))).toBe("CURRENT");
  });

  it("a semester no longer in the list (replaced by next year's dates) is history", () => {
    expect(assignmentSemesterStatus({ timetableSemester: 1 }, timing, at("2026-08-01"))).toBe("ENDED");
  });

  it("load semester: running until Class-Work End, then the next one, or none when no next is set", () => {
    expect(loadSemester(timing, at("2026-08-01"))).toBe(3);
    expect(loadSemester(timing, at("2026-11-15"))).toBe(4);
    expect(loadSemester(timing, at("2026-12-02"))).toBe(4);
    const lastOnly = { semesters: toStored([{ semester: 3, start: "2026-07-01", classWorkStart: "2026-07-01", classWorkEnd: "2026-10-31", end: "2026-11-30" }]) } as never;
    expect(loadSemester(lastOnly, at("2026-11-15"))).toBe(-1);
    expect(assignmentSemesterStatus({ timetableSemester: 3 }, lastOnly, at("2026-11-15"))).toBe("ENDED");
    expect(loadSemester({ semesters: [] } as never, at("2026-11-15"))).toBe(null);
  });

  it("a semester is over only after its Semester End, so reports keep it through posting only", () => {
    expect(semesterIsOver(3, timing, at("2026-11-15"))).toBe(false);
    expect(semesterIsOver(3, timing, at("2026-11-30"))).toBe(false);
    expect(semesterIsOver(3, timing, at("2026-12-02"))).toBe(true);
    expect(semesterIsOver(4, timing, at("2026-12-02"))).toBe(false);
    expect(semesterIsOver(undefined, timing, at("2026-12-02"))).toBe(false);
    expect(semesterIsOver(3, { semesters: [] } as never, at("2026-12-02"))).toBe(false);
    expect(semesterIsOver(3, null, at("2026-12-02"))).toBe(false);
  });

  it("rejects modifying an assignment after its Semester End even when isPast is false", () => {
    // Semester 3 ended on Nov 30; on Dec 5, even with isPast: false, changes are blocked.
    expect(completedSemesterLockError({ timetableSemester: 3, isPast: false }, timing, at("2026-12-05"))).toMatch(/ended on 30\/11\/2026|ended on/i);
    // Still open during class work and posting-only before Nov 30; upcoming Semester 4 is editable on Dec 5.
    expect(completedSemesterLockError({ timetableSemester: 3, isPast: false }, timing, at("2026-11-30"))).toBeNull();
    expect(completedSemesterLockError({ timetableSemester: 4, isPast: false }, timing, at("2026-12-05"))).toBeNull();
    // Moved to pastSemesters after Nov 30 or flagged semesterStatus ENDED is also locked.
    const archived = {
      semesters: toStored([{ semester: 4, start: "2026-12-07", classWorkStart: "2026-12-07", classWorkEnd: "2027-04-10", end: "2027-04-30" }]),
      pastSemesters: toStored([{ semester: 3, start: "2026-07-01", classWorkStart: "2026-07-01", classWorkEnd: "2026-10-31", end: "2026-11-30" }]),
    } as never;
    expect(completedSemesterLockError({ timetableSemester: 3, isPast: false }, archived, at("2026-12-05"))).toBeTruthy();
    expect(completedSemesterLockError({ semesterStatus: "ENDED", isPast: false }, timing, at("2026-12-05"))).toBeTruthy();
  });
});
