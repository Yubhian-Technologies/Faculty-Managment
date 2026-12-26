import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// A leave substitute who teaches the section teaches THEIR OWN subject in a theory period (posted under their own
// assignment); one who doesn't teach it (another department, no subject) marks attendance only under the absent
// faculty's subject, with no Record of the Class Work needed. A LAB period is always taken as it is - the absent
// faculty's lab and batch, attendance only - whatever the substitute teaches there.

vi.mock("@/lib/leave/periodCoverage", () => ({
  resolveSubstituteSlotsForDate: vi.fn(async (_db: unknown, _c: string, subId: string) =>
    subId === "fB" || subId === "fC" ? new Map([["slotA1", { originalFacultyId: "uA", originalFacultyName: "Asha" }]])
      // fD / fE co-teach Asha's lab (slotAL, period 2): fD whole section in sec1, fE split batches in sec2.
      : subId === "fD" ? new Map([["slotAL", { originalFacultyId: "uA", originalFacultyName: "Asha" }]])
      : subId === "fE" ? new Map([["slotAL2", { originalFacultyId: "uA", originalFacultyName: "Asha" }]])
      // fG teaches theory in sec3 and covers Asha's three-period lab there.
      : subId === "fG" ? new Map(["slotH6", "slotH7", "slotH8"].map((id) => [id, { originalFacultyId: "uA", originalFacultyName: "Asha" }]))
      // fH covers a lab slot of Yamini's that Asha had taken over through Adjust a Class.
      : subId === "fH" ? new Map([["slotY", { originalFacultyId: "uA", originalFacultyName: "Asha" }]])
      // fL teaches only a lab in sec1 and covers Asha's theory period there.
      : subId === "fL" ? new Map([["slotA1", { originalFacultyId: "uA", originalFacultyName: "Asha" }]])
      // fV only handles CRT in sec1 and covers Asha's theory period there; fW teaches Physics and covers a CRT period.
      : subId === "fV" ? new Map([["slotA1", { originalFacultyId: "uA", originalFacultyName: "Asha" }]])
      : subId === "fW" ? new Map([["crt_sec1_i1", { originalFacultyId: "uA", originalFacultyName: "Asha" }]])
      // fK co-teaches the sec4 lab whose period was pinned to another batch.
      : subId === "fK" ? new Map([["slotP", { originalFacultyId: "uA", originalFacultyName: "Asha" }]])
      // CRT on top of Rani's Wednesday Maths in sec5: the trainer fT covers Rani; Rani's colleague fR2 ... (see seed).
      : subId === "fT" ? new Map([["slotR", { originalFacultyId: "uR", originalFacultyName: "Rani" }]])
      // Rani covers the trainer's CRT period (the trainer on leave).
      : subId === "fR" ? new Map([["crt_sec5_i1", { originalFacultyId: "uT", originalFacultyName: "Trainer" }]]) : new Map()),
}));

import { checkFacultyPeriodWindow, getFacultyPeriodsForDate } from "@/lib/timetable/currentPeriod";
import { invalidateClassAdjustmentCache } from "@/lib/classAdjustments/inForce";
import { pickOwnAssignment } from "./substituteTeaching";

const C = "colleges/c1";
const DATE = "2026-10-06"; // a Tuesday
const nowAtIST = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return new Date(Date.UTC(2026, 9, 6, h - 5, m - 30, 0)); };

