import { describe, expect, it } from "vitest";
import { batchStartYear, detainedStay, dueToLeaveSection, isJuniorBatch, planDetain, planPlacement } from "./lifecycle";

const now = new Date("2026-10-07");
const regular = { status: "REGULAR" as const, year: 3, department: "CSE", section: "A", courseId: "c1" };
const detained = { ...regular, status: "DETAINED" as const };
const target = { name: "B", year: 3, department: "CSE", courseId: "c1", courseName: "BTech" };

describe("planDetain", () => {
  it("only flags the student - nothing is moved", () => {
    const p = planDetain(regular, { now, reason: "attendance" });
    expect(p.ok).toBe(true);
    if (p.ok) {
      expect(p.update).toMatchObject({ status: "DETAINED", detainedFromYear: 3, detainedFromSection: "A", detainedReason: "attendance" });
      expect(p.update).not.toHaveProperty("section");
      expect(p.update).not.toHaveProperty("year");
    }
  });
  it("refuses graduated, discontinued and already-detained students", () => {
    expect(planDetain({ ...regular, status: "GRADUATED" }, { now }).ok).toBe(false);
    expect(planDetain({ ...regular, status: "DISCONTINUED" }, { now }).ok).toBe(false);
    expect(planDetain(detained, { now }).ok).toBe(false);
  });
});

describe("planPlacement", () => {
  it("puts a detained student into a same-year section and makes them regular again", () => {
    const p = planPlacement(detained, target, { now });
    expect(p.ok).toBe(true);
    if (p.ok) expect(p.update).toMatchObject({ status: "REGULAR", year: 3, section: "B", labBatch: "" });
  });
  it("is only for detained students", () => {
    expect(planPlacement(regular, target, { now }).ok).toBe(false);
  });
  it("refuses a different year", () => {
    expect(planPlacement(detained, { ...target, year: 2 }, { now }).ok).toBe(false);
    expect(planPlacement(detained, { ...target, year: 4 }, { now }).ok).toBe(false);
  });
  it("refuses the section the student is already in", () => {
    expect(planPlacement(detained, { ...target, name: "A" }, { now }).ok).toBe(false);
  });
  it("only accepts a junior batch when both batches are known, and adopts its batch", () => {
    const s = { ...detained, batch: "2023-2027" };
    const ok = planPlacement(s, { ...target, batch: "2024-2028" }, { now });
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.update.batch).toBe("2024-2028");
    expect(planPlacement(s, { ...target, batch: "2023-27" }, { now }).ok).toBe(false);
    expect(planPlacement(s, { ...target, batch: "2022-26" }, { now }).ok).toBe(false);
    expect(planPlacement(s, target, { now }).ok).toBe(true); // batch not recorded on the section
  });
  it("refuses a different programme", () => {
    expect(planPlacement(detained, target, { now, studentCatalogId: "btech", targetCatalogId: "mba" }).ok).toBe(false);
  });
});

describe("batches", () => {
  it("reads the start year of a batch", () => {
    expect(batchStartYear("2024-28")).toBe(2024);
    expect(batchStartYear("")).toBeNull();
    expect(isJuniorBatch(undefined, "2024-28")).toBe(true);
  });
});

