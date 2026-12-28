import { beforeAll, describe, expect, it } from "vitest";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import type { Firestore } from "firebase-admin/firestore";
import { ApprovalError } from "@/lib/approvals";
import { istDateKey } from "@/lib/attendance/istTime";
import * as svc from "./service";
import type { ActingUser } from "./service";
import { savePermissionConfig } from "./configStore";
import { seatSpecs } from "./register";
import { searchAny } from "./paging";
import { shiftDate } from "./rules";
import { store } from "./wiring";

// Internal / external events and the faculty guide, on the Firestore EMULATOR (skipped without FIRESTORE_EMULATOR_HOST).

const RUN = !!process.env.FIRESTORE_EMULATOR_HOST;
const C = `event-${Date.now().toString(36)}`;
let db: Firestore;
const col = (name: string) => db.collection("colleges").doc(C).collection(name);
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const stu = user("stu1", ["STUDENT"]);
const hod = user("hod1", ["HOD"]);
const guide = user("fac1", ["PANEL_MEMBER"]);

// A different weekday per request, so two of them never clash.
let cursor = istDateKey();
const nextDay = () => { do cursor = shiftDate(cursor, 1); while ([0, 6].includes(new Date(`${cursor}T00:00:00Z`).getUTCDay())); return cursor; };
const file = () => ({ url: `https://firebasestorage.googleapis.com/v0/b/b/o/${encodeURIComponent(`student-permission-proofs/${C}/stu1/invite.pdf`)}?alt=media`, name: "Invite" });
const input = (extra: object = {}) => { const day = nextDay(); return { categoryId: "external-participation.hackathons", eventLocation: "INTERNAL", title: "Hackathon", description: "Finals", fromDate: day, toDate: day, periods: "ALL", proof: [], ...extra }; };
const fail = async (p: Promise<unknown>, code: string) => {
  try { await p; } catch (e) { expect(e).toBeInstanceOf(ApprovalError); expect((e as ApprovalError).code).toBe(code); return; }
  throw new Error(`expected ${code}`);
};

describe.skipIf(!RUN)("student permissions: event location and faculty guide (emulator)", () => {
  beforeAll(async () => {
    const app = getApps().find((a) => a.name === "event-int") ?? initializeApp({ projectId: "demo-fms" }, "event-int");
    db = getFirestore(app);
    await db.collection("colleges").doc(C).set({ name: "Test College" });
    await col("departments").doc("cse").set({ name: "CSE", hodUid: "hod1" });
    await col("users").doc("hod1").set({ role: "HOD", department: "CSE", departments: ["CSE"], isActive: true, name: "hod1" });
    await col("users").doc("fac1").set({ role: "PANEL_MEMBER", department: "CSE", isActive: true, name: "fac1" });
    await col("users").doc("gone").set({ role: "PANEL_MEMBER", department: "CSE", isActive: false, name: "gone" });
    await col("sections").doc("sec").set({ department: "CSE", name: "A", year: 3, courseId: "btech" });
    await col("students").doc("s1").set({ department: "CSE", section: "A", year: 3, courseId: "btech", rollNumber: "s1", name: "s1", status: "REGULAR", uid: "stu1" });
    await savePermissionConfig(db, C, { enabled: true, departments: {}, college: { limits: { proofRequired: true, maxDays: 15 } } }, "pri");
  }, 30000);

  it("an internal event needs no proof; an external one does", async () => {
    const r = await svc.createStudentRequest(db, stu, input());
    expect(r.payload.eventLocation).toBe("INTERNAL");
    expect(r.payload.proofLater).toBeFalsy();
    await fail(svc.createStudentRequest(db, stu, input({ eventLocation: "EXTERNAL" })), "INVALID");
  });

  it("skips proof-after-event for an internal event, even if the approver asks for it", async () => {
    await savePermissionConfig(db, C, { enabled: true, departments: {}, college: { limits: { proofLaterByType: { "external-participation": true }, maxDays: 15 } } }, "pri");
    const r = await svc.createStudentRequest(db, stu, input());
    expect(r.payload.proofLater).toBeFalsy();
    const done = await svc.decide(db, hod, r.id, "APPROVE", undefined, { proofLater: true });
    expect(done.payload.proofLater).toBeFalsy();
    expect(done.payload.proofOpen).toBeFalsy();
    await savePermissionConfig(db, C, { enabled: true, departments: {}, college: { limits: { proofRequired: true, maxDays: 15 } } }, "pri");
  });

  it("will not move a request to external while it has no document", async () => {
    const r = await svc.createStudentRequest(db, stu, input());
    await fail(svc.editRequest(db, hod, r.id, { eventLocation: "EXTERNAL" }), "INVALID");
    await svc.addDocuments(db, stu, r.id, [file()]);
    expect((await svc.editRequest(db, hod, r.id, { eventLocation: "EXTERNAL" })).payload.eventLocation).toBe("EXTERNAL");
  });

  it("the guide can open and list the request but not decide it", async () => {
    const r = await svc.createStudentRequest(db, stu, input({ guideUid: "fac1" }));
    expect(r.payload.guideName).toBe("fac1");
    expect((await svc.getRequest(db, guide, r.id)).id).toBe(r.id);
    const mine = await searchAny(store(db), C, await seatSpecs(db, guide, "FACULTY"));
    expect(mine.items.map((i) => i.id)).toContain(r.id);
    await fail(svc.decide(db, guide, r.id, "APPROVE"), "FORBIDDEN");
  });

  it("refuses a guide who is not an active faculty login", async () => {
    await fail(svc.createStudentRequest(db, stu, input({ guideUid: "gone" })), "INVALID");
    await fail(svc.createStudentRequest(db, stu, input({ guideUid: "nobody" })), "INVALID");
  });
});