function seed() {
  return new FakeFirestore({
    [`${C}/timetableSlots/slotA1`]: { facultyId: "fA", assignmentId: "aA", day: "TUE", periodNumber: 1, sectionId: "sec1", subjectId: "subA", subjectName: "Maths", courseId: "co1", year: 2, department: "CSE" },
    [`${C}/teachingAssignments/aA`]: { facultyId: "fA", sectionId: "sec1", subjectId: "subA", subjectName: "Maths", sectionName: "A" },
    [`${C}/teachingAssignments/aB`]: { facultyId: "fB", facultyName: "Bala", sectionId: "sec1", subjectId: "subB", subjectName: "Physics", sectionName: "A", subjectType: "THEORY" },
    [`${C}/teachingAssignments/aBlab`]: { facultyId: "fB", facultyName: "Bala", sectionId: "sec1", subjectId: "subL", subjectName: "Physics Lab", sectionName: "A", subjectType: "PRACTICAL" },
    [`${C}/teachingAssignments/aC`]: { facultyId: "fC", facultyName: "Chitra", sectionId: "sec9", subjectId: "subC", subjectName: "English", sectionName: "Z" },
    [`${C}/courseYearTimings/co1_year2`]: { courseId: "co1", year: 2, collegeEndTime: "16:00", periods: [{ period: 1, startTime: "09:00", endTime: "10:00" }, { period: 2, startTime: "10:00", endTime: "11:00" }, { period: 3, startTime: "11:00", endTime: "12:00" }, { period: 6, startTime: "13:00", endTime: "14:00" }, { period: 7, startTime: "14:00", endTime: "15:00" }, { period: 8, startTime: "15:00", endTime: "16:00" }] },
    // A lab Asha and Dev teach together for the whole of sec1 (period 2) ...
    [`${C}/timetableSlots/slotAL`]: { facultyId: "fA", assignmentId: "aAL", day: "TUE", periodNumber: 2, sectionId: "sec1", subjectId: "subE", subjectName: "English Lab", courseId: "co1", year: 2, department: "CSE" },
    [`${C}/timetableSlots/slotDL`]: { facultyId: "fD", assignmentId: "aDL", day: "TUE", periodNumber: 2, sectionId: "sec1", subjectId: "subE", subjectName: "English Lab", courseId: "co1", year: 2, department: "CSE" },
    [`${C}/teachingAssignments/aAL`]: { facultyId: "fA", sectionId: "sec1", subjectId: "subE", subjectName: "English Lab", sectionName: "A", subjectType: "PRACTICAL" },
    [`${C}/teachingAssignments/aDL`]: { facultyId: "fD", facultyName: "Dev", sectionId: "sec1", subjectId: "subE", subjectName: "English Lab", sectionName: "A", subjectType: "PRACTICAL" },
    // ... and one Asha and Esha split into batches in sec2 (Asha Batch 2, Esha Batch 1).
    [`${C}/timetableSlots/slotAL2`]: { facultyId: "fA", assignmentId: "aAL2", day: "TUE", periodNumber: 2, sectionId: "sec2", subjectId: "subE", subjectName: "English Lab", courseId: "co1", year: 2, department: "CSE" },
    [`${C}/timetableSlots/slotEL2`]: { facultyId: "fE", assignmentId: "aEL2", day: "TUE", periodNumber: 2, sectionId: "sec2", subjectId: "subE", subjectName: "English Lab", courseId: "co1", year: 2, department: "CSE" },
    [`${C}/teachingAssignments/aAL2`]: { facultyId: "fA", sectionId: "sec2", subjectId: "subE", subjectName: "English Lab", sectionName: "B", subjectType: "PRACTICAL" },
    [`${C}/teachingAssignments/aEL2`]: { facultyId: "fE", facultyName: "Esha", sectionId: "sec2", subjectId: "subE", subjectName: "English Lab", sectionName: "B", subjectType: "PRACTICAL" },
    [`${C}/sectionLabBatchSettings/sec2_subE`]: { batchWise: true, batchByFaculty: { fA: "Batch 2", fE: "Batch 1" } },
    [`${C}/teachingAssignments/crt_sec1_i9`]: { facultyId: "fV", facultyName: "Vinay", sectionId: "sec1", subjectId: "crt-overlay", subjectName: "CRT", subjectType: "NON_TEACHING", sectionName: "A", crt: true },
    [`${C}/teachingAssignments/crt_sec1_i1`]: { facultyId: "fA", sectionId: "sec1", subjectId: "crt-overlay", subjectName: "CRT", subjectType: "NON_TEACHING", sectionName: "A", crt: true },
    [`${C}/timetableSlots/crt_sec1_i1`]: { facultyId: "fA", assignmentId: "crt_sec1_i1", day: "TUE", periodNumber: 6, sectionId: "sec1", subjectId: "crt-overlay", subjectName: "CRT", kind: "CRT", courseId: "co1", year: 2, department: "CSE" },
    [`${C}/teachingAssignments/aW`]: { facultyId: "fW", facultyName: "Wasim", sectionId: "sec1", subjectId: "subB", subjectName: "Physics", sectionName: "A", subjectType: "THEORY" },
    [`${C}/subjects/subA`]: { type: "THEORY" },
    [`${C}/subjects/subP`]: { type: "PRACTICAL" },
    // No subjectType on the assignment, as the stored docs have none.
    [`${C}/teachingAssignments/aLlab`]: { facultyId: "fL", facultyName: "Lata", sectionId: "sec1", subjectId: "subP", subjectName: "PPS Lab", sectionName: "A" },
    [`${C}/subjects/subE`]: { type: "PRACTICAL" },
    [`${C}/subjects/subH`]: { type: "PRACTICAL" },
    // Asha's three-period lab in sec3 (periods 6-8), and theory teachers of that section.
    ...Object.fromEntries([6, 7, 8].map((n) => [`${C}/timetableSlots/slotH${n}`, { facultyId: "fA", assignmentId: "aH", day: "TUE", periodNumber: n, sectionId: "sec3", subjectId: "subH", subjectName: "Heat Transfer Lab", courseId: "co1", year: 2, department: "CSE" }])),
    [`${C}/teachingAssignments/aH`]: { facultyId: "fA", sectionId: "sec3", subjectId: "subH", subjectName: "Heat Transfer Lab", sectionName: "C", subjectType: "PRACTICAL" },
    [`${C}/teachingAssignments/aG`]: { facultyId: "fG", facultyName: "Gopal", sectionId: "sec3", subjectId: "subM", subjectName: "AI and ML", sectionName: "C", subjectType: "THEORY" },
    [`${C}/teachingAssignments/aHm`]: { facultyId: "fH", facultyName: "Hari", sectionId: "sec3", subjectId: "subM", subjectName: "AI and ML", sectionName: "C", subjectType: "THEORY" },
    [`${C}/timetableSlots/slotY`]: { facultyId: "fY", assignmentId: "aY", day: "TUE", periodNumber: 3, sectionId: "sec3", subjectId: "subH", subjectName: "Heat Transfer Lab", courseId: "co1", year: 2, department: "CSE" },
    [`${C}/classAdjustments/adj1`]: { date: DATE, status: "ACCEPTED", legs: [{ slotId: "slotY", sectionId: "sec3", day: "TUE", periodNumber: 3, fromFacultyId: "fY", fromSubjectId: "subH", toFacultyId: "fA", toAssignmentId: "aAm", toSubjectId: "subA", toSubjectName: "Maths", courseId: "co1", year: 2, department: "CSE" }] },
    // A lab two faculty co-teach in sec4, both normally on Batch 1; this period of Asha's is pinned to Batch 2.
    [`${C}/timetableSlots/slotP`]: { facultyId: "fA", assignmentId: "aP", day: "TUE", periodNumber: 3, sectionId: "sec4", subjectId: "subE", subjectName: "English Lab", labBatch: "Batch 2", batchPinned: true, courseId: "co1", year: 2, department: "CSE" },
    [`${C}/timetableSlots/slotPK`]: { facultyId: "fK", assignmentId: "aPK", day: "TUE", periodNumber: 3, sectionId: "sec4", subjectId: "subE", subjectName: "English Lab", courseId: "co1", year: 2, department: "CSE" },
    [`${C}/teachingAssignments/aP`]: { facultyId: "fA", sectionId: "sec4", subjectId: "subE", subjectName: "English Lab", sectionName: "D", subjectType: "PRACTICAL" },
    [`${C}/teachingAssignments/aPK`]: { facultyId: "fK", facultyName: "Kiran", sectionId: "sec4", subjectId: "subE", subjectName: "English Lab", sectionName: "D", subjectType: "PRACTICAL" },
    [`${C}/sectionLabBatchSettings/sec4_subE`]: { batchWise: true, batchByFaculty: { fA: "Batch 1", fK: "Batch 1" } },
    // Rani's Maths in sec5 (Tuesday period 1) with CRT by the trainer fT on top of it.
    [`${C}/timetableSlots/slotR`]: { facultyId: "fR", assignmentId: "aR", day: "TUE", periodNumber: 1, sectionId: "sec5", subjectId: "subA", subjectName: "Maths", courseId: "co1", year: 2, department: "CSE" },
    [`${C}/teachingAssignments/aR`]: { facultyId: "fR", facultyName: "Rani", sectionId: "sec5", subjectId: "subA", subjectName: "Maths", sectionName: "E", subjectType: "THEORY" },
    [`${C}/timetableSlots/crt_sec5_i1`]: { facultyId: "fT", assignmentId: "crt_sec5_i1", kind: "CRT", day: "TUE", periodNumber: 1, sectionId: "sec5", subjectId: "crt-overlay", subjectName: "CRT", courseId: "co1", year: 2, department: "CSE" },
    [`${C}/teachingAssignments/crt_sec5_i1`]: { facultyId: "fT", facultyName: "Trainer", sectionId: "sec5", subjectId: "crt-overlay", subjectName: "CRT", sectionName: "E", crt: true },
  }) as unknown as FirebaseFirestore.Firestore;
}

