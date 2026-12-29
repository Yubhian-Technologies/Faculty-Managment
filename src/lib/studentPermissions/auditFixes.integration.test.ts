import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import { istDateKey } from "@/lib/attendance/istTime";
import { listPermissionAudit } from "./audit";
import { loadPermissionConfig } from "./configStore";
import { writeConfig } from "./configService";
import * as reg from "./register";
import { shiftDate } from "./rules";
import { searchAny } from "./paging";
import { store } from "./wiring";
import { listInbox } from "./queries";
import { svcWithUploader as svc } from "./proofUploader.testutil";
import { type ActingUser } from "./service";

// Regressions for the module audit (29/12/2026), against the Firestore EMULATOR. A shared first year run by BASIC
// SCIENCE for CSE: the BASIC SCIENCE HOD answers for year 1 only, the CSE HOD for years 2 to 4.

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `fix-${Date.now().toString(36)}`;
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const hodBs = user("hodBs", ["HOD"]);
const hodCse = user("hodCse", ["HOD"]);
const principal = user("pri", ["PRINCIPAL"]);
const incharge = user("inc1", ["PANEL_MEMBER"]);

/** A class day (never a Sunday) `back` days before today. */
const classDay = (back: number) => {
  let d = shiftDate(istDateKey(), -back);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() === 0) d = shiftDate(d, -1);
  return d;
};
const proofUrl = (uid: string, file: string) => `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/${uid}/${file}`)}?alt=media`;
const input = (uid: string, day: string, extra: object = {}) => ({
  categoryId: "external-participation.hackathons", eventLocation: "EXTERNAL", title: "Hackathon", description: "Finals", fromDate: day, toDate: day, periods: "ALL",
  proof: [{ url: proofUrl(uid, "first.pdf"), name: "Invite" }], ...extra,
});
const code = async (p: Promise<unknown>) => {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(ApprovalError); return (e as ApprovalError).code; }
  throw new Error("expected a failure");
};

async function seed() {
  await db.collection("colleges").doc(C).set({ name: "Test College" });
  await col("departments").doc("bs").set({ name: "BASIC SCIENCE", hodUid: "hodBs", assignedYears: [1], managedDepartments: ["CSE"] });
  await col("departments").doc("cse").set({ name: "CSE", hodUid: "hodCse" });
  await col("users").doc("hodBs").set({ role: "HOD", department: "BASIC SCIENCE", departments: ["BASIC SCIENCE"], isActive: true, name: "hodBs" });
  await col("users").doc("hodCse").set({ role: "HOD", department: "CSE", departments: ["CSE"], isActive: true, name: "hodCse" });
  await col("users").doc("pri").set({ role: "PRINCIPAL", isActive: true, name: "pri" });
  await col("users").doc("inc1").set({ role: "PANEL_MEMBER", department: "CSE", isActive: true, name: "inc1" });
  await col("users").doc("stuF1").set({ role: "STUDENT", isActive: true, name: "stuF1" });
  await col("sections").doc("sec-1").set({ department: "CSE", name: "A", year: 1, courseId: "btech", facultyInchargeUid: "inc1" });
  await col("sections").doc("sec-3").set({ department: "CSE", name: "A", year: 3, courseId: "btech" });
  const s = (id: string, uid: string, extra: object) =>
    col("students").doc(id).set({ section: "A", courseId: "btech", rollNumber: id.toUpperCase(), name: `Student ${id}`, status: "REGULAR", uid, ...extra });
  await s("f1", "stuF1", { department: "BASIC SCIENCE", secondaryDepartment: "CSE", year: 1 });
  await s("t3", "stuT3", { department: "CSE", year: 3 });
}

describe.skipIf(!RUN)("student permission audit fixes (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "perm-fix") ?? initializeApp({ projectId: "demo-fms" }, "perm-fix");
    db = getFirestore(app);
    await seed();
  }, 30000);

  it("an HOD finds and opens only the students of the years they answer for", async () => {
    const found = async (who: ActingUser, q: string) => (await reg.searchStudents(db, who, "OVERSIGHT", q)).map((s) => s.id);
    expect(await found(hodBs, "F1")).toEqual(["f1"]);
    expect(await found(hodBs, "T3")).toEqual([]);
    expect(await found(hodCse, "T3")).toEqual(["t3"]);
    expect(await found(hodCse, "F1")).toEqual([]);
    expect(await found(principal, "T3")).toEqual(["t3"]);
    expect(await code(reg.studentCard(db, hodBs, "OVERSIGHT", "t3"))).toBe("NOT_FOUND");
    expect(await code(reg.studentCard(db, hodCse, "OVERSIGHT", "f1"))).toBe("NOT_FOUND");
    expect((await reg.studentCard(db, hodBs, "OVERSIGHT", "f1")).id).toBe("f1");
  });

  it("a class incharge finds a shared first-year student of their class", async () => {
    expect((await reg.searchStudents(db, incharge, "INCHARGE", "F1")).map((s) => s.id)).toEqual(["f1"]);
    expect((await reg.studentCard(db, incharge, "INCHARGE", "f1")).id).toBe("f1");
  });

  it("Involving Me and the inbox hold only the HOD's own years, and nothing that was sent back", async () => {
    const r = await svc.createStudentRequest(db, user("stuF1", ["STUDENT"]), input("stuF1", classDay(1)));
    const involving = async (who: ActingUser) => (await searchAny(store(db), C, await reg.seatSpecs(db, who, "FACULTY"))).items.map((x) => x.id);
    expect(await involving(hodBs)).toContain(r.id);
    expect(await involving(hodCse)).not.toContain(r.id);
    await svc.returnForCorrection(db, hodBs, r.id, "Venue is missing");
    expect((await listInbox(db, hodBs)).map((x) => x.id)).not.toContain(r.id);
    await svc.resubmitRequest(db, user("stuF1", ["STUDENT"]), r.id, {});
    expect((await listInbox(db, hodBs)).map((x) => x.id)).toContain(r.id);
  });

  it("changing only the periods of a per-day request takes effect", async () => {
    const from = classDay(5);
    const r = await svc.createStudentRequest(db, user("stuT3", ["STUDENT"]), input("stuT3", from, { periodsByDate: { [from]: [1] }, periods: [1] }));
    const edited = await svc.editRequest(db, hodCse, r.id, { periods: [3, 4] });
    expect(edited.payload.periods).toEqual([3, 4]);
    expect(edited.payload.periodsByDate).toBeUndefined();
  });

  it("proof keeps its due date, leaves a trail, refuses a stale card, and a rejected one counts for nothing", async () => {
    const stu = user("stuT3", ["STUDENT"]);
    const r = await svc.createStudentRequest(db, stu, input("stuT3", classDay(3), { title: "Proof later" }));
    const approved = await svc.decide(db, hodCse, r.id, "APPROVE", undefined, { proofLater: true });
    const due = approved.payload.afterProof?.dueDate;
    expect(due).toBeTruthy();
    const sent = await svc.submitProof(db, stu, r.id, [{ url: proofUrl("stuT3", "a.pdf"), name: "a.pdf" }]);
    expect(sent.payload.afterProof?.dueDate).toBe(due);
    expect(await code(svc.reviewProof(db, hodCse, r.id, "VERIFY", undefined, sent.version - 1))).toBe("CONFLICT");
    const back = await svc.reviewProof(db, hodCse, r.id, "RETURN", "Unreadable", sent.version);
    expect(back.payload.afterProof?.dueDate).toBe(due);
    const again = await svc.submitProof(db, stu, r.id, [{ url: proofUrl("stuT3", "b.pdf"), name: "b.pdf" }]);
    await svc.reviewProof(db, hodCse, r.id, "REJECT", "Not this event", again.version);
    const trail = (await listPermissionAudit(db, C, r.id)).items.map((e) => e.action);
    expect(trail).toEqual(expect.arrayContaining(["PROOF_SUBMITTED", "PROOF_RETURNED", "PROOF_REJECTED"]));
    const summary = await reg.registerSummary(db, hodCse, "OVERSIGHT", { studentId: "t3" });
    expect(summary.requests).toBe(0);
  });

  it("a configuration saved from an old copy is refused, and only faculty can be the Specific Faculty", async () => {
    const stale = await loadPermissionConfig(db, C);
    const basedOn = stale.updatedAt ?? null;
    await writeConfig(db, principal, { ...stale }, basedOn);
    expect(await code(writeConfig(db, principal, { ...stale }, basedOn))).toBe("CONFLICT");
    const fresh = await loadPermissionConfig(db, C);
    expect(await code(writeConfig(db, principal, { ...fresh, college: { limits: { delegatedFaculty: { uid: "stuF1", name: "stuF1" } } } }))).toBe("INVALID");
  });

  it("two identical requests sent together leave exactly one pending", async () => {
    const day = classDay(6);
    const send = () => svc.createStudentRequest(db, user("stuT3", ["STUDENT"]), input("stuT3", day, { title: "Twice" }));
    await Promise.allSettled([send(), send()]);
    const pending = (await col("approvalRequests").where("payload.title", "==", "Twice").get()).docs.filter((d) => d.data().status === "PENDING");
    expect(pending).toHaveLength(1);
  });
});
