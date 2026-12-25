import { beforeEach, describe, expect, it, vi } from "vitest";

// Rules a certificate request runs into AFTER the happy path: who may not act, what a second attempt hits,
// numbering, revoking, cancelling, and who may read a request. Runs on the in-memory Firestore in
// __testing__/memoryDb.ts (single-threaded - true parallel races belong in an emulator test).

vi.mock("@/lib/notify", () => ({ notify: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn(async () => true) }));
vi.mock("@/lib/notifications/workflowNotifications", () => ({
  emitWorkflowNotification: vi.fn(async () => undefined), resolveWorkflowNotifications: vi.fn(async () => undefined),
}));
vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));
vi.mock("@/lib/examResults/store", () => ({ loadResultRules: async () => ({ rules: { showSgpa: "ALWAYS", showCgpa: "ALWAYS", decimals: 2 } }) }));
vi.mock("@/lib/examResults/studentSittings", () => ({ loadPublishedSittings: async () => [] }));
const ROLE_HOLDERS: Record<string, string[]> = { HOD: ["u-hod"], PRINCIPAL: ["u-prin"], COLLEGE_OFFICE: ["u-office"] };
vi.mock("@/lib/roles/findUsersByRoles", () => ({ findUsersByRoles: async (_db: unknown, _c: string, roles: string[]) => roles.flatMap((r) => (ROLE_HOLDERS[r] ?? []).map((id) => ({ id }))) }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ departments: ["CSE"], ownDepartmentNames: ["CSE"], childDepartmentNames: [], managedDepartmentNames: [] }),
  canHodEditDepartment: (scope: { departments: string[] }, d: string) => scope.departments.includes(d),
}));

const { store, db, resetAuto } = await import("./__testing__/memoryDb");
const { installStarterCatalog, typesCol } = await import("./store");
const { submitConfigured, issueConfigured, readIssuedDocument, revokeIssued } = await import("./configured");
const { decide, returnRequest, resubmit, getRequest, cancel } = await import("./service");

const C = "c1";
const actor = (uid: string, role: string) => ({ uid, name: uid, collegeId: C, role });
const STUDENT = actor("u-stu", "STUDENT");
const STUDENT2 = actor("u-stu2", "STUDENT");
const HOD = actor("u-hod", "HOD");
const PRINCIPAL = actor("u-prin", "PRINCIPAL");
const OFFICE = actor("u-office", "COLLEGE_OFFICE");
const D = db as never;
const APP = "https://app.test";

const student = (uid: string, name: string, roll: string) => ({
  uid, name, rollNumber: roll, department: "CSE", year: 3, section: "A", status: "REGULAR", gender: "Male", fatherName: "Father", course: "B.Tech", mentorUid: "u-mentor",
});

beforeEach(async () => {
  store.clear(); resetAuto();
  store.set(`colleges/${C}`, { name: "Test College", address: "Bhimavaram" });
  store.set(`colleges/${C}/students/s1`, student("u-stu", "Ravi Kumar", "22A31A0501"));
  store.set(`colleges/${C}/students/s2`, student("u-stu2", "Sita Devi", "22A31A0502"));
  for (const u of ["u-hod", "u-prin", "u-office", "u-mentor"]) store.set(`colleges/${C}/users/${u}`, { name: u, isActive: true });
  await installStarterCatalog(D, C, "Principal");
  await typesCol(D, C).doc("bonafide").update({ isActive: true });
});

/** Bonafide, applied for, approved by the HOD and the Principal - waiting for the College Office to issue. */
async function readyToIssue(who = STUDENT) {
  const { request } = await submitConfigured(D, who, { typeId: "bonafide", purpose: "Passport" });
  await decide(D, HOD, request.id, "APPROVE");
  const approved = await decide(D, PRINCIPAL, request.id, "APPROVE");
  expect(approved.status).toBe("PENDING_ISSUANCE");
  return request.id;
}

