import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { addOnDutyInTx, applyOnDutyToExistingSessions, releaseOnDutyFromSessions, removeOnDutyInTx } from "./onDuty";

// On Duty on Honors / Minor sessions that were submitted before the approval, on the Firestore EMULATOR (skipped without it).

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `prog-od-${Date.now().toString(36)}`;
const DATE = "2026-09-15";
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const session = () => col("programmeAttendance").doc("h1");
const marks = async () => (await session().get()).data()!.entries.map((e: { status: string }) => e.status);
// One class, students from two sections.
const students = [{ section: "A", year: 3, studentIds: ["s1"] }, { section: "B", year: 3, studentIds: ["s2"] }];
const cover = { sourceId: "permission:p1", dates: [DATE], studentIds: ["s1", "s2"] };

describe.skipIf(!RUN)("On Duty: Honors and Minor sessions (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "prog-od") ?? initializeApp({ projectId: "demo-fms" }, "prog-od");
    db = getFirestore(app);
    await session().set({
      date: DATE, periodNumber: 2, status: "SUBMITTED", presentCount: 1,
      entries: [{ studentId: "s1", status: "ABSENT" }, { studentId: "s2", status: "ABSENT" }, { studentId: "s3", status: "PRESENT" }],
    });
  }, 30000);

  it("marks the covered students of every section On Duty after submission", async () => {
    await db.runTransaction(async (tx) => { addOnDutyInTx(tx, db, C, { ...cover, periods: "ALL" }); });
    expect(await applyOnDutyToExistingSessions(db, C, { dates: [DATE], periods: "ALL", students })).toBe(2);
    expect(await marks()).toEqual(["ON_DUTY", "ON_DUTY", "PRESENT"]);
    expect((await col("studentAttendanceTally").get()).size).toBe(0);
  });

  it("gives the earlier marks back when the permission ends", async () => {
    await db.runTransaction(async (tx) => { removeOnDutyInTx(tx, db, C, cover); });
    expect(await releaseOnDutyFromSessions(db, C, { dates: [DATE], students })).toBe(2);
    expect(await marks()).toEqual(["ABSENT", "ABSENT", "PRESENT"]);
    expect((await session().get()).data()!.presentCount).toBe(1);
  });
});
