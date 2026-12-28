import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import { loadOnDutyDay } from "@/lib/studentAttendance/onDuty";
import * as svc from "./service";
import type { ActingUser } from "./service";
import { savePermissionConfig } from "./configStore";
import { shiftDate } from "./rules";
import { ctxOf, engine } from "./wiring";
import { istDateKey } from "@/lib/attendance/istTime";

// "Proof after approval" end to end on the Firestore EMULATOR (skipped without FIRESTORE_EMULATOR_HOST).

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `proof-${Date.now().toString(36)}`;
// Dates are relative to today: a request may not start more than a week in the past, so fixed dates go stale.
const nextTuesday = (from: string) => { let d = shiftDate(from, 1); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 2) d = shiftDate(d, 1); return d; };
const DAY = nextTuesday(istDateKey()); // a Tuesday
const DAY_WED = shiftDate(DAY, 1);
const DAY_THU = shiftDate(DAY, 2);
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const hod = user("hod1", ["HOD"]);
const stu = user("stu1", ["STUDENT"]);
const other = user("stu2", ["STUDENT"]);

const file = (uid: string) => ({ url: `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/${uid}/cert.pdf`)}?alt=media`, name: "Certificate" });
const input = (extra: object = {}) => ({ categoryId: "external-participation.hackathons", eventLocation: "EXTERNAL", title: "Hackathon", description: "Finals", fromDate: DAY, toDate: DAY, periods: [2], proof: [], ...extra });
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

  it("refuses a proof that sits in someone else's upload folder, when raising and when adding documents", async () => {
    const free = shiftDate(DAY, 6); // a day nobody has taken
    // stu1 cannot attach a file stu2 uploaded: the link is valid for the college, but it is not stu1's upload.
    await fail(svc.createStudentRequest(db, stu, input({ fromDate: free, toDate: free, proof: [file("stu2")] })), "INVALID");
    const ok = await svc.createStudentRequest(db, stu, input({ fromDate: free, toDate: free, proof: [file("stu1")] }));
    await fail(svc.addDocuments(db, stu, ok.id, [file("stu2")]), "INVALID");
    await svc.addDocuments(db, stu, ok.id, [{ url: file("stu1").url.replace("cert.pdf", "second.pdf"), name: "Second" }]);
    await svc.cancelRequest(db, stu, ok.id);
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
    const day3 = DAY_THU;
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

  it("retrying a rejected proof whose release failed releases the attendance (it never re-applies the duty)", async () => {
    const day4 = shiftDate(DAY, 3);
    const ref = col("studentAttendance").doc(`asg1_${day4}_2`);
    await ref.set({
      collegeId: C, department: "CSE", sectionName: "A", year: 3, date: day4, periodNumber: 2, subjectId: "m1", status: "SUBMITTED",
      entries: [{ studentId: "s2", rollNumber: "s2", name: "s2", status: "ABSENT" }], totalStudents: 1, presentCount: 0,
    });
    const req = await svc.createStudentRequest(db, other, input({ fromDate: day4, toDate: day4 }));
    await svc.decide(db, hod, req.id, "APPROVE");
    await svc.submitProof(db, other, req.id, [file("stu2")]);
    await svc.reviewProof(db, hod, req.id, "REJECT", "Fake certificate");
    // Put it back the way a failure half way through leaves it: sessions still On Duty, the request marked FAILED.
    await ref.update({ entries: [{ studentId: "s2", rollNumber: "s2", name: "s2", status: "ON_DUTY", previousStatus: "ABSENT" }] });
    await col("approvalRequests").doc(req.id).update({ effectStatus: "FAILED", effectError: "simulated failure" });

    await engine(db).retryEffects(ctxOf(db, hod), { collegeId: C, id: req.id });

    expect((await ref.get()).data()!.entries[0].status).toBe("ABSENT");
    expect((await col("approvalRequests").doc(req.id).get()).data()).toMatchObject({ effectStatus: "APPLIED" });
  });

  it("a verified proof keeps the original mark, and the Present it made cannot be overwritten", async () => {
    const day5 = shiftDate(DAY, 4);
    const ref = col("studentAttendance").doc(`asg1_${day5}_2`);
    await ref.set({
      collegeId: C, department: "CSE", sectionName: "A", year: 3, date: day5, periodNumber: 2, subjectId: "m1", status: "SUBMITTED",
      entries: [{ studentId: "s2", rollNumber: "s2", name: "s2", status: "ABSENT" }], totalStudents: 1, presentCount: 0,
    });
    const req = await svc.createStudentRequest(db, other, input({ fromDate: day5, toDate: day5 }));
    await svc.decide(db, hod, req.id, "APPROVE");
    await svc.submitProof(db, other, req.id, [file("stu2")]);
    await svc.reviewProof(db, hod, req.id, "VERIFY");
    const entry = () => ref.get().then((s) => s.data()!.entries[0]);
    expect(await entry()).toMatchObject({ status: "PRESENT", previousStatus: "ABSENT" });
    // Revoking and removing the covered days puts back what the student held before the permission, not a blank.
    await svc.revokeRequest(db, hod, req.id, "Event cancelled", "REMOVE");
    expect(await entry()).toMatchObject({ status: "ABSENT" });
  });

  it("an unproven approved request can be withdrawn, or revoked, freeing the days", async () => {
    const day = { fromDate: DAY_WED, toDate: DAY_WED };
    const a = await svc.createStudentRequest(db, other, input(day));
    await svc.decide(db, hod, a.id, "APPROVE");
    expect((await svc.cancelRequest(db, other, a.id)).status).toBe("CANCELLED");
    const b = await svc.createStudentRequest(db, other, input(day));
    await svc.decide(db, hod, b.id, "APPROVE");
    expect((await svc.revokeRequest(db, hod, b.id, "Not attending", "REMOVE")).status).toBe("REVOKED");
    await fail(svc.submitProof(db, other, b.id, [file("stu2")]), "INVALID");
    expect((await svc.createStudentRequest(db, other, input(day))).status).toBe("PENDING");
  });

  it("records a release that was cut off on withdrawal, and the sweep finishes it", async () => {
    const r = await svc.createStudentRequest(db, other, input({ fromDate: DAY_THU, toDate: DAY_THU }));
    await svc.decide(db, hod, r.id, "APPROVE");
    const gone = await svc.cancelRequest(db, other, r.id);
    expect(gone).toMatchObject({ status: "CANCELLED", effectStatus: "APPLIED" });
    // As if the server had stopped before the release finished.
    await col("approvalRequests").doc(r.id).update({ effectStatus: "PENDING", updatedAt: new Date(Date.now() - 3_600_000).toISOString() });
    expect(await engine(db).retryFailedEffects(ctxOf(db, hod), { collegeId: C })).toBe(1);
    expect((await col("approvalRequests").doc(r.id).get()).data()!.effectStatus).toBe("APPLIED");
  });
});