describe("leave substitute: own subject or attendance only", () => {
  beforeEach(() => invalidateClassAdjustmentCache());

  it("theory before lab when the substitute teaches two subjects there", () => {
    expect(pickOwnAssignment([{ subjectName: "Physics Lab", subjectType: "PRACTICAL" }, { subjectName: "Physics", subjectType: "THEORY" }])?.subjectName).toBe("Physics");
    expect(pickOwnAssignment([])).toBeNull();
  });

  it("teaches the section -> the period is theirs under their own subject; the absent faculty's subject can't be posted", async () => {
    const db = seed();
    const periods = await getFacultyPeriodsForDate(db, "c1", "fB", DATE);
    expect(periods.map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.slot.subjectName, p.attendanceOnly ?? false])).toEqual([[1, "aB", "Physics", false]]);
    expect(periods[0].adjustedFrom).toMatchObject({ adjustmentId: "LEAVE", fromFacultyName: "Asha", fromSubjectName: "Maths" });
    const ok = await checkFacultyPeriodWindow(db, "c1", "fB", "aB", DATE, nowAtIST("09:15"));
    expect(ok.ok).toBe(true);
    expect(await checkFacultyPeriodWindow(db, "c1", "fB", "aA", DATE, nowAtIST("09:15"))).toEqual({ ok: false, reason: "NOT_SCHEDULED" });
  });

  it("teaches only a lab there -> a theory period stays the absent faculty's theory class, attendance only", async () => {
    const db = seed();
    const periods = await getFacultyPeriodsForDate(db, "c1", "fL", DATE);
    expect(periods.map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.slot.subjectName, p.attendanceOnly])).toEqual([[1, "aA", "Maths", true]]);
    expect((await checkFacultyPeriodWindow(db, "c1", "fL", "aA", DATE, nowAtIST("09:15"))).ok).toBe(true);
    expect(await checkFacultyPeriodWindow(db, "c1", "fL", "aLlab", DATE, nowAtIST("09:15"))).toEqual({ ok: false, reason: "NOT_SCHEDULED" });
  });

  it("only handles CRT there -> a covered theory class stays that class, never CRT", async () => {
    const db = seed();
    const periods = await getFacultyPeriodsForDate(db, "c1", "fV", DATE);
    expect(periods.map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.slot.subjectName, p.attendanceOnly])).toEqual([[1, "aA", "Maths", true]]);
    expect(await checkFacultyPeriodWindow(db, "c1", "fV", "crt_sec1_i9", DATE, nowAtIST("09:15"))).toEqual({ ok: false, reason: "NOT_SCHEDULED" });
  });

  it("a covered CRT period stays CRT, though the substitute teaches the section", async () => {
    const db = seed();
    const periods = await getFacultyPeriodsForDate(db, "c1", "fW", DATE, new Map(), { includeOverlays: true });
    expect(periods.map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.slot.subjectName, p.attendanceOnly])).toEqual([[6, "crt_sec1_i1", "CRT", true]]);
    expect((await checkFacultyPeriodWindow(db, "c1", "fW", "crt_sec1_i1", DATE, nowAtIST("13:15"))).ok).toBe(true);
    expect(await checkFacultyPeriodWindow(db, "c1", "fW", "aW", DATE, nowAtIST("13:15"))).toEqual({ ok: false, reason: "NOT_SCHEDULED" });
  });

  it("doesn't teach the section -> the absent faculty's period, attendance only", async () => {
    const db = seed();
    const periods = await getFacultyPeriodsForDate(db, "c1", "fC", DATE);
    expect(periods.map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.slot.subjectName, p.attendanceOnly])).toEqual([[1, "aA", "Maths", true]]);
    const ok = await checkFacultyPeriodWindow(db, "c1", "fC", "aA", DATE, nowAtIST("09:15"));
    expect(ok.ok).toBe(true);
  });

  it("co-teacher of a lab run together: already has the class - nothing is added", async () => {
    const db = seed();
    const periods = await getFacultyPeriodsForDate(db, "c1", "fD", DATE);
    expect(periods.map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.attendanceOnly ?? false])).toEqual([[2, "aDL", false]]);
  });

  it("co-teacher of a split lab: also marks the absent faculty's batch", async () => {
    const db = seed();
    const periods = await getFacultyPeriodsForDate(db, "c1", "fE", DATE);
    expect(periods.map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.attendanceOnly ?? false]).sort()).toEqual([[2, "aAL2", true], [2, "aEL2", false]]);
  });

  it("a lab period stays the absent faculty's lab (attendance only), though the substitute teaches the section", async () => {
    const db = seed();
    const periods = await getFacultyPeriodsForDate(db, "c1", "fG", DATE);
    expect(periods.map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.slot.facultyId, p.slot.subjectName, p.attendanceOnly])).toEqual(
      [6, 7, 8].map((n) => [n, "aH", "fA", "Heat Transfer Lab", true]));
    expect(periods.every((p) => !p.adjustedFrom)).toBe(true);
    expect((await checkFacultyPeriodWindow(db, "c1", "fG", "aH", DATE, nowAtIST("13:15"))).ok).toBe(true);
    expect(await checkFacultyPeriodWindow(db, "c1", "fG", "aG", DATE, nowAtIST("13:15"))).toEqual({ ok: false, reason: "NOT_SCHEDULED" });
  });

  it("a lab slot the absent faculty had taken over (Adjust a Class) is their own subject, so it works as before", async () => {
    const db = seed();
    const periods = await getFacultyPeriodsForDate(db, "c1", "fH", DATE);
    expect(periods.map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.slot.subjectName])).toEqual([[3, "aHm", "AI and ML"]]);
  });

  it("co-teacher of a lab: a period pinned to another batch adds the absent faculty's batch", async () => {
    const db = seed();
    const periods = await getFacultyPeriodsForDate(db, "c1", "fK", DATE);
    expect(periods.map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.attendanceOnly ?? false]).sort()).toEqual([[3, "aP", true], [3, "aPK", false]]);
  });

  it("CRT in the class: the trainer covering the subject faculty, or the subject faculty covering the trainer, gets nothing extra", async () => {
    const db = seed();
    const slotIds = async (fid: string) => (await getFacultyPeriodsForDate(db, "c1", fid, DATE, new Map(), { includeOverlays: true })).map((p) => [p.slot.periodNumber, p.slot.assignmentId, p.attendanceOnly ?? false]);
    // Neither has a second class in period 1: no Maths for the trainer, no second CRT / Maths for Rani.
    expect((await slotIds("fT")).filter(([n]) => n === 1).every(([, a]) => a === "crt_sec5_i1")).toBe(true);
    expect((await slotIds("fR")).filter(([n]) => n === 1)).toEqual([[1, "aR", false]]);
  });
});