describe("who may act on a step", () => {
  it("only the step's own approver can decide it, and a second decision on a finished step is refused", async () => {
    const { request } = await submitConfigured(D, STUDENT, { typeId: "bonafide", purpose: "Passport" });
    await expect(decide(D, actor("u-random", "HOD"), request.id, "APPROVE")).rejects.toThrow();
    await decide(D, HOD, request.id, "APPROVE");
    // The HOD's step is done - the same HOD deciding again is no longer the step's approver.
    await expect(decide(D, HOD, request.id, "APPROVE")).rejects.toThrow();
    expect((await getRequest(D, PRINCIPAL, request.id)).pendingRecipientUids).toEqual(["u-prin"]);
  });

  it("nobody can decide their own request, even when the step names them as the approver", async () => {
    // A step whose approver is the applicant themself (a named login), so only the own-request rule can stop it.
    store.set(`colleges/${C}/users/u-stu`, { name: "u-stu", isActive: true });
    await typesCol(D, C).doc("bonafide").update({
      flow: [{ id: "self", type: "SEQUENTIAL", label: "Self", recipient: { kind: "USER", uid: "u-stu" } }],
    });
    const { request } = await submitConfigured(D, STUDENT, { typeId: "bonafide", purpose: "Passport" });
    expect(request.pendingRecipientUids).toEqual(["u-stu"]);
    await expect(decide(D, STUDENT, request.id, "APPROVE")).rejects.toThrow(/can't decide/i);
    expect((await getRequest(D, STUDENT, request.id)).status).toBe("IN_PROGRESS");
  });

  it("rejecting needs remarks, and a rejected request cannot be decided or issued afterwards", async () => {
    const { request } = await submitConfigured(D, STUDENT, { typeId: "bonafide", purpose: "Passport" });
    await expect(decide(D, HOD, request.id, "REJECT")).rejects.toThrow(/remarks/i);
    const rejected = await decide(D, HOD, request.id, "REJECT", "Not eligible");
    expect(rejected.status).toBe("REJECTED");
    expect(rejected.pendingRecipientUids).toEqual([]);
    await expect(decide(D, PRINCIPAL, request.id, "APPROVE")).rejects.toThrow();
    await expect(issueConfigured(D, OFFICE, request.id, {}, APP)).rejects.toThrow();
  });

  it("an unknown or switched-off certificate cannot be applied for", async () => {
    await expect(submitConfigured(D, STUDENT, { typeId: "does-not-exist" })).rejects.toThrow(/isn't available/);
    await typesCol(D, C).doc("bonafide").update({ isActive: false });
    await expect(submitConfigured(D, STUDENT, { typeId: "bonafide", purpose: "Passport" })).rejects.toThrow(/isn't available/);
  });

  it("a login with no student record cannot apply", async () => {
    await expect(submitConfigured(D, actor("u-nobody", "STUDENT"), { typeId: "bonafide", purpose: "Passport" })).rejects.toThrow(/isn't linked/);
  });
});

describe("issuing", () => {
  it("is refused before every approval is in, and only for the named issuer", async () => {
    const { request } = await submitConfigured(D, STUDENT, { typeId: "bonafide", purpose: "Passport" });
    await expect(issueConfigured(D, OFFICE, request.id, {}, APP)).rejects.toThrow(/ready to issue/);
    await decide(D, HOD, request.id, "APPROVE");
    await decide(D, PRINCIPAL, request.id, "APPROVE");
    await expect(issueConfigured(D, actor("u-intruder", "COLLEGE_OFFICE"), request.id, {}, APP)).rejects.toThrow();
    await expect(issueConfigured(D, STUDENT, request.id, {}, APP)).rejects.toThrow();
    expect((await getRequest(D, STUDENT, request.id)).status).toBe("PENDING_ISSUANCE");
    expect(store.get(`colleges/${C}/issuedCertificates/${request.id}`)).toBeUndefined();
  });

  it("numbers run on without a repeat: the second student's certificate takes the next number", async () => {
    const first = await readyToIssue(STUDENT);
    const second = await readyToIssue(STUDENT2);
    const a = await issueConfigured(D, OFFICE, first, {}, APP);
    const b = await issueConfigured(D, OFFICE, second, {}, APP);
    const year = new Date().getFullYear();
    expect(a.certificateNumber).toBe(`BON/${year}/0001`);
    expect(b.certificateNumber).toBe(`BON/${year}/0002`);
    const codeA = store.get(`colleges/${C}/issuedCertificates/${first}`)!.verificationCode;
    const codeB = store.get(`colleges/${C}/issuedCertificates/${second}`)!.verificationCode;
    expect(codeA).not.toBe(codeB);
  });

  it("issuing the same request twice leaves one register entry and one number", async () => {
    const id = await readyToIssue();
    await issueConfigured(D, OFFICE, id, {}, APP);
    await expect(issueConfigured(D, OFFICE, id, {}, APP)).rejects.toThrow();
    const entries = [...store.keys()].filter((k) => k.startsWith(`colleges/${C}/issuedCertificates/`) && !k.includes("/files/"));
    expect(entries).toHaveLength(1);
    const next = await readyToIssue(STUDENT2);
    expect((await issueConfigured(D, OFFICE, next, {}, APP)).certificateNumber).toMatch(/\/0002$/);
  });
});

describe("returning and cancelling", () => {
  it("a student can cancel their own open request once; nobody else can; it can't be decided afterwards", async () => {
    const { request } = await submitConfigured(D, STUDENT, { typeId: "bonafide", purpose: "Passport" });
    await expect(cancel(D, STUDENT2, request.id)).rejects.toThrow();
    const cancelled = await cancel(D, STUDENT, request.id);
    expect(cancelled.status).toBe("CANCELLED");
    await expect(cancel(D, STUDENT, request.id)).rejects.toThrow();
    await expect(decide(D, HOD, request.id, "APPROVE")).rejects.toThrow();
  });

  it("a request cannot be cancelled once it has been issued", async () => {
    const id = await readyToIssue();
    await issueConfigured(D, OFFICE, id, {}, APP);
    await expect(cancel(D, STUDENT, id)).rejects.toThrow();
  });

  it("only the student can correct a returned request, and only while it is returned", async () => {
    const { request } = await submitConfigured(D, STUDENT, { typeId: "bonafide", purpose: "Passport" });
    await expect(resubmit(D, STUDENT, request.id, { purpose: "Passport" })).rejects.toThrow();
    await returnRequest(D, HOD, request.id, "Pick another purpose");
    await expect(resubmit(D, STUDENT2, request.id, { purpose: "Employment" })).rejects.toThrow();
    const back = await resubmit(D, STUDENT, request.id, { purpose: "Employment" });
    expect(back.status).toBe("IN_PROGRESS");
  });

  it("returning needs a reason, and an approver of another step cannot return it", async () => {
    const { request } = await submitConfigured(D, STUDENT, { typeId: "bonafide", purpose: "Passport" });
    await expect(returnRequest(D, HOD, request.id, "")).rejects.toThrow();
    await expect(returnRequest(D, PRINCIPAL, request.id, "Not my step")).rejects.toThrow();
  });
});

describe("revoking and reading", () => {
  it("revoking needs a reason, works once, and the register keeps the certificate marked", async () => {
    const id = await readyToIssue();
    await issueConfigured(D, OFFICE, id, {}, APP);
    await expect(revokeIssued(D, PRINCIPAL, id, "   ")).rejects.toThrow(/reason/i);
    const revoked = await revokeIssued(D, PRINCIPAL, id, "Wrong details");
    expect(revoked.revoked?.reason).toBe("Wrong details");
    await expect(revokeIssued(D, PRINCIPAL, id, "Again")).rejects.toThrow(/already revoked/i);
    expect(store.get(`colleges/${C}/issuedCertificates/${id}`)?.revoked).toMatchObject({ reason: "Wrong details" });
    // The student can still read their (revoked) copy.
    expect((await readIssuedDocument(D, STUDENT, id)).issued.revoked?.reason).toBe("Wrong details");
  });

  it("a long revoke reason is cut at 300 characters", async () => {
    const id = await readyToIssue();
    await issueConfigured(D, OFFICE, id, {}, APP);
    const revoked = await revokeIssued(D, PRINCIPAL, id, "x".repeat(500));
    expect(revoked.revoked?.reason).toHaveLength(300);
  });

  it("another student, another college and an unrelated staff login cannot read a request or its certificate", async () => {
    const id = await readyToIssue();
    await issueConfigured(D, OFFICE, id, {}, APP);
    await expect(getRequest(D, STUDENT2, id)).rejects.toThrow(/not found/i);
    await expect(getRequest(D, { ...STUDENT, collegeId: "other-college" }, id)).rejects.toThrow(/not found/i);
    await expect(readIssuedDocument(D, STUDENT2, id)).rejects.toThrow(/not found/i);
    await expect(readIssuedDocument(D, actor("u-lib", "LIBRARY"), id)).rejects.toThrow(/not found/i);
    // The student, the register roles and whoever issued it can.
    expect((await readIssuedDocument(D, STUDENT, id)).html).toContain("Ravi Kumar");
    expect((await readIssuedDocument(D, PRINCIPAL, id)).html).toContain("Ravi Kumar");
    expect((await readIssuedDocument(D, OFFICE, id)).html).toContain("Ravi Kumar");
  });
});
