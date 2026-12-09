import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { VisitorPassError } from "./rules";
import { applyForPass, createWalkIn, decide, listFor, scan, saveLocationSettings, saveSettings, type Actor } from "./server";

// The whole visitor pass flow on the in-memory Firestore (real transactions): apply -> approve -> gate IN -> host
// MET -> gate OUT; no-approval issue; walk-ins; who may do what. The gate desk is a LOCATION login serving both
// colleges of campus L1 (c1, c2); a college of another campus (c3) is refused.

const C = "c1";
let fake: FakeFirestore;
const db = () => asFirestore(fake);
const actor = (uid: string, roles: string[], department: string | null = null, name = uid): Actor => ({ uid, name, roles, department, collegeId: C });
const faculty = actor("fac1", ["PANEL_MEMBER"], "CSE", "Faculty One");
const hod = actor("hod1", ["HOD"], "CSE", "HOD CSE");
const principal = actor("prin1", ["PRINCIPAL"], null, "The Principal");
const campus = [{ id: "c1", name: "College One", code: "CO" }, { id: "c2", name: "College Two", code: "CT" }];
const desk: Actor = { uid: "desk1", name: "Gate One", roles: ["VISITOR_PASS_ADMIN"], department: null, collegeId: "", locationId: "L1", deskColleges: campus };
const other = actor("fac2", ["PANEL_MEMBER"], "ECE", "Faculty Two");
const visitor = { name: "Ravi Kumar", mobile: "9876543210", purpose: "Project discussion", people: 2 };
const window = { validFrom: "2026-12-10", fromTime: "10:00", toTime: "16:00" };

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-10T05:00:00Z")); }); // 10:30 IST
afterAll(() => { vi.useRealTimers(); });

beforeEach(async () => {
  fake = new FakeFirestore({ latencyMs: 0 });
  const users = db().collection("colleges").doc(C).collection("users");
  await users.doc("fac1").set({ name: "Faculty One", role: "PANEL_MEMBER", department: "CSE", isActive: true });
  await users.doc("fac2").set({ name: "Faculty Two", role: "PANEL_MEMBER", department: "ECE", isActive: true });
  await users.doc("hod1").set({ name: "HOD CSE", role: "HOD", department: "CSE", isActive: true });
  await users.doc("prin1").set({ name: "The Principal", role: "PRINCIPAL", isActive: true });
  await users.doc("off1").set({ name: "Office Person", role: "COLLEGE_OFFICE", isActive: true });
  await users.doc("desk1").set({ name: "Gate One", role: "VISITOR_PASS_ADMIN", isActive: true });
  await db().collection("colleges").doc(C).collection("departments").doc("d1").set({ name: "CSE", hodUid: "hod1" });
  await db().collection("colleges").doc("c1").set({ name: "College One", code: "CO", locationId: "L1" });
  await db().collection("colleges").doc("c2").set({ name: "College Two", code: "CT", locationId: "L1" });
  await db().collection("colleges").doc("c3").set({ name: "Far College", code: "FC", locationId: "L2" });
  await db().collection("colleges").doc("c2").collection("users").doc("t1").set({ name: "Teacher Two", role: "PANEL_MEMBER", department: "MBA", isActive: true });
  await saveLocationSettings(db(), "L1", { uid: "adm", name: "Admin" }, { gates: ["Main Gate"], maxDays: 2 });
  await saveSettings(db(), C, actor("ca", ["COLLEGE_ADMIN"]), {});
});

const code = (p: { code: string | null }) => p.code!;

describe("staff pass with approval", () => {
  it("faculty -> HOD approves -> gate IN -> host MET -> gate OUT", async () => {
    const p = await applyForPass(db(), faculty, { visitor, ...window });
    expect(p.status).toBe("PENDING");
    expect(p.approval).toMatchObject({ stage: "HOD", approverUids: ["hod1"] });
    expect(p.code).toBeNull();
    expect((await listFor(db(), hod, "approvals")).map((x) => x.id)).toEqual([p.id]);

    await expect(decide(db(), other, p.id, "APPROVE", null)).rejects.toThrow(VisitorPassError);
    const ok = await decide(db(), hod, p.id, "APPROVE", null);
    expect(ok.status).toBe("APPROVED");
    expect(ok.passNumber).toBe("CO-VP-20261210-001");
    expect(ok.code).toMatch(/^[A-Z2-9]{20}$/);

    // The host can't let the visitor in; only the gate can.
    expect(await scan(db(), faculty, { raw: code(ok), step: "IN", gate: "Main Gate" })).toMatchObject({ status: 403 });
    const check = await scan(db(), desk, { raw: `https://x/visitor-pass/${code(ok)}`, check: true });
    expect(check).toMatchObject({ ok: true, step: "IN" });
    expect(await scan(db(), desk, { raw: code(ok), step: "IN", gate: "Main Gate", people: 3 })).toMatchObject({ ok: true });
    expect(await scan(db(), desk, { raw: code(ok), step: "IN", gate: "Main Gate" })).toMatchObject({ ok: false, verdict: "ALREADY_INSIDE" });

    // Someone else scanning is refused; the host marks MET.
    expect(await scan(db(), other, { raw: code(ok), step: "MET" })).toMatchObject({ status: 403 });
    expect(await scan(db(), faculty, { raw: code(ok) })).toMatchObject({ ok: true, step: "MET" });
    expect((await listFor(db(), desk, "inside")).map((x) => x.movement)).toEqual(["MET"]);

    const out = await scan(db(), desk, { raw: ok.passNumber!, gate: "Main Gate" });
    expect(out).toMatchObject({ ok: true, step: "OUT" });
    expect((await listFor(db(), desk, "inside")).length).toBe(0);
  });

  it("a rejection needs a reason; cancel only by the applicant and only before entering", async () => {
    const p = await applyForPass(db(), faculty, { visitor, ...window });
    await expect(decide(db(), hod, p.id, "REJECT", "")).rejects.toThrow(/reason/);
    await expect(decide(db(), hod, p.id, "CANCEL", null)).rejects.toThrow(VisitorPassError);
    expect((await decide(db(), faculty, p.id, "CANCEL", null)).status).toBe("CANCELLED");
  });

  it("a Principal's pass needs no approval and is issued at once", async () => {
    const p = await applyForPass(db(), principal, { visitor, ...window });
    expect(p).toMatchObject({ status: "APPROVED", passNumber: "CO-VP-20261210-001" });
  });

  it("the gate marks MET for the host only with a reason", async () => {
    const p = await applyForPass(db(), principal, { visitor, ...window });
    await scan(db(), desk, { raw: code(p), step: "IN", gate: "Main Gate" });
    await expect(scan(db(), desk, { raw: code(p), step: "MET" })).rejects.toThrow(/reason/);
    expect(await scan(db(), desk, { raw: code(p), step: "MET", override: "Host's phone not working" })).toMatchObject({ ok: true });
  });

  it("a pass outside its hours is refused at the gate", async () => {
    const p = await applyForPass(db(), principal, { visitor, validFrom: "2026-12-10", fromTime: "14:00", toTime: "16:00" });
    expect(await scan(db(), desk, { raw: code(p), step: "IN", gate: "Main Gate" })).toMatchObject({ ok: false, verdict: "NOT_YET" });
  });
});

