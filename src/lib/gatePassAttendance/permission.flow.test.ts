import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDirectory } from "@/lib/gatePasses/directory";
import { listForDepartment } from "@/lib/gatePasses/queries";
import { createPass, decide } from "@/lib/gatePasses/service";
import { runGatePassSweep } from "@/lib/gatePasses/sweep";
import { syncGatePasses, syncGatePassesOfStudents } from "@/lib/gatePasses/keepCurrent";
import type { ActingUser } from "@/lib/gatePasses/types";
import { depsOf } from "@/lib/gatePasses/wiring";
import { applyOnDutyToEntries, loadOnDutyDay } from "@/lib/studentAttendance/onDuty";
import { savePermissionConfig } from "@/lib/studentPermissions/configStore";
import * as permissions from "@/lib/studentPermissions/service";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import type { StudentAttendanceEntry } from "@/types";

// The REAL gate pass, Student Permission and attendance modules together on the in-memory Firestore: a student with an
// approved permission leaves on a gate pass, submits the proof afterwards, and ends up Present - never left Absent by the pass.

const C = "c1";
const DAY = "2026-12-07"; // a Monday
const at = (h: number, m: number) => vi.setSystemTime(new Date(Date.UTC(2026, 11, 7, h, m) - 330 * 60_000));
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const stu = user("stu1", ["STUDENT"]), hod = user("hod1", ["HOD"]);

let fake: FakeFirestore;
const db = () => asFirestore(fake);
const col = (name: string) => db().collection("colleges").doc(C).collection(name);

const entry = (): StudentAttendanceEntry => ({ studentId: "s1", rollNumber: "R1", name: "Ravi", status: null });
const sessionRef = (period: number) => col("studentAttendance").doc(`a_${DAY}_${period}`);
/** What Mark Attendance does when a faculty member opens and submits the period. */
async function submitPeriod(period: number) {
  const entries = applyOnDutyToEntries([entry()], await loadOnDutyDay(db(), C, DAY), period).map((e) => ({ ...e, status: e.status ?? ("PRESENT" as const) }));
  await sessionRef(period).set({ collegeId: C, department: "CSE", sectionName: "A", year: 3, date: DAY, periodNumber: period, subjectId: "m1", status: "SUBMITTED", entries, totalStudents: 1, presentCount: 0 });
}
const mark = async (period: number) => { const e = (await sessionRef(period).get()).data()!.entries[0]; return [e.status, e.locked ?? null]; };

