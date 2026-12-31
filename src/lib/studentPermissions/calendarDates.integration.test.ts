import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import { istDateKey } from "@/lib/attendance/istTime";
import { loadOnDutyDay } from "@/lib/studentAttendance/onDuty";
import { svcWithUploader as svc } from "./proofUploader.testutil";
import { academicDateWindow } from "./calendarWindow";
import { shiftDate, spanDays } from "./rules";
import type { ActingUser } from "./service";

// The dates a request may use come from the students' academic calendar, on the Firestore EMULATOR: no 15-day limit,
// calendar ends enforced on create and on edit, a long request approved and revoked end to end.

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `cal-${Date.now().toString(36)}`;
const today = istDateKey();
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const nextTuesday = (from: string) => { let d = shiftDate(from, 1); while (weekday(d) !== 2) d = shiftDate(d, 1); return d; };
const D1 = nextTuesday(today);
// Third year: semesters end 200 days from today; its calendar has a summer internship row 40 days past that.
const TERM_END = shiftDate(today, 200);
const SUMMER_END = shiftDate(today, 240);
// Fourth year: ends earlier. Second year has no semester dates at all.
const FINAL_END = shiftDate(today, 100);
const START = shiftDate(today, -100);

let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const stu = (uid: string) => user(uid, ["STUDENT"]);
const hod = user("hod1", ["HOD"]);
const faculty = user("fac1", ["PANEL_MEMBER"]);
const input = (extra: object = {}) => ({
  categoryId: "external-participation.hackathons", eventLocation: "INTERNAL", title: "Long event", description: "A long event",
  fromDate: D1, toDate: D1, periods: "ALL", proof: [], ...extra,
});
const at = (d: string) => Timestamp.fromDate(new Date(`${d}T00:00:00Z`));
const semester = (n: number, start: string, end: string) => ({ semester: n, startDate: at(start), endDate: at(end) });
const refused = async (p: Promise<unknown>, message: RegExp) => {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(ApprovalError); expect((e as Error).message).toMatch(message); return; }
  throw new Error(`expected a refusal matching ${message}`);
};

describe.skipIf(!RUN)("permission dates follow the academic calendar (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "perm-cal") ?? initializeApp({ projectId: "demo-fms" }, "perm-cal");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).set({ name: "Test College" });
    await col("departments").doc("cse").set({ name: "CSE", hodUid: "hod1" });
    await col("users").doc("hod1").set({ role: "HOD", department: "CSE", departments: ["CSE"], isActive: true, name: "hod1" });
    await col("courseYearTimings").doc("btech_year3").set({ courseId: "btech", year: 3, semesters: [semester(5, START, shiftDate(today, 10)), semester(6, shiftDate(today, 20), TERM_END)] });
    await col("courseYearTimings").doc("btech_year4").set({ courseId: "btech", year: 4, semesters: [semester(7, START, FINAL_END)] });
    await col("academicCalendars").doc("y3").set({
      year: 3, courseIds: ["btech"], academicYear: "x", semesters: [{ semester: 6, map: {}, rows: [
        { id: "a", kind: "INSTRUCTION", description: "Instruction", from: shiftDate(today, 20), to: TERM_END },
        { id: "b", kind: "PROJECT", description: "Summer internship", from: shiftDate(today, 201), to: SUMMER_END },
      ] }],
    });
    const s = (id: string, year: number, uid: string) =>
      col("students").doc(id).set({ department: "CSE", section: "A", year, courseId: "btech", rollNumber: id.toUpperCase(), name: `Student ${id}`, status: "REGULAR", uid });
    await s("third", 3, "u3"); await s("third2", 3, "u3b"); await s("final", 4, "u4"); await s("second", 2, "u2");
  }, 30000);

  it("takes a class's window from its semesters and calendar rows", async () => {
    expect(await academicDateWindow(db, C, [{ courseId: "btech", year: 3 }])).toEqual({ from: START, to: SUMMER_END });
    expect(await academicDateWindow(db, C, [{ courseId: "btech", year: 4 }])).toEqual({ from: START, to: FINAL_END });
  });

  it("narrows to the common dates for students of two years", async () => {
    expect(await academicDateWindow(db, C, [{ courseId: "btech", year: 3 }, { courseId: "btech", year: 4 }])).toEqual({ from: START, to: FINAL_END });
  });

  it("falls back to the current academic year when a class has no semester dates or calendar", async () => {
    const w = (await academicDateWindow(db, C, [{ courseId: "btech", year: 2 }]))!;
    expect(w.from <= today && today <= w.to).toBe(true);
    expect(spanDays(w.from, w.to)).toBeGreaterThanOrEqual(365);
  });

  it("accepts a request far longer than 15 days, up to the last calendar date", async () => {
    const r = await svc.createStudentRequest(db, stu("u3"), input({ toDate: SUMMER_END }));
    expect(r.status).toBe("PENDING");
    expect(spanDays(r.payload.fromDate, r.payload.toDate)).toBeGreaterThan(200);
    expect(r.payload.coverageDates.length).toBeGreaterThan(150);
    expect(r.payload.coverageDates.some((d) => weekday(d) === 0)).toBe(false);

    const approved = await svc.decide(db, hod, r.id, "APPROVE");
    expect(approved).toMatchObject({ status: "APPROVED", effectStatus: "APPLIED" });
    const last = r.payload.coverageDates.at(-1)!;
    expect((await loadOnDutyDay(db, C, last))?.byStudent.third).toBeDefined();

    await svc.revokeRequest(db, hod, r.id, "cancelled by the organiser", "KEEP");
    expect((await loadOnDutyDay(db, C, last))?.byStudent.third ?? {}).toEqual({});
  }, 120000);

  it("refuses a date past the calendar, naming the allowed dates", async () => {
    await refused(svc.createStudentRequest(db, stu("u3b"), input({ toDate: shiftDate(SUMMER_END, 1) })), /within the academic calendar/);
    await refused(svc.createStudentRequest(db, stu("u4"), input({ toDate: shiftDate(FINAL_END, 1) })), /within the academic calendar/);
  });

  it("refuses a faculty group when one student's calendar ends earlier", async () => {
    await refused(svc.createFacultyRequests(db, faculty, { ...input({ toDate: shiftDate(FINAL_END, 1) }), studentIds: ["third2", "final"] }), /within the academic calendar/);
    const [ok] = await svc.createFacultyRequests(db, faculty, { ...input({ toDate: shiftDate(D1, 40) }), studentIds: ["third2", "final"] });
    expect(ok.status).toBe("PENDING");
  });

  it("applies the same rule when the HOD changes the dates", async () => {
    const r = await svc.createStudentRequest(db, stu("u2"), input());
    const w = (await academicDateWindow(db, C, [{ courseId: "btech", year: 2 }]))!;
    await refused(svc.editRequest(db, hod, r.id, { toDate: shiftDate(w.to, 1) }), /within the academic calendar/);
    const longer = await svc.editRequest(db, hod, r.id, { toDate: shiftDate(D1, 30) });
    expect(longer.payload.toDate).toBe(shiftDate(D1, 30));
  });

  it("ignores an old 'longest request' setting left in the configuration", async () => {
    await col("settings").doc("studentPermissionConfig").set({ enabled: true, departments: {}, college: { limits: { maxDays: 2 } } });
    const r = await svc.createStudentRequest(db, stu("u4"), input({ fromDate: shiftDate(D1, 50), toDate: shiftDate(D1, 70) }));
    expect(r.status).toBe("PENDING");
  });
});
