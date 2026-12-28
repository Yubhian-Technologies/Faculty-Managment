import { describe, expect, it } from "vitest";
import { applyAdjustments, coFacultyHandOver, type LegInForce } from "./rules";
import type { TimetableSlot } from "@/types";

// Two faculty share one theory class; one of them hands it to a colleague of another subject.
const slot = (facultyId: string, extra: Partial<TimetableSlot> = {}) => ({
  id: `slot-${facultyId}`, facultyId, assignmentId: `ta-${facultyId}`, sectionId: "me-a", day: "TUE",
  periodNumber: 3, subjectId: "fm", ...extra,
}) as TimetableSlot & { id: string };

const leg = (extra: Partial<LegInForce> = {}) => ({
  adjustmentId: "a1", slotId: "slot-giver", sectionId: "me-a", day: "TUE", periodNumber: 3,
  fromFacultyId: "giver", fromFacultyName: "Giver", fromSubjectId: "fm", fromSubjectName: "Fluid Mechanics",
  toFacultyId: "taker", toFacultyName: "Taker", toSubjectId: "mfg", toSubjectName: "Manufacturing",
  toAssignmentId: "ta-taker", ...extra,
}) as LegInForce;

const day = (facultyId: string, legs: LegInForce[], extra: Partial<TimetableSlot> = {}) =>
  applyAdjustments([slot(facultyId, extra)], legs, facultyId, "c1").map((s) => s.id);

describe("a shared class handed over by one of its faculty", () => {
  it("leaves the co-faculty's day as well as the giver's", () => {
    expect(day("giver", [leg()])).toEqual([]);
    expect(day("co", [leg()])).toEqual([]);
  });

  it("stays when the period, section, day or subject differs", () => {
    for (const other of [{ periodNumber: 4 }, { sectionId: "me-b" }, { day: "WED" }, { fromSubjectId: "tom" }] as Partial<LegInForce>[]) {
      expect(day("co", [leg(other)])).toEqual(["slot-co"]);
    }
  });

  it("stays for lab batches, elective batches and counselling", () => {
    expect(day("co", [leg()], { labBatch: "Batch 1" })).toEqual(["slot-co"]);
    expect(coFacultyHandOver({ ...slot("co"), electiveBatch: "A" }, [leg()])).toBeUndefined();
    expect(coFacultyHandOver({ ...slot("co"), counsellorUid: "u1" }, [leg()])).toBeUndefined();
    expect(day("co", [leg({ giverLab: true })])).toEqual(["slot-co"]);
  });

  it("stays when the taker teaches the same subject, or is the co-faculty", () => {
    expect(day("co", [leg({ toSubjectId: "fm" })])).toEqual(["slot-co"]);
    expect(day("co", [leg({ toFacultyId: "co" })])).toContain("slot-co");
  });
});
