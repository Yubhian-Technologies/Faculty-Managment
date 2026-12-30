import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";
import type { Auth } from "firebase-admin/auth";
import { FakeAuth, FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { moveToBackup, restoreFromBackup } from "./core";
import { purgeDue, type PurgeBucket } from "./purge";

const C = "colleges/c1";
const URL = "https://firebasestorage.googleapis.com/v0/b/b/o/";
let db: FakeFirestore;
let auth: FakeAuth;
let removed: string[];
const fs = () => db as unknown as Firestore;
const bucket: PurgeBucket = {
  name: "b",
  deleteFiles: async ({ prefix }) => { removed.push(prefix); },
  file: (path) => ({ delete: async () => { removed.push(path); } }),
};
const run = (days: number) => purgeDue(fs(), auth as unknown as Auth, bucket, { now: new Date(Date.now() + days * 86_400_000) });
const backUp = () => moveToBackup(fs(), auth as unknown as Auth, { collegeId: "c1", kind: "student", id: "st1", reason: "r", actor: { uid: "p", name: "P" } });
const receipt = { studentId: "st1", amount: 500 };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  removed = [];
  auth = new FakeAuth();
  auth.users.set("u1", { uid: "u1", email: "a@x.in", password: "p", disabled: false, customClaims: {} });
  db = new FakeFirestore({
    [C]: { name: "College", locationId: "l1" },
    [`${C}/students/st1`]: { name: "Zed Person", uid: "u1", rollNumber: "R1", mobileNo: "9000000001", profilePhotoUrl: `${URL}profile-photos%2Fz.jpg?t=1` },
    [`${C}/students/st1/departmentHistory/h`]: { year: 1 },
    [`${C}/users/u1`]: { uid: "u1", role: "STUDENT" },
    "systemUsers/u1": { uid: "u1" },
    [`${C}/studentAttendance/a1`]: { date: "2026-08-01", entries: [{ studentId: "st1", name: "Zed Person", status: "PRESENT" }, { studentId: "st2", status: "ABSENT" }], totalStudents: 2, presentCount: 1 },
    [`${C}/onDutyDays/2026-08-01`]: { byStudent: { st1: { x: "ALL" }, st2: { y: "ALL" } } },
    [`${C}/internalExamMarks/m1`]: { entries: [{ studentId: "st1" }, { studentId: "st2" }] },
    [`${C}/approvalRequests/p1`]: { payload: { studentIds: ["st1", "st2"], students: [{ id: "st1", uid: "u1" }, { id: "st2" }], studentUids: ["u1"] } },
    [`${C}/studentDocuments/d1`]: { studentId: "st1", fileUrl: `${URL}student-documents%2Fst1%2Fa.pdf?t=1` },
    [`${C}/feeReceipts/f1`]: receipt,
  });
});

describe("purge", () => {
  it("keeps everything until the 30 days end", async () => {
    await backUp();
    expect(await run(29)).toMatchObject({ purged: 0 });
    expect(db.get(`${C}/deletedRecords/student_st1`)).toMatchObject({ status: "PENDING" });
  });

  it("erases the personal data, keeps the books, and a second run changes nothing", async () => {
    await backUp();
    expect(await run(31)).toEqual({ purged: 1, failed: 0, remaining: 0 });
    expect(JSON.stringify([...db.docs.entries()])).not.toContain("Zed Person");
    expect(db.get(`${C}/studentAttendance/a1`)).toMatchObject({ entries: [{ studentId: "st2", status: "ABSENT" }], totalStudents: 1, presentCount: 0 });
    expect(db.get(`${C}/onDutyDays/2026-08-01`)).toEqual({ byStudent: { st2: { y: "ALL" } } });
    expect(db.get(`${C}/internalExamMarks/m1`)).toEqual({ entries: [{ studentId: "st2" }] });
    expect(db.get(`${C}/approvalRequests/p1`)).toEqual({ payload: { studentIds: ["st2"], students: [{ id: "st2" }], studentUids: [] } });
    for (const path of [`${C}/students/st1/departmentHistory/h`, `${C}/studentDocuments/d1`, `${C}/users/u1`, "systemUsers/u1", "studentUsernames/R1", "studentMobileKeys/9000000001"]) {
      expect(db.get(path), path).toBeUndefined();
    }
    expect(db.get(`${C}/feeReceipts/f1`)).toEqual(receipt);
    expect(auth.users.has("u1")).toBe(false);
    expect(removed).toEqual(expect.arrayContaining(["profile-photos/z.jpg", "student-documents/st1/a.pdf", "student-documents/st1/"]));
    const writes = db.writeLog.length;
    expect(await run(32)).toEqual({ purged: 0, failed: 0, remaining: 0 });
    expect(db.writeLog.length).toBe(writes);
    await expect(restoreFromBackup(fs(), auth as unknown as Auth, { collegeId: "c1", kind: "student", id: "st1" })).rejects.toThrow();
  });

  it("a failure leaves it PURGING (no restore) and the next run finishes it", async () => {
    await backUp();
    auth.failNext.deleteUser = new Error("hiccup");
    expect(await run(31)).toMatchObject({ purged: 0, failed: 1 });
    await expect(restoreFromBackup(fs(), auth as unknown as Auth, { collegeId: "c1", kind: "student", id: "st1" })).rejects.toThrow(/being erased/);
    expect(await run(31)).toMatchObject({ purged: 1, failed: 0 });
  });
});
