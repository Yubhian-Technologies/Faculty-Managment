import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import { istDateKey } from "@/lib/attendance/istTime";
import * as audit from "./audit";
import * as reg from "./register";
import { openRequestsOfStudents } from "./queries";
import { shiftDate } from "./rules";
import { svcWithUploader as svc } from "./proofUploader.testutil";
import { assertActionAllowed, type ActingUser } from "./service";

// The permission overhaul against the Firestore EMULATOR (skipped unless FIRESTORE_EMULATOR_HOST is set): department scoping
// at query level, the HOD's edit / send-back / documents / keep-or-remove revoke, and the immutable audit trail.

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `ovh-${Date.now().toString(36)}`;
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const hodCse = user("hodCse", ["HOD"]);
const hodEce = user("hodEce", ["HOD"]);
const principal = user("pri", ["PRINCIPAL"]);
const stu = (uid: string) => user(uid, ["STUDENT"]);
const mentor = user("mentor1", ["PANEL_MEMBER"]);

/** A class day (never a Sunday) `back` days before today, or after it for a negative number. */
const classDay = (back: number) => {
  let d = shiftDate(istDateKey(), -back);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() === 0) d = shiftDate(d, back >= 0 ? -1 : 1);
  return d;
};
const proofUrl = (file = "a.pdf") => `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/hodCse/${file}`)}?alt=media`;
const input = (day: string, extra: object = {}) => ({
  categoryId: "external-participation.hackathons", eventLocation: "EXTERNAL", title: "Hackathon", description: "Finals", fromDate: day, toDate: day, periods: "ALL",
  proof: [{ url: proofUrl("first.pdf"), name: "Invite" }], ...extra,
});
const fail = async (p: Promise<unknown>, code: string) => {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(ApprovalError); expect((e as ApprovalError).code).toBe(code); return; }
  throw new Error(`expected ${code}`);
};
const entryOf = async (sessionId: string, studentId: string) =>
  ((await col("studentAttendance").doc(sessionId).get()).data()!.entries as { studentId: string; status: string | null }[]).find((e) => e.studentId === studentId)!;

async function seed() {
  await db.collection("colleges").doc(C).set({ name: "Test College" });
  await col("departments").doc("cse").set({ name: "CSE", hodUid: "hodCse" });
  await col("departments").doc("ece").set({ name: "ECE", hodUid: "hodEce" });
  await col("users").doc("hodCse").set({ role: "HOD", department: "CSE", departments: ["CSE"], isActive: true, name: "hodCse" });
  await col("users").doc("hodEce").set({ role: "HOD", department: "ECE", departments: ["ECE"], isActive: true, name: "hodEce" });
  await col("users").doc("pri").set({ role: "PRINCIPAL", isActive: true, name: "pri" });
  await col("users").doc("mentor1").set({ role: "PANEL_MEMBER", department: "CSE", isActive: true, name: "mentor1" });
  await col("sections").doc("sec-cse").set({ department: "CSE", name: "A", year: 3, courseId: "btech" });
  await col("sections").doc("sec-ece").set({ department: "ECE", name: "A", year: 3, courseId: "btech" });
  const s = (id: string, dept: string, uid: string, extra: object = {}) =>
    col("students").doc(id).set({ department: dept, section: "A", year: 3, courseId: "btech", rollNumber: id.toUpperCase(), name: `Student ${id}`, status: "REGULAR", uid, ...extra });
  await s("c1", "CSE", "stuC1", { mentorUid: "mentor1" });
  await s("c2", "CSE", "stuC2");
  await s("c3", "CSE", "stuC3");
  await s("e1", "ECE", "stuE1");
}

async function submittedSession(id: string, date: string, studentId: string) {
  await col("studentAttendance").doc(id).set({
    collegeId: C, department: "CSE", sectionName: "A", year: 3, date, periodNumber: 2, subjectId: "m1", status: "SUBMITTED",
    entries: [{ studentId, rollNumber: studentId.toUpperCase(), name: `Student ${studentId}`, status: "ABSENT" }], totalStudents: 1, presentCount: 0,
  });
}

describe.skipIf(!RUN)("permission overhaul (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "perm-ovh") ?? initializeApp({ projectId: "demo-fms" }, "perm-ovh");
    db = getFirestore(app);
    await seed();
  }, 30000);

  describe("department scoping and indexed lists", () => {
    let cseId = "", eceId = "";
    it("a request carries the index fields its views are queried by", async () => {
      const r = await svc.createStudentRequest(db, stu("stuC1"), input(classDay(-3)));
      cseId = r.id;
      expect(r.payload).toMatchObject({ studentIds: ["c1"], ownerDepartment: "CSE", years: [3], sectionKeys: ["A|3"], mentorUids: ["mentor1"] });
      eceId = (await svc.createStudentRequest(db, stu("stuE1"), input(classDay(-3)))).id;
    });

    it("a CSE HOD's oversight list and inbox hold CSE only; the ECE HOD sees ECE only; the Principal sees both", async () => {
      expect((await svc.listForOversight(db, hodCse)).map((r) => r.id)).toEqual([cseId]);
      expect((await svc.listForOversight(db, hodEce)).map((r) => r.id)).toEqual([eceId]);
      expect((await svc.listInbox(db, hodCse)).map((r) => r.id)).toEqual([cseId]);
      expect((await svc.listForOversight(db, principal)).map((r) => r.id).sort()).toEqual([cseId, eceId].sort());
    });

    it("pages with a cursor instead of loading everything", async () => {
      for (let i = 0; i < 2; i++) await svc.createStudentRequest(db, stu("stuC2"), input(classDay(-4 - i * 21), { title: `Extra ${i}` }));
      const p1 = await svc.listForOversightPage(db, hodCse, { limit: 2 });
      expect(p1.items).toHaveLength(2);
      expect(p1.nextBefore).not.toBeNull();
      const p2 = await svc.listForOversightPage(db, hodCse, { limit: 2, before: p1.nextBefore! });
      expect(p2.items.length).toBeGreaterThanOrEqual(1);
      expect(new Set([...p1.items, ...p2.items].map((r) => r.id)).size).toBe(p1.items.length + p2.items.length);
      for (const r of [...p1.items, ...p2.items]) expect(r.scope).toBe("CSE");
    });

    it("a student's open requests are found by the student, not by scanning the department", async () => {
      const open = await openRequestsOfStudents(db, C, ["c2"]);
      expect(open.length).toBeGreaterThanOrEqual(2);
      expect(open.every((r) => r.payload.studentIds?.includes("c2"))).toBe(true);
      expect(await openRequestsOfStudents(db, C, ["nobody"])).toEqual([]);
    });
  });

  describe("HOD edit, send back, documents", () => {
    it("edits details of a pending request, records before / after, and only the right HOD may", async () => {
      const r = await svc.createStudentRequest(db, stu("stuC3"), input(classDay(-6), { title: "Original" }));
      await fail(svc.editRequest(db, hodEce, r.id, { changes: undefined, title: "Hijack" }), "NOT_FOUND");
      await fail(svc.editRequest(db, stu("stuC3"), r.id, { title: "Mine" }), "FORBIDDEN");
      const edited = await svc.editRequest(db, hodCse, r.id, { title: "Corrected", periods: [1, 2], remark: "Fixed the periods" });
      expect(edited.payload).toMatchObject({ title: "Corrected", periods: [1, 2] });
      expect(edited.history[edited.history.length - 1]).toMatchObject({ action: "EDIT", actorUid: "hodCse", remark: "Fixed the periods" });
      const trail = await audit.listPermissionAudit(db, C, r.id);
      expect(trail.items[0]).toMatchObject({ action: "EDITED", actorUid: "hodCse", changes: { title: { from: "Original", to: "Corrected" }, periods: { from: "ALL", to: [1, 2] } } });
    });

    it("changes only text once approved - dates and periods stay as approved", async () => {
      const r = await svc.createStudentRequest(db, stu("stuC3"), input(classDay(-9), { title: "To approve" }));
      await svc.decide(db, hodCse, r.id, "APPROVE");
      await fail(svc.editRequest(db, hodCse, r.id, { periods: [3] }), "INVALID");
      expect((await svc.editRequest(db, hodCse, r.id, { description: "Clearer reason" })).payload.description).toBe("Clearer reason");
    });

    it("sends a request back: it cannot be decided or time out until the requester resubmits, and every step is in the trail", async () => {
      const r = await svc.createStudentRequest(db, stu("stuC2"), input(classDay(-12), { title: "Needs work" }));
      await fail(svc.returnForCorrection(db, hodCse, r.id, "  "), "INVALID");
      const back = await svc.returnForCorrection(db, hodCse, r.id, "Venue is missing");
      expect(back.payload.correction).toMatchObject({ status: "OPEN", remark: "Venue is missing" });
      expect(back.escalateAt).toBeNull();
      await fail(svc.decide(db, hodCse, r.id, "APPROVE"), "FORBIDDEN");
      await fail(svc.decide(db, principal, r.id, "APPROVE"), "FORBIDDEN");
      await fail(svc.resubmitRequest(db, hodCse, r.id, {}), "FORBIDDEN"); // only whoever raised it
      const again = await svc.resubmitRequest(db, stu("stuC2"), r.id, { venue: "IIT Madras" });
      expect(again.payload.correction?.status).toBe("RESOLVED");
      expect(again.payload.venue).toBe("IIT Madras");
      expect((await svc.decide(db, hodCse, r.id, "APPROVE")).status).toBe("APPROVED");
      const actions = (await audit.listPermissionAudit(db, C, r.id)).items.map((a) => a.action);
      expect(actions).toEqual(["RESUBMITTED", "RETURNED"]);
    });

    it("lets the HOD add documents for the student, tagged as on behalf, and the student sees them", async () => {
      const r = await svc.createStudentRequest(db, stu("stuC1"), input(classDay(-15), { title: "Docs" }));
      await fail(svc.addDocuments(db, hodCse, r.id, [{ url: "https://evil.example/x.pdf", name: "x" }]), "INVALID");
      const next = await svc.addDocuments(db, hodCse, r.id, [{ url: proofUrl("letter.pdf"), name: "Letter from organiser" }]);
      expect(next.payload.proof).toHaveLength(2);
      expect(next.payload.proof[1]).toMatchObject({ name: "Letter from organiser", uploadedBy: { uid: "hodCse", onBehalf: true } });
      expect((await svc.getRequest(db, stu("stuC1"), r.id)).payload.proof).toHaveLength(2);
      await fail(svc.addDocuments(db, hodCse, r.id, [{ url: proofUrl("letter.pdf"), name: "again" }]), "INVALID");
      expect((await audit.listPermissionAudit(db, C, r.id)).items[0].action).toBe("DOCUMENTS_ADDED");
    });
  });

  describe("the request's state decides which action is allowed", () => {
    const allowed = async (id: string, who: ActingUser, action: Parameters<typeof assertActionAllowed>[3]) => {
      try { await assertActionAllowed(db, who, id, action); return true; } catch (e) { expect((e as ApprovalError).status).toBe(409); return false; }
    };
    it("follows a request from pending, through send-back and approval, to revoked", async () => {
      const r = await svc.createStudentRequest(db, stu("stuC3"), input(classDay(-55), { title: "State guard" }));
      expect(await allowed(r.id, hodCse, "APPROVE")).toBe(true);
      expect(await allowed(r.id, hodCse, "EDIT")).toBe(true);
      for (const a of ["VERIFY_PROOF", "SUBMIT_PROOF", "REVOKE", "RESUBMIT"] as const) expect(await allowed(r.id, hodCse, a)).toBe(false);

      await svc.returnForCorrection(db, hodCse, r.id, "Add the venue");
      expect(await allowed(r.id, stu("stuC3"), "RESUBMIT")).toBe(true);
      for (const a of ["APPROVE", "REJECT", "RETURN_FOR_CORRECTION"] as const) expect(await allowed(r.id, hodCse, a)).toBe(false);

      await svc.resubmitRequest(db, stu("stuC3"), r.id, {});
      await svc.decide(db, hodCse, r.id, "APPROVE");
      expect(await allowed(r.id, hodCse, "REVOKE")).toBe(true);
      for (const a of ["APPROVE", "CANCEL", "RETURN_FOR_CORRECTION", "SUBMIT_PROOF"] as const) expect(await allowed(r.id, hodCse, a)).toBe(false);

      await svc.revokeRequest(db, hodCse, r.id, "Event cancelled", "REMOVE");
      for (const a of ["APPROVE", "REVOKE", "EDIT", "ADD_DOCUMENTS", "CANCEL"] as const) expect(await allowed(r.id, hodCse, a)).toBe(false);
    });
    it("answers someone who cannot see the request exactly as for a missing one", async () => {
      const r = await svc.createStudentRequest(db, stu("stuE1"), input(classDay(-61), { title: "Hidden" }));
      await svc.decide(db, hodEce, r.id, "APPROVE");
      await expect(assertActionAllowed(db, hodCse, r.id, "APPROVE")).rejects.toMatchObject({ status: 404 });
      await expect(assertActionAllowed(db, hodCse, "no-such-id", "APPROVE")).rejects.toMatchObject({ status: 404 });
    });
  });

  describe("revoking: keep or remove what was already recorded", () => {
    it("requires the choice once days have passed; KEEP leaves On Duty, and the choice is recorded with who and when", async () => {
      const day = classDay(2);
      await submittedSession("keepS", day, "c2");
      const r = await svc.createStudentRequest(db, stu("stuC2"), input(day, { title: "Keep" }));
      await svc.decide(db, hodCse, r.id, "APPROVE");
      expect(await entryOf("keepS", "c2")).toMatchObject({ status: "ON_DUTY" });
      await fail(svc.revokeRequest(db, hodCse, r.id, "Event cancelled"), "INVALID");
      // an over permission cannot be "kept" - there is nothing left to end
      await fail(svc.revokeRequest(db, hodCse, r.id, "Event cancelled", "KEEP"), "INVALID");
      const rev = await svc.revokeRequest(db, hodCse, r.id, "Event cancelled", "REMOVE");
      expect(rev.payload.revokedFrom).toMatchObject({ pastAttendance: "REMOVE", byUid: "hodCse", date: istDateKey() });
      expect(typeof rev.payload.revokedFrom?.at).toBe("string");
    });

    it("REMOVE gives the past day back: the mark returns to what it was, and no On Duty record is left", async () => {
      const day = classDay(3);
      await submittedSession("removeS", day, "c3");
      const r = await svc.createStudentRequest(db, stu("stuC3"), input(day, { title: "Remove" }));
      await svc.decide(db, hodCse, r.id, "APPROVE");
      expect(await entryOf("removeS", "c3")).toMatchObject({ status: "ON_DUTY" });
      const rev = await svc.revokeRequest(db, hodCse, r.id, "Never attended", "REMOVE");
      expect(rev.status).toBe("REVOKED");
      expect(rev.effectStatus).toBe("APPLIED");
      expect(await entryOf("removeS", "c3")).toMatchObject({ status: "ABSENT" });
      const day0 = (await col("onDutyDays").doc(day).get()).data()?.byStudent?.c3 ?? {};
      expect(Object.keys(day0).some((k) => k.includes(r.id))).toBe(false);
      const entry = (await audit.listPermissionAudit(db, C, r.id)).items[0];
      expect(entry).toMatchObject({ action: "REVOKED", actorUid: "hodCse", changes: { pastAttendance: { from: null, to: "REMOVE" } }, meta: { pastAttendance: "REMOVE" } });
    });

    it("a permission that is entirely in the future needs no choice", async () => {
      const r = await svc.createStudentRequest(db, stu("stuC1"), input(classDay(-20), { title: "Future" }));
      await svc.decide(db, hodCse, r.id, "APPROVE");
      expect((await svc.revokeRequest(db, hodCse, r.id, "Cancelled")).status).toBe("REVOKED");
    });
  });

  describe("the audit trail is append-only", () => {
    it("offers no way to change or delete an entry, and refuses to overwrite one", async () => {
      expect(Object.keys(audit).filter((k) => /update|delete|remove|set/i.test(k))).toEqual([]);
      const e = await audit.appendPermissionAudit(db, C, { requestId: "x", action: "EDITED", actorUid: "u", actorName: "U", actorRoles: [] });
      expect(e).not.toBeNull();
      await expect(col("permissionAudit").doc(e!.id).create({ tampered: true })).rejects.toThrow();
      expect((await col("permissionAudit").doc(e!.id).get()).data()).toMatchObject({ requestId: "x", action: "EDITED" });
    });
  });

  describe("the Permissions tab: each seat reads only its own students", () => {
    const ids = (p: { items: { id: string }[] }) => p.items.map((r) => r.id);

    it("oversight is department scoped; a mentor and a class incharge see only their own students", async () => {
      await col("sections").doc("sec-cse").set({ facultyInchargeUid: "ci1" }, { merge: true });
      const inc = user("ci1", ["PANEL_MEMBER"]);
      const c2 = await svc.createStudentRequest(db, stu("stuC2"), input(classDay(-34), { title: "Register c2" }));
      const e1 = await svc.createStudentRequest(db, stu("stuE1"), input(classDay(-34), { title: "Register e1" }));
      expect(ids(await reg.registerPage(db, hodCse, "OVERSIGHT", {}, { limit: 100 }))).not.toContain(e1.id);
      expect(ids(await reg.registerPage(db, inc, "INCHARGE", {}, { limit: 100 }))).toContain(c2.id);
      expect(ids(await reg.registerPage(db, inc, "INCHARGE", {}, { limit: 100 }))).not.toContain(e1.id);
      const mentees = await reg.registerPage(db, mentor, "MENTOR", {}, { limit: 100 });
      expect(mentees.items.length).toBeGreaterThan(0);
      expect(mentees.items.every((r) => r.payload.studentIds?.includes("c1"))).toBe(true);
    });

    it("searches and opens only students of the seat", async () => {
      expect((await reg.searchStudents(db, mentor, "MENTOR", "C")).length).toBe(0); // too short
      expect((await reg.searchStudents(db, mentor, "MENTOR", "Student")).map((s) => s.id)).toEqual(["c1"]);
      expect((await reg.searchStudents(db, hodCse, "OVERSIGHT", "e1")).length).toBe(0);
      expect((await reg.studentCard(db, mentor, "MENTOR", "c1")).rollNumber).toBe("C1");
      await fail(reg.studentCard(db, mentor, "MENTOR", "c2"), "NOT_FOUND");
      await fail(reg.studentCard(db, hodCse, "OVERSIGHT", "e1"), "NOT_FOUND");
      await fail(reg.registerPage(db, mentor, "OVERSIGHT", {}), "FORBIDDEN");
      await fail(reg.registerPage(db, mentor, "MENTOR", { studentId: "c2" }), "NOT_FOUND");
    });

    it("totals approved permissions only, per student", async () => {
      const before = await reg.registerSummary(db, hodEce, "OVERSIGHT", {});
      const r = await svc.createStudentRequest(db, stu("stuE1"), input(classDay(-38), { periods: [1, 2], title: "Counted" }));
      expect((await reg.registerSummary(db, hodEce, "OVERSIGHT", {})).requests).toBe(before.requests);
      await svc.decide(db, hodEce, r.id, "APPROVE");
      const after = await reg.registerSummary(db, hodEce, "OVERSIGHT", { studentId: "e1" });
      expect(after).toMatchObject({ requests: before.requests + 1, days: before.days + 1, periods: before.periods + 2, truncated: false });
      expect(after.students.map((s) => s.studentId)).toEqual(["e1"]);
    });
  });

  describe("Mentor and Specific Faculty approval levels", () => {
    const route = (chain: string[], limits?: object) =>
      ({ college: { routes: { STUDENT: { "*": chain } }, ...(limits ? { limits } : {}) }, departments: {} }) as never;

    it("routes to the student's mentor first, and only that mentor can decide the level", async () => {
      await svc.writeConfig(db, principal, route(["MENTOR", "HOD"]));
      const r = await svc.createStudentRequest(db, stu("stuC1"), input(classDay(-42), { title: "Via mentor" }));
      expect(r.chain).toEqual(["MENTOR", "HOD"]);
      expect(r.pendingKey).toBe("MENTOR|mentor1");
      expect((await svc.listInbox(db, mentor)).map((x) => x.id)).toContain(r.id);
      await fail(svc.decide(db, user("someone", ["PANEL_MEMBER"]), r.id, "APPROVE"), "FORBIDDEN");
      expect((await svc.decide(db, mentor, r.id, "APPROVE")).status).toBe("APPROVED"); // the first approval closes it; HOD is the escalation level
    });

    it("skips the mentor level for a student with no mentor", async () => {
      const r = await svc.createStudentRequest(db, stu("stuC2"), input(classDay(-42), { title: "No mentor" }));
      expect(r.chain).toEqual(["HOD"]);
    });

    it("needs a chosen active login for Specific Faculty, and that person decides", async () => {
      await fail(svc.writeConfig(db, principal, route(["DELEGATED_FACULTY"])), "INVALID");
      await fail(svc.writeConfig(db, principal, route(["DELEGATED_FACULTY"], { delegatedFaculty: { uid: "ghost", name: "Ghost" } })), "INVALID");
      await col("users").doc("fac9").set({ role: "PANEL_MEMBER", department: "CSE", isActive: true, name: "fac9" });
      await svc.writeConfig(db, principal, route(["DELEGATED_FACULTY"], { delegatedFaculty: { uid: "fac9", name: "fac9" } }));
      const r = await svc.createStudentRequest(db, stu("stuC2"), input(classDay(-46), { title: "Via fac9" }));
      expect(r.pendingKey).toBe("DELEGATED_FACULTY|fac9");
      expect((await svc.decide(db, user("fac9", ["PANEL_MEMBER"]), r.id, "APPROVE")).status).toBe("APPROVED");
    });
  });

  it("a mentor can see their mentee's request but cannot decide it", async () => {
    const mine = await svc.createStudentRequest(db, stu("stuC1"), input(classDay(-30), { title: "Mentee request" }));
    expect(mine.payload.mentorUids).toEqual(["mentor1"]);
    expect((await svc.getRequest(db, mentor, mine.id)).id).toBe(mine.id);
    await fail(svc.decide(db, mentor, mine.id, "APPROVE"), "FORBIDDEN");
  });
});
