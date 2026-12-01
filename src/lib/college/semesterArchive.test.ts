import { describe, expect, it } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { archiveEndedSemesters, archiveId, buildFacultyCopies, buildSectionCopy, facultyLoadOf, plain, timingCopy } from "./semesterArchive";

const C = "colleges/c1";
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("section copy", () => {
  it("keeps only that semester's assignments and slots (and its academic year)", () => {
    const copy = buildSectionCopy(
      [
        { id: "a1", data: { timetableSemester: 3, facultyId: "f1", facultyName: "Ravi", subjectName: "Maths", hoursPerWeek: 4 } },
        { id: "a2", data: { timetableSemester: 4, facultyId: "f2", facultyName: "Sita", subjectName: "Physics", hoursPerWeek: 3 } },
        { id: "a3", data: { timetableSemester: 3, isPast: true, facultyId: "f3", subjectName: "Old" } },
      ],
      [
        { semester: 3, day: "TUE", periodNumber: 2, subjectName: "Maths", facultyId: "f1", facultyName: "Ravi", academicYear: "2026-27" },
        { semester: 3, day: "MON", periodNumber: 1, subjectName: "Maths", facultyId: "f1", facultyName: "Ravi" },
        { semester: 3, day: "MON", periodNumber: 3, subjectName: "Maths", academicYear: "2025-26" },
        { semester: 4, day: "MON", periodNumber: 1, subjectName: "Physics" },
      ],
      { semester: 3, academicYear: "2026-27" },
    );
    expect(copy.assignments.map((a) => a.id)).toEqual(["a1"]);
    expect(copy.slots.map((s) => `${s.day}${s.periodNumber}`)).toEqual(["MON1", "TUE2"]);
  });

  it("adds up each faculty member's teaching load, leaving non-teaching subjects out", () => {
    expect(facultyLoadOf([
      { assignments: [{ id: "a", facultyId: "f1", facultyName: "Ravi", subjectId: "", subjectName: "", subjectCode: "", hoursPerWeek: 4 }] },
      { assignments: [
        { id: "b", facultyId: "f1", facultyName: "Ravi", subjectId: "", subjectName: "", subjectCode: "", hoursPerWeek: 3 },
        { id: "c", facultyId: "f1", facultyName: "Ravi", subjectId: "", subjectName: "", subjectCode: "", hoursPerWeek: 2, nonTeaching: true },
      ] },
    ])).toEqual([{ facultyId: "f1", facultyName: "Ravi", subjects: 2, hours: 7 }]);
  });
});

