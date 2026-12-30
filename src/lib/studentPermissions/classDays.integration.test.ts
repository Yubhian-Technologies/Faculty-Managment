import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { requestClassDays } from "./classDays";

// Scoped holidays and a request's covered days, on the Firestore EMULATOR (skipped without it).

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `days-${Date.now().toString(36)}`;
let db: Firestore;
const third = { year: 3, department: "CSE", courseId: "btech" };
const second = { year: 2, department: "CSE", courseId: "btech" };
// Monday to Wednesday, 14 to 16 September 2026.
const days = (students: Parameters<typeof requestClassDays>[4]) => requestClassDays(db, C, "2026-09-14", "2026-09-16", students, "CSE");

describe.skipIf(!RUN)("student permissions: covered class days (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "days-int") ?? initializeApp({ projectId: "demo-fms" }, "days-int");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).collection("holidays").doc("y3").set({
      date: Timestamp.fromDate(new Date("2026-09-15T00:00:00+05:30")), name: "Third year visit", years: [3],
    });
  }, 30000);

  it("leaves out a holiday meant for the students' year", async () => {
    expect(await days([third])).toEqual(["2026-09-14", "2026-09-16"]);
    expect(await days([second])).toEqual(["2026-09-14", "2026-09-15", "2026-09-16"]);
  });

  it("keeps a day on which any of the students has class", async () => {
    expect(await days([third, second])).toEqual(["2026-09-14", "2026-09-15", "2026-09-16"]);
  });
});
