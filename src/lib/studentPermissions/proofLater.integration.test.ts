import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import { loadOnDutyDay } from "@/lib/studentAttendance/onDuty";
import * as svc from "./service";
import type { ActingUser } from "./service";
import { savePermissionConfig } from "./configStore";

// "Proof after approval" end to end on the Firestore EMULATOR (skipped without FIRESTORE_EMULATOR_HOST).

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `proof-${Date.now().toString(36)}`;
const DAY = "2026-12-15"; // a Tuesday
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const hod = user("hod1", ["HOD"]);
const stu = user("stu1", ["STUDENT"]);
const other = user("stu2", ["STUDENT"]);

const file = (uid: string) => ({ url: `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/${uid}/cert.pdf`)}?alt=media`, name: "Certificate" });
const input = (extra: object = {}) => ({ categoryId: "external-participation.hackathons", title: "Hackathon", description: "Finals", fromDate: DAY, toDate: DAY, periods: [2], proof: [], ...extra });
const sessionStatus = async () => (await col("studentAttendance").doc(`asg1_${DAY}_2`).get()).data()!.entries[0].status;
const fail = async (p: Promise<unknown>, code: string) => {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(ApprovalError); expect((e as ApprovalError).code).toBe(code); return; }
  throw new Error(`expected ${code}`);
};

describe.skipIf(!RUN)("student permissions: proof after approval (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "proof-int") ?? initializeApp({ projectId: "demo-fms" }, "proof-int");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).set({ name: "Test College" });
    await col("departments").doc("cse").set({ name: "CSE", hodUid: "hod1" });
    await col("users").doc("hod1").set({ role: "HOD", department: "CSE", departments: ["CSE"], isActive: true, name: "hod1" });
    await col("sections").doc("sec").set({ department: "CSE", name: "A", year: 3, courseId: "btech" });
    for (const [id, uid] of [["s1", "stu1"], ["s2", "stu2"]]) {
      await col("students").doc(id).set({ department: "CSE", section: "A", year: 3, courseId: "btech", rollNumber: id, name: id, status: "REGULAR", uid });
    }
    await col("studentAttendance").doc(`asg1_${DAY}_2`).set({
      collegeId: C, department: "CSE", sectionName: "A", year: 3, date: DAY, periodNumber: 2, subjectId: "m1", status: "SUBMITTED",
      entries: [{ studentId: "s1", rollNumber: "s1", name: "s1", status: "ABSENT" }], totalStudents: 1, presentCount: 0,
    });
    await savePermissionConfig(db, C, { enabled: true, departments: {}, college: { limits: { proofLaterByType: { "external-participation": true }, maxDays: 15 } } }, "pri");
  }, 30000);

  let id = "";

  it("needs no proof to raise, and approval marks ON_DUTY mid-state", async () => {
    const r = await svc.createStudentRequest(db, stu, input());
    id = r.id;
    expect(r.payload.proofLater).toBe(true);
    await fail(svc.submitProof(db, stu, id, [file("stu1")]), "INVALID"); // not approved yet
    const done = await svc.decide(db, hod, id, "APPROVE");
    expect(done.status).toBe("APPROVED");
    expect(Object.keys((await loadOnDutyDay(db, C, DAY))!.byStudent.s1)).toEqual([`permission:${id}`]);
    expect(await sessionStatus()).toBe("ON_DUTY");
  });

  it("keeps the days taken while proof is outstanding", async () => {
    await fail(svc.createStudentRequest(db, stu, input({ title: "Again" })), "INVALID");
  });

  it("accepts only the student's own upload, then waits for the HOD", async () => {
    await fail(svc.submitProof(db, other, id, [file("stu2")]), "FORBIDDEN");
    await fail(svc.submitProof(db, stu, id, [file("stu2")]), "INVALID");
    await fail(svc.submitProof(db, stu, id, []), "INVALID");
    await svc.submitProof(db, stu, id, [file("stu1")]);
    expect((await svc.listInbox(db, hod)).map((r) => r.id)).toContain(id);
    expect(await sessionStatus()).toBe("ON_DUTY");
  });

  it("a returned proof stays ON_DUTY and can be resubmitted", async () => {
    await fail(svc.reviewProof(db, stu, id, "VERIFY"), "FORBIDDEN");
    await fail(svc.reviewProof(db, hod, id, "RETURN"), "REMARK_REQUIRED");
    await svc.reviewProof(db, hod, id, "RETURN", "Unreadable");
    expect(await sessionStatus()).toBe("ON_DUTY");
    await svc.submitProof(db, stu, id, [file("stu1")]);
  });

  it("verifying marks attendance PRESENT, once", async () => {
    const done = await svc.reviewProof(db, hod, id, "VERIFY");
    expect(done.effectStatus).toBe("APPLIED");
    expect(await sessionStatus()).toBe("PRESENT");
    expect(Object.keys((await loadOnDutyDay(db, C, DAY))!.byStudent.s1)).toEqual([`present:permission:${id}`]);
    await fail(svc.reviewProof(db, hod, id, "VERIFY"), "INVALID");
    await fail(svc.cancelRequest(db, stu, id), "NOT_PENDING");
  });

  it("rejecting proof removes ON_DUTY and marks attendance ABSENT", async () => {
    const day3 = "2026-12-17";
    await col("studentAttendance").doc(`asg1_${day3}_2`).set({
      collegeId: C, department: "CSE", sectionName: "A", year: 3, date: day3, periodNumber: 2, subjectId: "m1", status: "SUBMITTED",
      entries: [{ studentId: "s2", rollNumber: "s2", name: "s2", status: "ABSENT" }], totalStudents: 1, presentCount: 0,
    });
    const req = await svc.createStudentRequest(db, other, input({ fromDate: day3, toDate: day3 }));
    await svc.decide(db, hod, req.id, "APPROVE");
    expect((await col("studentAttendance").doc(`asg1_${day3}_2`).get()).data()!.entries[0].status).toBe("ON_DUTY");
    await svc.submitProof(db, other, req.id, [file("stu2")]);
    const rejected = await svc.reviewProof(db, hod, req.id, "REJECT", "Fake certificate");
    expect(rejected.payload.afterProof?.status).toBe("REJECTED");
    expect((await col("studentAttendance").doc(`asg1_${day3}_2`).get()).data()!.entries[0].status).toBe("ABSENT");
  });

  it("an unproven approved request can be withdrawn, or revoked, freeing the days", async () => {
    const day = { fromDate: "2026-12-16", toDate: "2026-12-16" };
    const a = await svc.createStudentRequest(db, other, input(day));
    await svc.decide(db, hod, a.id, "APPROVE");
    expect((await svc.cancelRequest(db, other, a.id)).status).toBe("CANCELLED");
    const b = await svc.createStudentRequest(db, other, input(day));
    await svc.decide(db, hod, b.id, "APPROVE");
    expect((await svc.revokeRequest(db, hod, b.id, "Not attending", "REMOVE")).status).toBe("REVOKED");
    await fail(svc.submitProof(db, other, b.id, [file("stu2")]), "INVALID");
    expect((await svc.createStudentRequest(db, other, input(day))).status).toBe("PENDING");
  });
});
