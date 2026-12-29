// Large groups and the Honors / Minor repair, on a real Firestore. Skipped without FIRESTORE_EMULATOR_HOST.
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { applyOnDutyToExistingSessions, releaseOnDutyFromSessions, addOnDutyInTx, removeOnDutyInTx } from "@/lib/studentAttendance/onDuty";
import { repairProgrammeSessions } from "./repairProgramme";

describe("onDutyDays index", () => {
  it("does not index the per-student map, which would cap how many students one day can hold", () => {
    const config = JSON.parse(readFileSync("firestore.indexes.json", "utf8")) as { fieldOverrides: { collectionGroup: string; fieldPath: string; indexes: unknown[] }[] };
    expect(config.fieldOverrides.find((f) => f.collectionGroup === "onDutyDays" && f.fieldPath === "byStudent")?.indexes).toEqual([]);
  });
});

const emulator = process.env.FIRESTORE_EMULATOR_HOST;

describe.skipIf(!emulator)("large groups and repair", () => {
  const C = "bulk-college";
  const date = "2026-12-14";
  const sections = Array.from({ length: 12 }, (_, i) => `S${i}`);
  const studentsOf = (section: string) => Array.from({ length: 40 }, (_, i) => `${section}-${i}`);
  const targets = sections.map((section) => ({ section, year: 3, studentIds: studentsOf(section) }));
  const all = targets.flatMap((t) => t.studentIds);
  let firestore: Firestore;
  const db = () => firestore;
  beforeAll(() => {
    if (getApps().length === 0) initializeApp({ projectId: "demo-ys" });
    firestore = getFirestore();
  });
  const college = () => db().collection("colleges").doc(C);
  const entriesOf = async (collection: string, id: string) =>
    (await college().collection(collection).doc(id).get()).data()!.entries as { studentId: string; status: string | null }[];
  const cover = (periods: "ALL", add: boolean) => db().runTransaction(async (tx) => {
    if (add) addOnDutyInTx(tx, db(), C, { sourceId: "permission:p1", dates: [date], studentIds: all, periods });
    else removeOnDutyInTx(tx, db(), C, { sourceId: "permission:p1", dates: [date], studentIds: all });
  });

  beforeEach(async () => {
    await fetch(`http://${emulator}/emulator/v1/projects/demo-ys/databases/(default)/documents`, { method: "DELETE" });
    for (const section of sections) {
      for (const period of [1, 2]) {
        await college().collection("studentAttendance").doc(`${section}-p${period}`).set({
          date, sectionName: section, year: 3, periodNumber: period, subjectId: "sub", status: "SUBMITTED",
          entries: studentsOf(section).map((studentId) => ({ studentId, status: "ABSENT" })),
        });
      }
    }
  });

  it("updates and releases every section of a 480 student group", async () => {
    await cover("ALL", true);
    expect(await applyOnDutyToExistingSessions(db(), C, { dates: [date], periods: "ALL", students: targets })).toBe(960);
    for (const section of sections) expect((await entriesOf("studentAttendance", `${section}-p2`)).every((e) => e.status === "ON_DUTY")).toBe(true);
    await cover("ALL", false);
    expect(await releaseOnDutyFromSessions(db(), C, { dates: [date], students: targets })).toBe(960);
    expect((await entriesOf("studentAttendance", "S11-p1")).every((e) => e.status === "ABSENT")).toBe(true);
  }, 120_000);

  it("repairs only Honors / Minor sessions, and a second run finds nothing", async () => {
    await college().collection("approvalRequests").doc("p1").set({
      kind: "STUDENT_PERMISSION", payload: { coverageDates: [date], students: [{ id: "S0-0" }, { id: "S0-1" }] },
    });
    await db().runTransaction(async (tx) => addOnDutyInTx(tx, db(), C, { sourceId: "permission:p1", dates: [date], studentIds: ["S0-0"], periods: "ALL" }));
    await college().collection("programmeAttendance").doc("h1").set({
      date, periodNumber: 1, status: "SUBMITTED",
      entries: [
        { studentId: "S0-0", status: "ABSENT" }, // approved, never shown
        { studentId: "S0-1", status: "ON_DUTY", previousStatus: "PRESENT" }, // withdrawn, stayed On Duty
        { studentId: "S0-2", status: "ON_DUTY" }, // on no permission request: not ours to change
      ],
    });
    const dry = await repairProgrammeSessions(db(), C, { apply: false });
    expect(dry[0].changes.map((c) => c.to)).toEqual(["ON_DUTY", "PRESENT"]);
    expect((await entriesOf("programmeAttendance", "h1"))[0].status).toBe("ABSENT");
    await repairProgrammeSessions(db(), C, { apply: true });
    expect((await entriesOf("programmeAttendance", "h1")).map((e) => e.status)).toEqual(["ON_DUTY", "PRESENT", "ON_DUTY"]);
    expect(await repairProgrammeSessions(db(), C, { apply: false })).toEqual([]);
    expect((await entriesOf("studentAttendance", "S0-p1"))[0].status).toBe("ABSENT");
  });
});