describe("archiving a finished semester", () => {
  const seed = () => new FakeFirestore({
    [`${C}/sections/sec1`]: { courseId: "co1", year: 2, name: "A", department: "CSE", courseName: "B.Tech" },
    [`${C}/courseYearTimings/co1_year2`]: {
      courseId: "co1", year: 2,
      semesters: [
        { semester: 3, startDate: d("2026-07-01"), classWorkStart: d("2026-07-01"), classWorkEnd: d("2026-10-31"), endDate: d("2026-11-30"), academicYear: "2026-27" },
        { semester: 4, startDate: d("2026-12-07"), classWorkStart: d("2026-12-07"), classWorkEnd: d("2027-04-10"), endDate: d("2027-04-30"), academicYear: "2026-27" },
      ],
    },
    [`${C}/teachingAssignments/a1`]: { sectionId: "sec1", timetableSemester: 3, facultyId: "f1", facultyName: "Ravi", subjectName: "Maths", hoursPerWeek: 4 },
    [`${C}/timetableSlots/s1`]: { sectionId: "sec1", semester: 3, day: "MON", periodNumber: 1, subjectName: "Maths", facultyId: "f1", facultyName: "Ravi" },
  });

  it("copies it once after its Class-Work End, leaves the live records alone, and skips it next time", async () => {
    const fake = seed();
    const db = fake as unknown as FirebaseFirestore.Firestore;
    expect(await archiveEndedSemesters(db, "c1", new Date("2026-10-31T06:00:00Z"))).toBe(0); // last class-work day
    expect(await archiveEndedSemesters(db, "c1", new Date("2026-11-02T06:00:00Z"))).toBe(1); // posting only: load is history
    const id = archiveId("co1", 2, { semester: 3, start: "2026-07-01" });
    const archive = (await db.collection("colleges").doc("c1").collection("semesterArchives").doc(id).get()).data();
    expect(archive).toMatchObject({ semester: 3, academicYear: "2026-27", end: "2026-11-30", facultyLoad: [{ facultyId: "f1", subjects: 1, hours: 4 }] });
    const sec = (await db.collection("colleges").doc("c1").collection("semesterArchives").doc(id).collection("sections").doc("sec1").get()).data();
    expect(sec?.slots).toHaveLength(1);
    expect(archive?.facultyIds).toEqual(["f1"]);
    const fac = (await db.collection("colleges").doc("c1").collection("semesterArchives").doc(id).collection("faculty").doc("f1").get()).data();
    expect(fac?.assignments).toMatchObject([{ id: "a1", subjectName: "Maths", sectionName: "A" }]);
    expect(fac?.slots).toMatchObject([{ id: "s1", day: "MON", periodNumber: 1, sectionName: "A" }]);
    // Nothing live was changed or deleted.
    expect((await db.collection("colleges").doc("c1").collection("teachingAssignments").doc("a1").get()).exists).toBe(true);
    expect((await db.collection("colleges").doc("c1").collection("timetableSlots").doc("s1").get()).exists).toBe(true);
    expect(await archiveEndedSemesters(db, "c1", new Date("2026-12-03T06:00:00Z"))).toBe(0); // already archived
  });
});

describe("faculty copies", () => {
  it("groups each faculty member's own assignments and periods of the semester, with the section name", () => {
    const out = buildFacultyCopies([{
      id: "sec1", name: "IT-A", department: "IT",
      assignments: [
        { id: "a1", data: { timetableSemester: 3, facultyId: "f1", facultyName: "Ravi", subjectName: "Java" } },
        { id: "a2", data: { timetableSemester: 4, facultyId: "f1", facultyName: "Ravi", subjectName: "Next" } },
      ],
      slots: [
        { id: "s1", data: { semester: 3, facultyId: "f1", day: "MON", periodNumber: 1 } },
        { id: "s2", data: { semester: 3, facultyId: "f2", facultyName: "Sita", day: "TUE", periodNumber: 2 } },
      ],
    }], { semester: 3, academicYear: "2026-27" });
    expect(out.map((f) => [f.facultyId, f.assignments.length, f.slots.length])).toEqual([["f1", 1, 1], ["f2", 0, 1]]);
    expect(out[0].slots[0]).toMatchObject({ id: "s1", sectionName: "IT-A" });
  });

  it("stores dates as ISO text and the period times as they stood", () => {
    expect(plain({ at: new Date("2026-11-21T00:00:00Z"), skip: undefined, n: [1, { t: { toDate: () => new Date("2026-01-01T00:00:00Z") } }] }))
      .toEqual({ at: "2026-11-21T00:00:00.000Z", n: [1, { t: "2026-01-01T00:00:00.000Z" }] });
    const t = timingCopy({ collegeStartTime: "08:00", numberOfPeriods: 3, periodDurationMinutes: 50, lunchBreak: { afterPeriod: 2, durationMinutes: 60 }, shortBreaks: [{ afterPeriod: 1, durationMinutes: 10 }] } as never);
    expect(t.periods.map((p) => `${p.startTime}-${p.endTime}`)).toEqual(["08:00-08:50", "09:00-09:50", "10:50-11:40"]);
    expect(t.breaksAfter.sort()).toEqual([1, 2]);
  });
});