const proof = { url: `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/stu1/cert.pdf`)}?alt=media`, name: "Certificate" };
const askPermission = (periods: number[]) => permissions.createStudentRequest(db(), stu, {
  categoryId: "external-participation.hackathons", eventLocation: "EXTERNAL", title: "Hackathon", description: "Finals", fromDate: DAY, toDate: DAY, periods, proof: [],
});
const approvedPermission = async (periods: number[]) => { const r = await askPermission(periods); await permissions.decide(db(), hod, r.id, "APPROVE"); return r.id; };
const approvedPass = async (periods: number[]) => { const p = await createPass(depsOf(db()), stu, { reason: "Hackathon at VIT", periods }); return decide(depsOf(db()), hod, p.id, { action: "APPROVE" }); };

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterAll(() => { vi.useRealTimers(); });

beforeEach(async () => {
  at(10, 0);
  fake = new FakeFirestore({ latencyMs: 0 });
  await db().collection("colleges").doc(C).set({ name: "Test College" });
  // One HOD heads the parent department AND its sub-department: both name CSE-AI.
  await col("departments").doc("cse").set({ name: "CSE", hodUid: "hod1", hasSubDepartments: true });
  await col("departments").doc("ai").set({ name: "CSE-AI", hodUid: "hod1", parentDepartmentId: "cse" });
  await col("users").doc("hod1").set({ role: "HOD", department: "CSE", departments: ["CSE", "CSE-AI"], isActive: true, name: "hod1" });
  await col("sections").doc("sec").set({ department: "CSE", name: "A", year: 3, courseId: "btech" });
  await col("sections").doc("sec2").set({ department: "CSE-AI", name: "B", year: 3, courseId: "btech" });
  await col("students").doc("s1").set({ department: "CSE", section: "A", year: 3, courseId: "btech", rollNumber: "R1", name: "Ravi", status: "REGULAR", uid: "stu1", hosteller: false });
  await col("students").doc("s2").set({ department: "CSE-AI", section: "B", year: 3, courseId: "btech", rollNumber: "R2", name: "Sita", status: "REGULAR", uid: "stu2", hosteller: "No" });
  await col("courses").doc("btech").set({ name: "B.Tech", durationYears: 4 });
  await savePermissionConfig(db(), C, { enabled: true, departments: {}, college: { limits: { proofLaterByType: { "external-participation": true }, maxDays: 15 } } }, "pri");
});

// The class timing and calendar are not what this file is about.
vi.mock("@/lib/college/semester", async (original) => ({ ...(await original<object>()), loadEffectiveTiming: async () => ({ periods: [3, 4, 5].map((period) => ({ period, startTime: `${8 + period}:00`, endTime: `${8 + period}:50` })) }) }));
vi.mock("@/lib/studentAttendance/classDay", async (original) => ({ ...(await original<object>()), getClassDays: async () => [DAY] }));

describe("a gate pass over an approved permission", () => {
  it("permission first: On Duty while the proof is awaited, Present once it is verified", async () => {
    const id = await approvedPermission([3, 4]);
    const pass = await approvedPass([3, 4, 5]); // period 5 is not covered by the permission
    expect(pass.permissionPeriods).toEqual([3, 4]);
    for (const p of [3, 4, 5]) await submitPeriod(p);
    expect([await mark(3), await mark(4), await mark(5)]).toEqual([["ON_DUTY", null], ["ON_DUTY", null], ["ABSENT", "GATE_PASS"]]);

    await permissions.submitProof(db(), stu, id, [proof]);
    await permissions.reviewProof(db(), hod, id, "VERIFY");
    expect([await mark(3), await mark(4), await mark(5)]).toEqual([["PRESENT", null], ["PRESENT", null], ["ABSENT", "GATE_PASS"]]);
  });

  it("gate pass first, periods already marked, permission approved later: the same result", async () => {
    await approvedPass([3, 4]);
    for (const p of [3, 4]) await submitPeriod(p);
    expect(await mark(3)).toEqual(["ABSENT", "GATE_PASS"]);
    const id = await approvedPermission([3, 4]);
    expect([await mark(3), await mark(4)]).toEqual([["ON_DUTY", null], ["ON_DUTY", null]]);
    await permissions.submitProof(db(), stu, id, [proof]);
    await permissions.reviewProof(db(), hod, id, "VERIFY");
    expect([await mark(3), await mark(4)]).toEqual([["PRESENT", null], ["PRESENT", null]]);
  });

  it("withdrawing the gate pass part-way never disturbs the permission", async () => {
    await approvedPermission([3, 4]);
    const pass = await approvedPass([3, 4]);
    for (const p of [3, 4]) await submitPeriod(p);
    at(11, 30); // period 3 is under way
    await decide(depsOf(db()), stu, pass.id, { action: "CANCEL" });
    expect([await mark(3), await mark(4)]).toEqual([["ON_DUTY", null], ["ON_DUTY", null]]);
  });

  it("a rejected proof falls back to the gate pass: the student was out without a valid reason", async () => {
    const id = await approvedPermission([3]);
    await approvedPass([3]);
    await submitPeriod(3);
    await permissions.submitProof(db(), stu, id, [proof]);
    await permissions.reviewProof(db(), hod, id, "REJECT", "Not a valid certificate");
    expect(await mark(3)).toEqual(["ABSENT", "GATE_PASS"]);
  });

  it("a permission still waiting for approval covers nothing yet", async () => {
    await askPermission([3]);
    expect(await approvedPass([3])).not.toHaveProperty("permissionPeriods");
  });
});

describe("a lab block marked before the pass was approved", () => {
  // A continuous lab is opened and submitted together from its first period, so its later periods can already say Present.
  it("the later periods become a locked Absent when the pass is approved, and go back when it is withdrawn in time", async () => {
    at(10, 0);
    for (const p of [3, 4, 5]) await submitPeriod(p);
    expect(await mark(4)).toEqual(["PRESENT", null]);
    const pass = await approvedPass([4, 5]);
    expect([await mark(3), await mark(4), await mark(5)]).toEqual([["PRESENT", null], ["ABSENT", "GATE_PASS"], ["ABSENT", "GATE_PASS"]]);
    expect((await sessionRef(4).get()).data()?.presentCount).toBe(0);
    at(12, 10); // period 4 is under way
    await decide(depsOf(db()), stu, pass.id, { action: "CANCEL" });
    expect([await mark(4), await mark(5)]).toEqual([["ABSENT", "GATE_PASS"], ["PRESENT", null]]);
  });

  it("a period the permission covers stays On Duty", async () => {
    await approvedPermission([4]);
    for (const p of [4, 5]) await submitPeriod(p);
    await approvedPass([4, 5]);
    expect([await mark(4), await mark(5)]).toEqual([["ON_DUTY", null], ["ABSENT", "GATE_PASS"]]);
  });
});

describe("the same pass listed twice (HOD History)", () => {
  it("an HOD of a department and its sub-department sees each pass once", async () => {
    const deps = depsOf(db());
    expect((await createDirectory(db()).editableDepartments(C, "hod1")).sort()).toEqual(["CSE", "CSE-AI"]);
    await createPass(deps, user("stu2", ["STUDENT"]), { reason: "Going home", periods: [3] }); // "No" stored as text is a Day Scholar too
    await createPass(deps, stu, { reason: "Going home", periods: [3] });
    expect((await listForDepartment(deps, hod, new Date())).map((p) => p.studentName).sort()).toEqual(["Ravi", "Sita"]);
  });
});

describe("clean-up on the real store", () => {
  it("the scheduled sweep expires overdue requests in every college and notifies the student", async () => {
    const p = await createPass(depsOf(db()), stu, { reason: "Going home", periods: [3] });
    expect(await runGatePassSweep(db())).toEqual({ expired: 0, updated: 0, closed: 0, failedColleges: [] });
    at(18, 0);
    expect(await runGatePassSweep(db())).toEqual({ expired: 1, updated: 0, closed: 0, failedColleges: [] });
    expect((await col("gatePasses").doc(p.id).get()).data()).toMatchObject({ status: "EXPIRED" });
    expect((await col("gatePassLocks").doc(`s1__${DAY}`).get()).exists).toBe(false);
  });

  it("a new counsellor is put on today's pass", async () => {
    const p = await createPass(depsOf(db()), stu, { reason: "Going home", periods: [3] });
    await col("students").doc("s1").update({ mentorUid: "fac9" });
    await syncGatePasses(db(), C, (x) => x.studentId === "s2"); // someone else's change
    expect((await col("gatePasses").doc(p.id).get()).data()?.approverUids).toEqual([]);
    await syncGatePassesOfStudents(db(), C, ["s1"]);
    expect((await col("gatePasses").doc(p.id).get()).data()).toMatchObject({ approverUids: ["fac9"], mentorUid: "fac9" });
  });

  it("a student made a hosteller after approval: the pass is revoked and the marked-ahead lock released", async () => {
    const pass = await approvedPass([3, 4]);
    await col("students").doc("s1").update({ hosteller: "Yes" });
    await syncGatePassesOfStudents(db(), C, ["s1", "s2"]);
    expect((await col("gatePasses").doc(pass.id).get()).data()).toMatchObject({ status: "REVOKED", remark: "The student is now recorded as a hosteller." });
    await submitPeriod(3);
    expect(await mark(3)).toEqual(["PRESENT", null]);
  });

  it("a student moved to another department's section keeps the pass, under its new section", async () => {
    const pass = await approvedPass([3]);
    await col("students").doc("s1").update({ department: "CSE-AI", section: "B" });
    await syncGatePassesOfStudents(db(), C, ["s1"]);
    expect((await col("gatePasses").doc(pass.id).get()).data()).toMatchObject({ status: "APPROVED", department: "CSE-AI", section: "B" });
  });
});