describe("detained student and their section", () => {
  const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
  const timing = {
    semesters: [
      { semester: 3, startDate: d("2026-07-01"), classWorkStart: d("2026-07-06"), classWorkEnd: d("2026-11-21"), endDate: d("2026-12-12"), academicYear: "2026-27" },
      { semester: 4, startDate: d("2026-12-21"), classWorkStart: d("2026-12-21"), classWorkEnd: d("2027-04-10"), endDate: d("2027-04-30"), academicYear: "2026-27" },
    ],
  } as never;

  it("stays in the section until the Class-Work End of the semester they are detained in", () => {
    expect(detainedStay(timing, new Date("2026-10-07T06:00:00Z"))).toEqual({ leaveNow: false, until: "2026-11-21" });
    expect(detainedStay(timing, new Date("2026-07-02T06:00:00Z"))).toEqual({ leaveNow: false, until: "2026-11-21" }); // opened, before class work
  });
  it("leaves at once when class work is already over, and stays when no semester dates are set", () => {
    expect(detainedStay(timing, new Date("2026-12-01T06:00:00Z"))).toEqual({ leaveNow: true, until: null }); // posting only
    expect(detainedStay(timing, new Date("2026-12-15T06:00:00Z"))).toEqual({ leaveNow: true, until: null }); // between semesters
    expect(detainedStay(null, now)).toEqual({ leaveNow: false, until: null });
  });
  it("records where they were and when they leave; leaving now empties the section", () => {
    const stays = planDetain({ ...regular, batch: "2024-28", secondaryDepartment: null }, { now, reason: "attendance", stay: { leaveNow: false, until: "2026-11-21" } });
    expect(stays.ok && stays.update).toMatchObject({ detainedUntil: "2026-11-21", detainedFromBatch: "2024-28", detainedFromCourseId: "c1" });
    expect(stays.ok && stays.update).not.toHaveProperty("section");
    const leaves = planDetain(regular, { now, reason: "attendance", stay: { leaveNow: true, until: null } });
    expect(leaves.ok && leaves.update).toMatchObject({ section: "", labBatch: "", detainedFromSection: "A" });
  });
  it("is due to leave only the day after the Class-Work End, once", () => {
    const s = { status: "DETAINED", section: "A", detainedUntil: "2026-11-21" };
    expect(dueToLeaveSection(s, "2026-11-21")).toBe(false);
    expect(dueToLeaveSection(s, "2026-11-22")).toBe(true);
    expect(dueToLeaveSection({ ...s, section: "" }, "2026-11-22")).toBe(false);
    expect(dueToLeaveSection({ ...s, detainedUntil: null }, "2027-01-01")).toBe(false);
    expect(dueToLeaveSection({ ...s, status: "REGULAR" }, "2026-11-22")).toBe(false);
  });
  it("placement marks the student as repeating from their old batch", () => {
    const p = planPlacement({ ...detained, section: "", batch: "2023-27" }, { ...target, batch: "2024-28" }, { now });
    expect(p.ok && p.update).toMatchObject({ status: "REGULAR", repeatingFromBatch: "2023-27", batch: "2024-28", detainedUntil: null });
  });
});

describe("a detention misses one semester", () => {
  const student = { status: "DETAINED" as const, year: 2, department: "CSE", section: "", courseId: "c", batch: "2024-2028", detainedSemester: 4 };
  const target = { name: "A", year: 2, department: "CSE", courseId: "c", courseName: "BTech", batch: "2025-2029" };
  const now = new Date("2026-12-01T00:00:00Z");

  it("records the semester they were detained in", () => {
    const p = planDetain({ status: "REGULAR", year: 2, department: "CSE", section: "A", courseId: "c" } as never, { now, reason: "x", semester: 4 });
    expect(p.ok && p.update.detainedSemester).toBe(4);
  });
  it("refuses a placement into a batch still in an earlier semester", () => {
    const p = planPlacement(student as never, target as never, { now, targetSemester: 3 });
    expect(p).toMatchObject({ ok: false });
    expect(!p.ok && p.reason).toMatch(/Semester II-I.*Semester II-II/);
  });
  it("allows it once the batch is at, or past, that semester, or when unknown", () => {
    expect(planPlacement(student as never, target as never, { now, targetSemester: 4 }).ok).toBe(true);
    expect(planPlacement(student as never, target as never, { now, targetSemester: null }).ok).toBe(true);
    expect(planPlacement({ ...student, detainedSemester: undefined } as never, target as never, { now, targetSemester: 1 }).ok).toBe(true);
  });
});
