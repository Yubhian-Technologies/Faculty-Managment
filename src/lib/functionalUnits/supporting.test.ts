import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

// Supporting Staff in Functional Units: picking, approval by whoever owns the record, unit-head routing and release.

vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async (_db: unknown, _c: string, uid: string) => ({ names: uid === "hodCse" ? ["CSE"] : [] }),
  facultyManageableDepartmentNames: (s: { names: string[] }) => s.names,
}));
const sent: { to: string; title: string }[] = [];
vi.mock("@/lib/notify", () => ({
  notify: async (_db: unknown, _c: string, to: string, _t: string, title: string) => { sent.push({ to, title }); },
  batchNotify: async (_db: unknown, _c: string, to: string[], _t: string, title: string) => { for (const u of to) sent.push({ to: u, title }); },
  notifyRole: async (_db: unknown, _c: string, role: string, _t: string, title: string) => { sent.push({ to: `role:${role}`, title }); },
  getDepartmentHeadUids: async (_db: unknown, _c: string, dept: string) => (dept === "CSE" ? ["hodCse"] : []),
}));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn(async () => undefined) }));
vi.mock("@/lib/leave/adjustmentRequests", () => ({ notifyPendingApprover: vi.fn(async () => undefined) }));
vi.mock("@/lib/leave/permissionNotify", () => ({ notifyPermissionRequested: vi.fn(async () => undefined) }));

import { adminActor, createUnit, decideRequest, membershipOf, peopleOptions, requestPerson, searchPeopleListed, staffActor, type Actor } from "./server";
import { releaseUnitRoutes, resolveUnitRoute } from "./leaveRoute";
import { unitRoster } from "./roster";
import { resolveLeaveTarget } from "@/lib/leave/leaveTarget";

let fake: FakeFirestore;
let db: FirebaseFirestore.Firestore;
let admin: Actor;
const staff = (uid: string, role: string) => staffActor(db, { uid, role, roles: [role], collegeId: "VWU" });
const data = async (path: string) => (await db.doc(path).get()).data() as Record<string, unknown>;

beforeEach(async () => {
  sent.length = 0;
  fake = new FakeFirestore();
  db = asFirestore(fake);
  fake.seed("locations/L/locationUsers/ADM", { name: "Campus Admin" });
  fake.seed("colleges/VWU", { name: "VWU", code: "VWU", locationId: "L" });
  fake.seed("colleges/VWU/departments/d1", { name: "CSE", isActive: true });
  fake.seed("colleges/VWU/settings/officeUnits", { units: ["VDL Lab"] });
  for (const [uid, name, dept, group] of [
    ["uLab", "Mr. Maneeth", "VDL Lab", "COLLEGE"], ["uTech", "Ravi", "CSE", "DEPT"], ["uOther", "Sita", "VDL Lab", "COLLEGE"],
  ] as const) {
    fake.seed(`colleges/VWU/supportingStaff/s-${uid}`, { legalName: name, department: dept, staffGroup: group, userUid: uid, status: "ACTIVE", designation: "LAB_ASSISTANT", mobileNo: "9876543210" });
    fake.seed(`colleges/VWU/users/${uid}`, { name, role: "COLLEGE_STAFF", department: dept });
  }
  fake.seed("colleges/VWU/supportingStaff/s-left", { legalName: "Gone", department: "VDL Lab", userUid: "uGone", status: "RESIGNED" });
  fake.seed("colleges/VWU/users/hodCse", { name: "HOD CSE", role: "HOD" });
  fake.seed("colleges/VWU/users/pr", { name: "Principal", role: "PRINCIPAL" });
  admin = await adminActor(db, { uid: "ADM", locationId: "L" });
});

const request = async (unitId: string, uid: string, purpose = "MEMBER") =>
  requestPerson(db, admin, unitId, { purpose, kind: "SUPPORTING", collegeId: "VWU", recordId: `s-${uid}` });

/** A unit whose head is the supporting staff member uLab (approved by the Principal). */
async function unitWithHead() {
  const unit = await createUnit(db, admin, { name: "Admission Hub" });
  const req = await request(unit.id, "uLab", "HEAD");
  await decideRequest(db, await staff("pr", "PRINCIPAL"), req.id, { action: "APPROVE" });
  return unit;
}