describe("one desk for the campus", () => {
  it("lets in a walk-in for the second college; its pass number carries that college's code", async () => {
    const p = await createWalkIn(db(), desk, { visitor, host: { kind: "PERSON", uid: "t1" }, toTime: "15:00", gate: "Main Gate", collegeId: "c2" });
    expect(p).toMatchObject({ collegeId: "c2", passNumber: "CT-VP-20261210-001", hostUids: ["t1"] });
    expect((await listFor(db(), desk, "inside")).map((x) => x.collegeId)).toEqual(["c2"]);
    expect(await scan(db(), desk, { raw: p.passNumber!, gate: "Main Gate" })).toMatchObject({ ok: true, step: "OUT" });
  });
  it("refuses a college of another campus, and a pass of one", async () => {
    await expect(createWalkIn(db(), desk, { visitor, host: { kind: "PERSON", uid: "fac2" }, toTime: "15:00", gate: "Main Gate", collegeId: "c3" })).rejects.toThrow(/college/);
    const farDesk: Actor = { ...desk, uid: "desk9", locationId: "L2", deskColleges: [{ id: "c3", name: "Far College", code: "FC" }] };
    const p = await applyForPass(db(), principal, { visitor, ...window });
    expect(await scan(db(), farDesk, { raw: p.code!, check: true })).toMatchObject({ status: 409 });
  });
  it("the desk can't apply for or decide passes", async () => {
    await expect(applyForPass(db(), desk, { visitor, ...window })).rejects.toThrow(VisitorPassError);
  });
});

describe("walk-ins", () => {
  it("issued and let in at once, sent to an office: anyone holding it may scan MET", async () => {
    const p = await createWalkIn(db(), desk, { visitor, host: { kind: "OFFICE", role: "COLLEGE_OFFICE" }, toTime: "15:00", gate: "Main Gate", collegeId: "c1" });
    expect(p).toMatchObject({ kind: "WALK_IN", status: "APPROVED", movement: "ENTERED", hostUids: ["off1"] });
    expect(await scan(db(), actor("off1", ["COLLEGE_OFFICE"]), { raw: code(p) })).toMatchObject({ ok: true, step: "MET" });
  });
  it("a known faculty member as host; only the gate creates walk-ins", async () => {
    const p = await createWalkIn(db(), desk, { visitor, host: { kind: "PERSON", uid: "fac2" }, toTime: "15:00", gate: "Main Gate", collegeId: "c1" });
    expect(p.hostUids).toEqual(["fac2"]);
    await expect(createWalkIn(db(), faculty, { visitor, host: { kind: "PERSON", uid: "fac2" }, toTime: "15:00", gate: "Main Gate", collegeId: "c1" })).rejects.toThrow(VisitorPassError);
    await expect(createWalkIn(db(), desk, { visitor, host: { kind: "PERSON", uid: "fac2" }, toTime: "15:00", gate: "Back Gate", collegeId: "c1" })).rejects.toThrow(/gate/);
  });
  it("pass numbers run on per day", async () => {
    const a = await createWalkIn(db(), desk, { visitor, host: { kind: "PERSON", uid: "fac2" }, toTime: "15:00", gate: "Main Gate", collegeId: "c1" });
    const b = await createWalkIn(db(), desk, { visitor, host: { kind: "PERSON", uid: "fac2" }, toTime: "15:00", gate: "Main Gate", collegeId: "c1" });
    expect([a.passNumber, b.passNumber]).toEqual(["CO-VP-20261210-001", "CO-VP-20261210-002"]);
  });
});
