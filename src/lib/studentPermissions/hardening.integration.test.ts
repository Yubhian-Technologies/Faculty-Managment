import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import { istDateKey } from "@/lib/attendance/istTime";
import { alertFailedEffects } from "./effectAlerts";
import { proofObjectFor } from "./proofFile";
import { svcWithUploader as svc } from "./proofUploader.testutil";
import { openRequestsOfStudents } from "./queries";
import { shiftDate } from "./rules";
import type { ActingUser } from "./service";

// Large groups, who may open a proof file, failed-update alerts and the cases the audit found untested, on the Firestore
// EMULATOR (skipped unless FIRESTORE_EMULATOR_HOST is set).

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `hard-${Date.now().toString(36)}`;
const today = istDateKey();
const weekday = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();
const nextTuesday = (from: string) => { let d = shiftDate(from, 1); while (weekday(d) !== 2) d = shiftDate(d, 1); return d; };
const D1 = nextTuesday(today);
const D2 = nextTuesday(D1);
const D3 = nextTuesday(D2);
const YEAR_END = shiftDate(today, 360);

let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const stu = (uid: string) => user(uid, ["STUDENT"]);
const hod = user("hod1", ["HOD"]);
const faculty = user("fac1", ["PANEL_MEMBER"]);
const link = (uid: string, name = "cert.pdf") => ({ url: `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/${uid}/${name}`)}?alt=media`, name: "Certificate" });
const input = (date: string, extra: object = {}) => ({
  categoryId: "external-participation.hackathons", eventLocation: "INTERNAL", title: "Event", description: "An event",
  fromDate: date, toDate: date, periods: "ALL", proof: [], ...extra,
});
const many = Array.from({ length: 30 }, (_, i) => `bulk${String(i).padStart(2, "0")}`);
const refused = async (p: Promise<unknown>, message: RegExp) => {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(ApprovalError); expect((e as Error).message).toMatch(message); return; }
  throw new Error(`expected a refusal matching ${message}`);
};

describe.skipIf(!RUN)("permission hardening (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "perm-hard") ?? initializeApp({ projectId: "demo-fms" }, "perm-hard");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).set({ name: "Test College" });
    await col("departments").doc("cse").set({ name: "CSE", hodUid: "hod1" });
    await col("departments").doc("ece").set({ name: "ECE", hodUid: "hodE" });
    for (const [uid, dept] of [["hod1", "CSE"], ["hodE", "ECE"]]) await col("users").doc(uid).set({ role: "HOD", department: dept, departments: [dept], isActive: true, name: uid });
    const at = (d: string) => Timestamp.fromDate(new Date(`${d}T00:00:00Z`));
    await col("courseYearTimings").doc("btech_year3").set({ courseId: "btech", year: 3, semesters: [{ semester: 6, startDate: at(shiftDate(today, -30)), endDate: at(YEAR_END) }] });
    await col("settings").doc("studentPermissionConfig").set({ enabled: true, departments: {}, college: { limits: { maxStudentsPerRequest: 500 } } });
    const s = (id: string, extra: object = {}) =>
      col("students").doc(id).set({ department: "CSE", section: "A", year: 3, courseId: "btech", rollNumber: id.toUpperCase(), name: `Student ${id}`, status: "REGULAR", uid: `u-${id}`, ...extra });
    await Promise.all([...many.map((id) => s(id)), s("solo"), s("other"), s("moved"), s("gone", { status: "DETAINED" }), s("e1", { department: "ECE" })]);
  }, 60000);

  it("finds a clash for a group far above one query's limit", async () => {
    const [first] = await svc.createFacultyRequests(db, faculty, { ...input(D1), studentIds: [many[27]] });
    expect(first.status).toBe("PENDING");
    expect((await openRequestsOfStudents(db, C, many)).map((r) => r.id)).toEqual([first.id]);
    await refused(svc.createFacultyRequests(db, faculty, { ...input(D1), studentIds: many }), /already has a permission/);
    const [big] = await svc.createFacultyRequests(db, faculty, { ...input(D2), studentIds: many });
    expect(big.payload.students).toHaveLength(30);
  }, 60000);

  it("refuses a request too large to approve in one go, saying how many students would fit", async () => {
    // Enough students for a whole year to pass the ceiling.
    const ids = Array.from({ length: 140 }, (_, i) => `year${i}`);
    const batch = db.batch();
    for (const id of ids) batch.set(col("students").doc(id), { department: "CSE", section: "B", year: 3, courseId: "btech", rollNumber: id.toUpperCase(), name: id, status: "REGULAR" });
    await batch.commit();
    await refused(svc.createFacultyRequests(db, faculty, { ...input(D3), toDate: shiftDate(D3, 340), studentIds: ids }), /too large for one request\. Choose up to \d+ students/);
  }, 60000);

  it("saves the requests of every department, each to its own HOD", async () => {
    const out = await svc.createFacultyRequests(db, faculty, { ...input(D3), studentIds: ["other", "e1"] });
    expect(out.map((r) => r.scope).sort()).toEqual(["CSE", "ECE"]);
    for (const r of out) expect((await col("approvalRequests").doc(r.id).get()).exists).toBe(true);
  });

  it("opens a proof file only for its uploader and people who can see the request", async () => {
    const file = link("u-solo");
    const r = await svc.createStudentRequest(db, stu("u-solo"), input(D1, { eventLocation: "EXTERNAL", proof: [file] }));
    const stored = r.payload.proof[0].url;
    const object = `student-permission-proofs/${C}/u-solo/cert.pdf`;
    expect(await proofObjectFor(db, stu("u-solo"), "b", stored)).toBe(object);
    expect(await proofObjectFor(db, hod, "b", stored, r.id)).toBe(object);
    await refused(proofObjectFor(db, hod, "b", stored), /not found/i);
    await refused(proofObjectFor(db, stu("u-other"), "b", stored, r.id), /not found/i);
    await refused(proofObjectFor(db, user("hodE", ["HOD"]), "b", stored, r.id), /not found/i);
    // A request the caller may see does not open a file it doesn't carry, nor anything outside this college's folder.
    await refused(proofObjectFor(db, hod, "b", link("u-other", "x.pdf").url, r.id), /not found/i);
    await refused(proofObjectFor(db, hod, "another-bucket", stored, r.id), /not found/i);
    await refused(proofObjectFor(db, hod, "b", stored.replace(C, "another-college"), r.id), /not found/i);
  });

  it("opens a proof for the mentor or class incharge who took over after the request was raised", async () => {
    const file = link("u-bulk03");
    const r = await svc.createStudentRequest(db, stu("u-bulk03"), input(D3, { eventLocation: "EXTERNAL", proof: [file] }));
    const stored = r.payload.proof[0].url;
    const mentor = user("mentor2", ["PANEL_MEMBER"]);
    const incharge = user("inch2", ["PANEL_MEMBER"]);
    await refused(proofObjectFor(db, mentor, "b", stored, r.id), /not found/i);
    await refused(proofObjectFor(db, incharge, "b", stored, r.id), /not found/i);
    await col("students").doc("bulk03").update({ mentorUid: "mentor2" });
    await col("facultyMembers").doc("inch2").set({ userUid: "inch2", name: "inch2" });
    await col("sections").doc("cse-3a").set({ department: "CSE", name: "A", year: 3, facultyInchargeUid: "inch2" });
    expect(await proofObjectFor(db, mentor, "b", stored, r.id)).toContain("u-bulk03");
    expect(await proofObjectFor(db, incharge, "b", stored, r.id)).toContain("u-bulk03");
    await refused(proofObjectFor(db, user("stranger", ["PANEL_MEMBER"]), "b", stored, r.id), /not found/i);
  });

  it("tells the HOD once when an attendance update is still failing", async () => {
    const r = await svc.createStudentRequest(db, stu("u-moved"), input(D2));
    await svc.decide(db, hod, r.id, "APPROVE");
    expect(await alertFailedEffects(db, C)).toBe(0);
    await col("approvalRequests").doc(r.id).update({ effectStatus: "FAILED" });
    expect(await alertFailedEffects(db, C)).toBeGreaterThan(0);
    expect(await alertFailedEffects(db, C)).toBe(0);
    const told = await col("notifications").where("type", "==", "STUDENT_PERMISSION_ATTENDANCE_FAILED").get();
    expect(told.docs.map((d) => d.data().toUid)).toContain("hod1");
  });

  it("refuses a detained student and a login with no student record", async () => {
    await refused(svc.createFacultyRequests(db, faculty, { ...input(D1), studentIds: ["gone"] }), /isn't an active \(regular\) student/);
    await refused(svc.createStudentRequest(db, stu("u-nobody"), input(D1)), /isn't linked to a student record/);
  });

  it("keeps an approval when the calendar is later shortened, but re-checks an edit", async () => {
    const far = shiftDate(D1, 100);
    const pending = await svc.createStudentRequest(db, stu("u-other"), input(far));
    const at = (d: string) => Timestamp.fromDate(new Date(`${d}T00:00:00Z`));
    await col("courseYearTimings").doc("btech_year3").set({ courseId: "btech", year: 3, semesters: [{ semester: 6, startDate: at(shiftDate(today, -30)), endDate: at(shiftDate(today, 60)) }] });
    expect((await svc.decide(db, hod, pending.id, "APPROVE")).status).toBe("APPROVED");
    const another = await svc.createStudentRequest(db, stu("u-bulk01"), input(D3));
    await refused(svc.editRequest(db, hod, another.id, { toDate: far }), /within the academic calendar/);
  });

  it("hands a waiting request to the department's new HOD", async () => {
    const r = await svc.createStudentRequest(db, stu("u-bulk02"), input(D3));
    await col("departments").doc("cse").update({ hodUid: "hod2" });
    await col("users").doc("hod2").set({ role: "HOD", department: "CSE", departments: ["CSE"], isActive: true, name: "hod2" });
    await col("users").doc("hod1").update({ department: "MECH", departments: ["MECH"] });
    await refused(svc.decide(db, hod, r.id, "APPROVE"), /Unable to decide/);
    expect((await svc.decide(db, user("hod2", ["HOD"]), r.id, "APPROVE")).status).toBe("APPROVED");
  });
});
