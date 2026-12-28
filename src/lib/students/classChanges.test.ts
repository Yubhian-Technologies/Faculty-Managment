import { describe, expect, it } from "vitest";
import { lessonFor, mergeChanges, type StudentClassChange } from "./classChanges";
import type { LegInForce } from "@/lib/classAdjustments/rules";
import type { TeachingAssignment, TimetableSlot } from "@/types";

const slot = { id: "s1", sectionId: "sec", day: "MON", periodNumber: 2, subjectId: "maths", subjectName: "Maths", facultyId: "asha", facultyName: "Asha" } as TimetableSlot & { id: string };
const leg = { adjustmentId: "a1", slotId: "s1", sectionId: "sec", day: "MON", periodNumber: 2, fromFacultyId: "asha", fromSubjectId: "maths", toFacultyId: "ravi", toFacultyName: "Ravi", toSubjectId: "phy", toSubjectName: "Physics" } as LegInForce;
const own = (facultyId: string, subjectId: string, subjectName: string) => new Map([[facultyId, [{ subjectId, subjectName, subjectType: "THEORY" } as TeachingAssignment]]]);
const kiran = { substituteFacultyId: "kiran", substituteFacultyName: "Kiran" };
const run = (over: Partial<Parameters<typeof lessonFor>[0]> = {}) => lessonFor({ slot, legs: [], sectionSlots: [slot], assignmentsByFaculty: new Map(), ...over });

describe("lessonFor", () => {
  it("leaves an unchanged period alone", () => {
    expect(run()).toEqual({ subjectId: "maths", subjectName: "Maths", facultyName: "Asha", change: null });
  });

  it("shows the taker's own subject for an adjusted class", () => {
    expect(run({ legs: [leg] })).toMatchObject({ subjectName: "Physics", facultyName: "Ravi", change: { kind: "ADJUSTED", originalSubjectName: "Maths", originalFacultyName: "Asha" } });
  });

  it("shows the substitute's own subject when they teach the section", () => {
    const l = run({ substitute: kiran, assignmentsByFaculty: own("kiran", "eng", "English") });
    expect(l).toMatchObject({ subjectName: "English", facultyName: "Kiran", change: { kind: "SUBSTITUTE" } });
  });

  it("never turns a theory period into the substitute's lab, nor a lab period into their theory", () => {
    const lab = run({ substitute: kiran, assignmentsByFaculty: own("kiran", "ppsl", "PPS Lab"), labSubjectIds: new Set(["ppsl"]) });
    expect(lab).toMatchObject({ subjectName: "Maths", facultyName: "Kiran" });
    const theory = run({ substitute: kiran, assignmentsByFaculty: own("kiran", "eng", "English"), labSubjectIds: new Set(["maths"]) });
    expect(theory).toMatchObject({ subjectName: "Maths", facultyName: "Kiran" });
  });

  it("keeps the subject when the substitute does not teach the section", () => {
    expect(run({ substitute: kiran })).toMatchObject({ subjectName: "Maths", facultyName: "Kiran" });
  });

  it("keeps the subject when the substitute already co-teaches the period", () => {
    const co = { ...slot, id: "s2", facultyId: "kiran" };
    const l = run({ substitute: kiran, sectionSlots: [slot, co], assignmentsByFaculty: own("kiran", "eng", "English") });
    expect(l).toMatchObject({ subjectName: "Maths", facultyName: "Kiran" });
  });

  it("puts a substitute on top of an adjusted class", () => {
    expect(run({ legs: [leg], substitute: kiran })).toMatchObject({ subjectName: "Physics", facultyName: "Kiran", change: { kind: "SUBSTITUTE", originalFacultyName: "Asha" } });
  });
});

describe("mergeChanges", () => {
  it("merges faculty of one subject in a period and sorts by date and period", () => {
    const row = (key: string, date: string, periodNumber: number, faculty: string) =>
      ({ key, date, periodNumber, faculty, originalFaculty: "Asha", labBatch: "", room: "" }) as StudentClassChange;
    const out = mergeChanges([row("b", "2026-12-17", 1, "Ravi"), row("a", "2026-12-16", 3, "Kiran"), row("a", "2026-12-16", 3, "Meena")]);
    expect(out.map((r) => [r.key, r.faculty, r.originalFaculty])).toEqual([["a", "Kiran, Meena", "Asha"], ["b", "Ravi", "Asha"]]);
  });
});
