import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { loadClassWatch } from "./classWatch";

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `classwatch-${Date.now().toString(36)}`;
const today = istDateKey();
const daysFrom = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);

describe.skipIf(!RUN)("subject faculty class watch (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "classwatch-int") ?? initializeApp({ projectId: "demo-fms" }, "classwatch-int");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).set({ name: "Test College" });
    await col("users").doc("u1").set({ role: "PANEL_MEMBER", name: "F" });
    await col("facultyMembers").doc("f1").set({ uid: "u1", userUid: "u1", name: "F", status: "ACTIVE" });
    await col("courses").doc("bt").set({ name: "B.Tech" });
    await col("departments").doc("d").set({ name: "CSE", code: "CSE" });
    await col("sections").doc("a").set({ department: "CSE", name: "A", year: 2, courseId: "bt" });
    await col("courseYearTimings").doc("bt_year2").set({ semesters: [{ semester: 1, startDate: Timestamp.fromDate(new Date(daysFrom(-30))), endDate: Timestamp.fromDate(new Date(daysFrom(30))) }] });
    for (const id of ["s1", "s2"]) {
      await col("students").doc(id).set({ department: "CSE", section: "A", year: 2, courseId: "bt", rollNumber: id, name: id, status: "REGULAR" });
    }
    await col("teachingAssignments").doc("t1").set({ facultyId: "f1", subjectId: "m", subjectName: "Maths", subjectCode: "MA101", shortCode: "M", sectionId: "a", courseId: "bt", year: 2 });
    await col("timetableSlots").doc("slot").set({ facultyId: "f1", assignmentId: "t1", subjectId: "m", subjectName: "Maths", sectionId: "a", courseId: "bt", year: 2, department: "CSE", day: "MON", periodNumber: 1 });
    const session = (id: string, date: string, subjectId: string, s1: string, s2: string) => col("studentAttendance").doc(id).set({
      department: "CSE", sectionId: "a", date, periodNumber: 1, subjectId, status: "SUBMITTED",
      entries: [{ studentId: "s1", status: s1 }, { studentId: "s2", status: s2 }],
    });
    await session("x1", daysFrom(-2), "m", "ABSENT", "PRESENT");
    await session("x2", daysFrom(-1), "m", "PRESENT", "ON_DUTY");
    // Another subject, and a class before the semester: neither counts.
    await session("x3", daysFrom(-1), "p", "PRESENT", "ABSENT");
    await session("x4", daysFrom(-60), "m", "PRESENT", "ABSENT");
  }, 30000);

  it("lists the students below 75% in the subject taught, this semester", async () => {
    const w = await loadClassWatch(db, C, "u1");
    expect(w.classes).toMatchObject([{
      subjectShort: "M", classLabel: "II B.Tech. CSE - A", students: 2, hasSemester: true,
      low: [{ id: "s1", percent: 50, held: 2, attended: 1 }],
    }]);
    expect(w.classes[0].low).toHaveLength(1);
  });

  it("gives someone with no timetable nothing", async () => {
    expect((await loadClassWatch(db, C, "nobody")).classes).toEqual([]);
  });
});
