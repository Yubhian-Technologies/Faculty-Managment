import { describe, expect, it } from "vitest";
import { coveredSlotKeys, uncoveredPeriods } from "./needsCover";
import type { PeriodSubstitution } from "@/types/leave";

const period = (o: Partial<{ date: string; timetableSlotId: string; sectionId: string; periodNumber: number; subjectId: string; classSlots: { date: string; timetableSlotId: string; sectionId: string; periodNumber: number; subjectId: string }[] }> = {}) => ({
  date: "2026-12-31", timetableSlotId: "slot-1", sectionId: "sec-A", periodNumber: 1, subjectId: "sub-1", ...o,
});
const sub = (o: Partial<PeriodSubstitution> = {}) => ({
  date: "2026-12-31", day: "THU", periodNumber: 1, timetableSlotId: "slot-1", sectionId: "sec-A", subjectId: "sub-1", subjectName: "X",
  substituteFacultyId: "f2", substituteFacultyName: "B", assignedBy: "APPLICANT", ...o,
}) as PeriodSubstitution;

describe("uncoveredPeriods: only classes nobody is asked to take", () => {
  it("lists a class with no substitute at all", () => {
    expect(uncoveredPeriods([period()], {})).toHaveLength(1);
  });
  it("does not list a class that already has a named substitute", () => {
    expect(uncoveredPeriods([period()], { periodSubstitutions: [sub()] })).toEqual([]);
  });
  it("does not list a class whose substitute is still waiting to accept (no duplicate request)", () => {
    expect(uncoveredPeriods([period()], { pendingPeriodSubstitutions: [sub()] })).toEqual([]);
  });
  it("lists the other classes of a partly covered leave", () => {
    const need = uncoveredPeriods([period(), period({ timetableSlotId: "slot-2", periodNumber: 2, subjectId: "sub-2" })], { periodSubstitutions: [sub()] });
    expect(need.map((p) => p.periodNumber)).toEqual([2]);
  });
  it("keeps a class covered after a republish gave its slot a new id (same section, period and subject)", () => {
    expect(uncoveredPeriods([period({ timetableSlotId: "slot-NEW" })], { periodSubstitutions: [sub({ timetableSlotId: "slot-OLD" })] })).toEqual([]);
  });
  it("does not mix up another date, period, section or subject", () => {
    const covered = { periodSubstitutions: [sub()] };
    expect(uncoveredPeriods([period({ date: "2027-01-01", timetableSlotId: "other" })], covered)).toHaveLength(1);
    expect(uncoveredPeriods([period({ timetableSlotId: "other", periodNumber: 2 })], covered)).toHaveLength(1);
    expect(uncoveredPeriods([period({ timetableSlotId: "other", sectionId: "sec-B" })], covered)).toHaveLength(1);
    expect(uncoveredPeriods([period({ timetableSlotId: "other", subjectId: "sub-9" })], covered)).toHaveLength(1);
  });
  it("treats a class taught to several sections as covered when any of its slots has the substitute", () => {
    const a = period({ timetableSlotId: "a", sectionId: "sec-A" });
    const b = period({ timetableSlotId: "b", sectionId: "sec-B" });
    const merged = { ...a, classSlots: [a, b] };
    expect(uncoveredPeriods([merged], { periodSubstitutions: [sub({ timetableSlotId: "b", sectionId: "sec-B" })] })).toEqual([]);
    expect(uncoveredPeriods([merged], {})).toHaveLength(1);
  });
  it("counts a declined pick (removed from both lists) as uncovered again", () => {
    expect(uncoveredPeriods([period()], { periodSubstitutions: [], pendingPeriodSubstitutions: [] })).toHaveLength(1);
  });
  it("never changes its input", () => {
    const required = [period()];
    const req = { periodSubstitutions: [sub()] };
    const before = JSON.stringify({ required, req });
    uncoveredPeriods(required, req);
    expect(JSON.stringify({ required, req })).toBe(before);
    expect(coveredSlotKeys(req).size).toBe(2);
  });
});