describe("supporting staff in functional units", () => {
  it("the picker lists office units and finds staff by any part of the name", async () => {
    const options = await peopleOptions(db, admin, "SUPPORTING");
    expect(options.colleges[0].departments).toEqual(expect.arrayContaining(["CSE", "Library", "VDL Lab"]));
    expect((await peopleOptions(db, admin)).colleges[0].departments).toEqual(["CSE"]);
    const listed = await searchPeopleListed(db, admin, { kind: "SUPPORTING", collegeId: "VWU", department: "VDL Lab" });
    expect(listed.people.map((p) => p.name)).toEqual(["Mr. Maneeth", "Sita"]);
    const found = await searchPeopleListed(db, admin, { kind: "SUPPORTING", q: "maneeth" });
    expect(found.people.map((p) => [p.kind, p.uid])).toEqual([["SUPPORTING", "uLab"]]);
  });

  it("office staff go to the Principal / VP only; a supporting staff head is stored as such", async () => {
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    const req = await request(unit.id, "uLab", "HEAD");
    expect(req.status).toBe("PENDING_PRINCIPAL");
    expect(sent.map((n) => n.to)).toEqual(expect.arrayContaining(["role:PRINCIPAL", "role:VICE_PRINCIPAL"]));
    await expect(decideRequest(db, await staff("hodCse", "HOD"), req.id, { action: "APPROVE" })).rejects.toThrow(/access/);
    expect((await decideRequest(db, await staff("pr", "PRINCIPAL"), req.id, { action: "APPROVE" })).status).toBe("APPROVED");
    expect((await data(`locations/L/functionalUnits/${unit.id}`)).head).toMatchObject({ kind: "SUPPORTING", uid: "uLab", facultyId: "s-uLab" });
    expect((await membershipOf(db, "VWU", "uLab"))?.active).toMatchObject({ role: "HEAD" });
  });

  it("department staff go to their HOD, then the Principal / VP", async () => {
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    const req = await request(unit.id, "uTech");
    expect(req.status).toBe("PENDING_HOD");
    const afterHod = await decideRequest(db, await staff("hodCse", "HOD"), req.id, { action: "APPROVE" });
    expect(afterHod.status).toBe("PENDING_PRINCIPAL");
    await decideRequest(db, await staff("pr", "PRINCIPAL"), req.id, { action: "APPROVE" });
    expect((await membershipOf(db, "VWU", "uTech"))?.active).toMatchObject({ role: "MEMBER", memberId: `${unit.id}__VWU__SS_s-uTech` });
  });

  it("a member's leave goes to the unit head, also with no academic department, and returns to the Principal on removal", async () => {
    const unit = await unitWithHead();
    const req = await request(unit.id, "uOther");
    await decideRequest(db, await staff("pr", "PRINCIPAL"), req.id, { action: "APPROVE" });

    const target = await resolveLeaveTarget(db, "VWU", {
      uid: "uOther", routing: undefined, heldRoles: ["COLLEGE_STAFF"], fallbackRole: "COLLEGE_STAFF",
      department: "VDL Lab", leaveType: null, totalDays: 1, year: 2027,
    });
    expect(target.stages).toEqual(["HOD"]);
    expect(target.unitRoute).toMatchObject({ unitId: unit.id, headUid: "uLab" });

    // A college that routes Supporting Staff to the Principal keeps that.
    const toPrincipal = await resolveLeaveTarget(db, "VWU", {
      uid: "uOther", routing: { COLLEGE_STAFF: "PRINCIPAL" }, heldRoles: ["COLLEGE_STAFF"], fallbackRole: "COLLEGE_STAFF",
      department: "VDL Lab", leaveType: null, totalDays: 1, year: 2027,
    });
    expect(toPrincipal).toEqual({ stages: ["PRINCIPAL"], unitRoute: null });

    const roster = await unitRoster(db, await staff("uLab", "COLLEGE_STAFF"), unit.id);
    expect(roster.rows.map((r) => [r.person.kind, r.person.name, r.designation, r.mobile, r.today?.status]))
      .toEqual([["SUPPORTING", "Sita", "Lab Assistant", "9876543210", "NOT_CHECKED_IN"]]);

    fake.seed("colleges/VWU/leaveRequests/r1", { uid: "uOther", department: "VDL Lab", status: "PENDING_HOD", unitRoute: target.unitRoute });
    fake.seed("colleges/VWU/permissionRequests/p1", { uid: "uOther", department: "VDL Lab", status: "PENDING_HOD", unitRoute: target.unitRoute });
    expect(await releaseUnitRoutes(db, { collegeId: "VWU", uid: "uOther" })).toBe(2);
    expect(await data("colleges/VWU/leaveRequests/r1")).toMatchObject({ status: "PENDING_PRINCIPAL" });
    expect(await data("colleges/VWU/permissionRequests/p1")).toMatchObject({ status: "PENDING_PRINCIPAL", pendingKey: "PRINCIPAL|*" });
  });

  it("the head's own requests keep the college's routing, and an office unit head comes before the unit head", async () => {
    const unit = await unitWithHead();
    expect(await resolveUnitRoute(db, "VWU", "uLab")).toBeNull();
    const req = await request(unit.id, "uOther");
    await decideRequest(db, await staff("pr", "PRINCIPAL"), req.id, { action: "APPROVE" });
    fake.seed("colleges/VWU/settings/officeUnitConfig", { units: { "VDL Lab": { headUid: "uTech" } } });
    const target = await resolveLeaveTarget(db, "VWU", {
      uid: "uOther", routing: undefined, heldRoles: ["COLLEGE_STAFF"], fallbackRole: "COLLEGE_STAFF",
      department: "VDL Lab", leaveType: null, totalDays: 1, year: 2027,
    });
    expect(target.unitRoute).toMatchObject({ office: "UNIT_HEAD", headUid: "uTech" });
  });
});
