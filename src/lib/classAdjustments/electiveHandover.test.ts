import { beforeEach, describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { checkFacultyPeriodWindow, getFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import { electivePeriodsFrom } from "@/lib/openElectives/groupPeriods";
import { invalidateClassAdjustmentCache } from "./inForce";
import { foldElectivePeriods } from "./rules";
import { describe as describeAdjustment } from "./server";
import type { ClassAdjustmentLeg } from "@/types";

// An ELECTIVE batch is one class that has a timetable slot in every section its students sit in. It is handed over as ONE
// adjustment (a leg per section, one colleague, attendance only) and stays ONE elective card for whoever takes it.

const C = "colleges/c1";
const DATE = "2026-10-06"; // a Tuesday
const nowAtIST = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return new Date(Date.UTC(2026, 9, 6, h - 5, m - 30, 0)); };

const SECTIONS = [["sec1", "CSE-A", "aA1"], ["sec2", "CSE-B", "aA2"], ["sec3", "CSE-C", "aA3"]] as const;

const electiveLeg = ([sectionId, sectionName, assignmentId]: readonly [string, string, string]): ClassAdjustmentLeg => ({
  slotId: `slot_${sectionId}`, day: "TUE", periodNumber: 1, startTime: "09:00", endTime: "10:00",
  department: "CSE", courseId: "co1", year: 2, sectionId, sectionName,
  fromFacultyId: "fA", fromFacultyName: "Asha", fromAssignmentId: assignmentId, fromSubjectId: "subE", fromSubjectName: "Cloud Computing",
  toFacultyId: "fB", toFacultyName: "Bala", toAssignmentId: assignmentId, toSubjectId: "subE", toSubjectName: "Cloud Computing",
  elective: { groupId: "g1", batch: "B1" },
});

function seedElective(status: "ACCEPTED" | "PENDING") {
  const docs: Record<string, Record<string, unknown>> = {
    [`${C}/courseYearTimings/co1_year2`]: { courseId: "co1", year: 2, collegeEndTime: "16:00", periods: [{ period: 1, startTime: "09:00", endTime: "10:00" }] },
    [`${C}/classAdjustments/adjE`]: { date: DATE, status, kind: "ADJUST", legs: SECTIONS.map(electiveLeg) },
  };
  for (const [sectionId, , assignmentId] of SECTIONS) {
    docs[`${C}/timetableSlots/slot_${sectionId}`] = {
      facultyId: "fA", assignmentId, day: "TUE", periodNumber: 1, sectionId, subjectId: "subE", subjectName: "Cloud Computing",
      courseId: "co1", year: 2, department: "CSE", electiveGroupId: "g1", electiveBatch: "B1",
    };
  }
  return new FakeFirestore(docs) as unknown as FirebaseFirestore.Firestore;
}

describe("elective batch: handed over as one class", () => {
  beforeEach(() => invalidateClassAdjustmentCache());

  it("the slots of one batch period fold into one unit; an ordinary period stays on its own", () => {
    const slot = (id: string, over: Record<string, unknown> = {}) => ({ id, slot: { periodNumber: 1, electiveGroupId: "g1", electiveBatch: "B1", ...over } });
    const units = foldElectivePeriods([
      slot("a"), slot("b"), slot("c"),
      slot("n", { electiveGroupId: undefined, electiveBatch: undefined }),
      slot("d", { periodNumber: 2 }),
      slot("e", { electiveBatch: "B2" }),
    ]);
    expect(units.map((u) => u.map((x) => x.id))).toEqual([["a", "b", "c"], ["n"], ["d"], ["e"]]);
  });

  it("ACCEPTED: the giver loses all three sections; the colleague gets all three, still one elective batch, on the giver's assignments", async () => {
    const db = seedElective("ACCEPTED");
    expect(await getFacultyPeriodsForDate(db, "c1", "fA", DATE)).toEqual([]);
    const taken = await getFacultyPeriodsForDate(db, "c1", "fB", DATE);
    expect(taken.map((p) => [p.slot.sectionId, p.slot.assignmentId, p.slot.subjectName])).toEqual([
      ["sec1", "aA1", "Cloud Computing"], ["sec2", "aA2", "Cloud Computing"], ["sec3", "aA3", "Cloud Computing"],
    ]);
    expect(taken.every((p) => (p.slot as { electiveGroupId?: string }).electiveGroupId === "g1" && (p.slot as { electiveBatch?: string }).electiveBatch === "B1")).toBe(true);
    // Mark Attendance folds them into ONE card for the colleague (not three section classes).
    const cards = await electivePeriodsFrom(db, "c1", taken as never, DATE, 9 * 60 + 15);
    expect(cards).toHaveLength(1);
    expect(cards[0]).toMatchObject({ groupId: "g1", batch: "B1", periodNumber: 1, sections: ["sec1", "sec2", "sec3"] });
  });

  it("the colleague can post each section's attendance (under the giver's assignment); the giver cannot any more", async () => {
    const db = seedElective("ACCEPTED");
    for (const [, , assignmentId] of SECTIONS) {
      const ok = await checkFacultyPeriodWindow(db, "c1", "fB", assignmentId, DATE, nowAtIST("09:15"));
      expect(ok.ok).toBe(true);
      const no = await checkFacultyPeriodWindow(db, "c1", "fA", assignmentId, DATE, nowAtIST("09:15"));
      expect(no).toEqual({ ok: false, reason: "NOT_SCHEDULED" });
    }
  });

  it("PENDING changes nothing: the giver still has the whole batch", async () => {
    const db = seedElective("PENDING");
    expect((await getFacultyPeriodsForDate(db, "c1", "fA", DATE)).map((p) => p.slot.sectionId)).toEqual(["sec1", "sec2", "sec3"]);
    expect(await getFacultyPeriodsForDate(db, "c1", "fB", DATE)).toEqual([]);
  });

  it("the notice names the batch once, with its sections, not one clause per section", () => {
    const text = describeAdjustment({ date: DATE, legs: SECTIONS.map(electiveLeg) });
    expect(text).toContain("Cloud Computing (elective B1) CSE-A, CSE-B, CSE-C Period 1");
    expect(text.match(/to Bala/g)).toHaveLength(1);
  });
});
