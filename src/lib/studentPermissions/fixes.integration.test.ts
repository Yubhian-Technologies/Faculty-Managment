import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { istDateKey } from "@/lib/attendance/istTime";
import { dmy } from "@/lib/utils";
import { savePermissionConfig } from "./configStore";
import { summary } from "./notifications";
import { shiftDate } from "./rules";
import * as svc from "./service";
import type { ActingUser } from "./service";

// A section change after approval, the audit entry after a rejected proof, and message dates, on the Firestore EMULATOR.

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `fixes-${Date.now().toString(36)}`;
const nextTuesday = (from: string) => { let d = shiftDate(from, 1); while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 2) d = shiftDate(d, 1); return d; };
const DAY = nextTuesday(istDateKey());
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const hod = user("hod1", ["HOD"]);
const file = (uid: string) => ({ url: `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/${uid}/cert.pdf`)}?alt=media`, name: "Certificate" });
const input = (periods: number[]) => ({ categoryId: "external-participation.hackathons", eventLocation: "EXTERNAL", title: "Hackathon", description: "Finals", fromDate: DAY, toDate: DAY, periods, proof: [] });
const session = (id: string, section: string, periodNumber: number, studentId: string) => col("studentAttendance").doc(id).set({
  collegeId: C, department: "CSE", sectionName: section, year: 3, date: DAY, periodNumber, subjectId: "m1", status: "SUBMITTED",
  entries: [{ studentId, rollNumber: studentId, name: studentId, status: "ABSENT" }], totalStudents: 1, presentCount: 0,
});
const mark = async (id: string) => (await col("studentAttendance").doc(id).get()).data()!.entries[0].status;

describe("student permissions: message dates", () => {
  it("writes DD/MM/YYYY", () => {
    const p = { title: "Hackathon", fromDate: "2026-11-19", toDate: "2026-11-20", students: [{}] } as unknown as Parameters<typeof summary>[0];
    expect(summary(p)).toBe(`Hackathon (${dmy("2026-11-19")} to ${dmy("2026-11-20")}, 1 student)`);
    expect(summary(p)).toContain("19/11/2026");
  });
});

describe.skipIf(!RUN)("student permissions: section change and rejected proof (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "fixes-int") ?? initializeApp({ projectId: "demo-fms" }, "fixes-int");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).set({ name: "Test College" });
    await col("departments").doc("cse").set({ name: "CSE", hodUid: "hod1" });
    await col("users").doc("hod1").set({ role: "HOD", department: "CSE", departments: ["CSE"], isActive: true, name: "hod1" });
    await col("sections").doc("secA").set({ department: "CSE", name: "A", year: 3, courseId: "btech" });
    await col("sections").doc("secB").set({ department: "CSE", name: "B", year: 3, courseId: "btech" });
    for (const [id, uid] of [["s1", "stu1"], ["s2", "stu2"]]) {
      await col("students").doc(id).set({ department: "CSE", section: "A", year: 3, courseId: "btech", rollNumber: id, name: id, status: "REGULAR", uid });
    }
    await savePermissionConfig(db, C, { enabled: true, departments: {}, college: { limits: { proofLaterByType: { "external-participation": true } } } }, "pri");
  }, 30000);

  it("releases On Duty in both the old and the new section after a move", async () => {
    await session("a_p2", "A", 2, "s1");
    const r = await svc.createStudentRequest(db, user("stu1", ["STUDENT"]), input([2, 3]));
    await svc.decide(db, hod, r.id, "APPROVE");
    expect(await mark("a_p2")).toBe("ON_DUTY");
    // Moved to section B, where period 3 is then taken with the student already on duty.
    await col("students").doc("s1").update({ section: "B" });
    await session("b_p3", "B", 3, "s1");
    await col("studentAttendance").doc("b_p3").update({ entries: [{ studentId: "s1", rollNumber: "s1", name: "s1", status: "ON_DUTY", previousStatus: null }] });
    await svc.revokeRequest(db, hod, r.id, "Event cancelled", "REMOVE");
    expect(await mark("a_p2")).toBe("ABSENT");
    expect(await mark("b_p3")).toBe("ABSENT");
  });

  it("logs a revoke made after the proof was rejected", async () => {
    const stu2 = user("stu2", ["STUDENT"]);
    const r = await svc.createStudentRequest(db, stu2, input([4]));
    await svc.decide(db, hod, r.id, "APPROVE");
    await svc.submitProof(db, stu2, r.id, [file("stu2")]);
    await svc.reviewProof(db, hod, r.id, "REJECT", "Not the certificate");
    await svc.revokeRequest(db, hod, r.id, "Closing it", "KEEP");
    const trail = await col("permissionAudit").where("requestId", "==", r.id).get();
    expect(trail.docs.map((d) => d.data().action)).toContain("REVOKED");
  });

  it("lets the HOD end someone's proof-pending permission as a revoke, with the keep or remove choice", async () => {
    const stu2 = user("stu2", ["STUDENT"]);
    const r = await svc.createStudentRequest(db, stu2, input([5]));
    await svc.decide(db, hod, r.id, "APPROVE");
    await expect(svc.cancelRequest(db, hod, r.id)).rejects.toMatchObject({ code: "REMARK_REQUIRED" });
    const done = await svc.cancelRequest(db, hod, r.id, "Left the event", "KEEP");
    expect(done.status).toBe("REVOKED");
    expect(done.payload.revokedFrom?.pastAttendance).toBe("KEEP");
  });

  it("never shows one department's permissions to another department's HOD", async () => {
    await col("departments").doc("ece").set({ name: "ECE", hodUid: "hod2" });
    await col("users").doc("hod2").set({ role: "HOD", department: "ECE", departments: ["ECE"], isActive: true, name: "hod2" });
    const other = user("hod2", ["HOD"]);
    const r = await svc.createStudentRequest(db, user("stu2", ["STUDENT"]), input([6]));
    const ids = async (list: Promise<{ id: string }[]>) => (await list).map((x) => x.id);
    // Waiting, then approved: the CSE HOD has it throughout, the ECE HOD never does.
    expect(await ids(svc.listInbox(db, hod))).toContain(r.id);
    expect(await ids(svc.listInbox(db, other))).toEqual([]);
    expect(await ids(svc.listForOversight(db, other))).toEqual([]);
    await expect(svc.getRequest(db, other, r.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(svc.decide(db, other, r.id, "APPROVE")).rejects.toThrow();
    await svc.decide(db, hod, r.id, "APPROVE");
    await expect(svc.revokeRequest(db, other, r.id, "Not mine", "KEEP")).rejects.toThrow();
    expect(await ids(svc.listForOversight(db, other))).toEqual([]);
    expect(await ids(svc.listForOversight(db, hod))).toContain(r.id);
  });
});
