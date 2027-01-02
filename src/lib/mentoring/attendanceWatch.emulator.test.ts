import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp, type Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { loadAttendanceWatch } from "./attendanceWatch";

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `watch-${Date.now().toString(36)}`;
const today = istDateKey();
const daysFrom = (n: number) => new Date(Date.parse(`${today}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);

describe.skipIf(!RUN)("counsellor attendance watch (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "watch-int") ?? initializeApp({ projectId: "demo-fms" }, "watch-int");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).set({ name: "Test College" });
    await col("sections").doc("a").set({ department: "CSE", name: "A", year: 1, courseId: "bt" });
    await col("courseYearTimings").doc("bt_year1").set({ semesters: [{ semester: 1, startDate: Timestamp.fromDate(new Date(daysFrom(-30))), endDate: Timestamp.fromDate(new Date(daysFrom(30))) }] });
    for (const [id, mentorUid] of [["s1", "m1"], ["s2", "m1"], ["s3", "other"]]) {
      await col("students").doc(id).set({ department: "CSE", section: "A", year: 1, courseId: "bt", rollNumber: id, name: id, status: "REGULAR", mentorUid });
    }
    const session = (date: string, p: number, s1: string, s2: string) => col("studentAttendance").doc(`x_${date}_${p}`).set({
      department: "CSE", sectionId: "a", sectionName: "A", year: 1, date, periodNumber: p, subjectId: "m", subjectName: "Maths", status: "SUBMITTED",
      entries: [{ studentId: "s1", status: s1 }, { studentId: "s2", status: s2 }, { studentId: "s3", status: "ABSENT" }],
    });
    await session(daysFrom(-1), 1, "ABSENT", "PRESENT");
    await session(today, 1, "ABSENT", "PRESENT");
    await session(today, 2, "PRESENT", "PRESENT");
  }, 30000);

  it("lists only the counsellor's own students: absent today and below 75% this semester", async () => {
    const w = await loadAttendanceWatch(db, C, "m1");
    expect(w).toMatchObject({ counselees: 2, markedToday: 2 });
    expect(w.absent).toMatchObject([{ id: "s1", classLabel: "I CSE - A", absentPeriods: [1], markedPeriods: 2 }]);
    expect(w.low).toMatchObject([{ id: "s1", percent: expect.closeTo(33.3, 0), held: 3, attended: 1 }]);
  });
});
