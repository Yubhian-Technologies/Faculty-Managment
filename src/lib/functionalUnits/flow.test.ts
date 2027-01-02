import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

// HOD scope: uid -> own departments. A student's HOD is the HOD of their section's department.
const hodOf: Record<string, string[]> = {};
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async (_db: unknown, _c: string, uid: string) => ({ ownDepartmentNames: hodOf[uid] ?? [], childDepartmentNames: [] }),
  facultyManageableDepartmentNames: (s: { ownDepartmentNames: string[]; childDepartmentNames: string[] }) => [...s.ownDepartmentNames, ...s.childDepartmentNames],
}));
vi.mock("@/lib/studentPermissions/directory", () => ({
  ownershipOf: async (_db: unknown, _c: string, s: { department: string }) => ({ department: s.department }),
}));
vi.mock("@/lib/departments/yearOwnership", () => ({
  loadYearRules: async () => ({ departments: [], catalogOf: () => undefined }),
  yearOwnerOf: (_r: unknown, department: string) => department,
  hodOwnsItem: (scope: { ownDepartmentNames: string[] }, _r: unknown, req: { scope: string }) => scope.ownDepartmentNames.includes(req.scope),
}));
const sent: { collegeId: string; to: string; title: string }[] = [];
vi.mock("@/lib/notify", () => ({
  notify: async (_db: unknown, collegeId: string, to: string, _t: string, title: string) => { sent.push({ collegeId, to, title }); },
  batchNotify: async (_db: unknown, collegeId: string, to: string[], _t: string, title: string) => { for (const u of to) sent.push({ collegeId, to: u, title }); },
  notifyRole: async (_db: unknown, collegeId: string, role: string, _t: string, title: string) => { sent.push({ collegeId, to: `role:${role}`, title }); },
  getDepartmentHeadUids: async (_db: unknown, _c: string, dept: string) => Object.entries(hodOf).filter(([, d]) => d.includes(dept)).map(([u]) => u),
}));

import {
  adminActor, cancelRequest, peopleOptions, searchPeople, collegeView, createUnit, decideRequest, listUnits, membershipOf, removeHead, removeMember, requestPerson,
  staffActor, unitView, updateUnit, searchPeopleListed, type Actor,
} from "./server";
import { endMemberships } from "./endMembership";
import type { UnitMemberRequest } from "@/types/functionalUnit";
import { todayStatusOf, unitRoster } from "./roster";

let fake: FakeFirestore;
let db: FirebaseFirestore.Firestore;
let admin: Actor;

const staff = (uid: string, collegeId: string, ...roles: string[]) => staffActor(db, { uid, role: roles[0], roles, collegeId });

function seedWorld() {
  fake = new FakeFirestore();
  db = asFirestore(fake);
  fake.seed("locations/L/locationUsers/ADM", { name: "Campus Admin" });
  fake.seed("colleges/VWU", { name: "VWU", code: "VWU", locationId: "L" });
  fake.seed("colleges/VIT", { name: "VIT", code: "VIT", locationId: "L" });
  fake.seed("colleges/OTHER", { name: "Other", code: "OT", locationId: "L2" });
  for (const [c, uid, name, dept, emp] of [
    ["VWU", "uRavi", "RAVI", "CSE", "E1"], ["VIT", "uSita", "SITA", "ECE", "E2"], ["VWU", "uKiran", "KIRAN", "CSE", "E3"],
  ] as const) {
    fake.seed(`colleges/${c}/facultyMembers/f-${uid}`, { legalName: name, department: dept, employeeId: emp, userUid: uid, status: "ACTIVE" });
    fake.seed(`colleges/${c}/users/${uid}`, { name, role: "PANEL_MEMBER" });
  }
  fake.seed("colleges/VIT/facultyMembers/f-gone", { legalName: "GONE", department: "ECE", employeeId: "E9", userUid: "uGone", status: "RESIGNED" });
  fake.seed("colleges/VWU/students/st1", { name: "Anil", department: "CSE", year: 2, section: "A", rollNumber: "26BV1A0501", rollNumberUpper: "26BV1A0501", status: "REGULAR" });
  fake.seed("colleges/VWU/users/hodCse", { name: "HOD CSE", role: "HOD" });
  fake.seed("colleges/VIT/users/hodEce", { name: "HOD ECE", role: "HOD" });
  fake.seed("colleges/VIT/users/prVit", { name: "Principal VIT", role: "PRINCIPAL" });
  fake.seed("colleges/VWU/users/prVwu", { name: "Principal VWU", role: "PRINCIPAL" });
  hodOf.hodCse = ["CSE"];
  hodOf.hodEce = ["ECE"];
}

async function approveFaculty(req: UnitMemberRequest, hod: Actor, principal: Actor) {
  const a = await decideRequest(db, hod, req.id, { action: "APPROVE" });
  expect(a.status).toBe("PENDING_PRINCIPAL");
  const b = await decideRequest(db, principal, req.id, { action: "APPROVE" });
  expect(b.status).toBe("APPROVED");
}

beforeEach(async () => {
  sent.length = 0;
  seedWorld();
  admin = await adminActor(db, { uid: "ADM", locationId: "L" });
});

describe("functional units: the whole flow", () => {
  it("Administration creates a unit and names a head from another college; HOD then Principal approve", async () => {
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    expect(unit.code).toBe("AH");
    const req = await requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VIT", recordId: "f-uSita" });
    expect(req.collegeId).toBe("VIT");
    expect(req.status).toBe("PENDING_HOD");
    expect(sent.some((n) => n.to === "hodEce")).toBe(true);

    // The wrong HOD, or the HOD of the other college, can't decide it.
    await expect(decideRequest(db, await staff("hodCse", "VWU", "HOD"), req.id, { action: "APPROVE" })).rejects.toThrow(/not found|access/);
    // The Principal can't be skipped by the HOD at the second stage.
    const hod = await staff("hodEce", "VIT", "HOD");
    await decideRequest(db, hod, req.id, { action: "APPROVE" });
    await expect(decideRequest(db, hod, req.id, { action: "APPROVE" })).rejects.toThrow(/access/);
    expect(sent.some((n) => n.to === "role:PRINCIPAL" && n.collegeId === "VIT")).toBe(true);
    await decideRequest(db, await staff("prVit", "VIT", "PRINCIPAL"), req.id, { action: "APPROVE" });

    const head = await staff("uSita", "VIT", "PANEL_MEMBER");
    const mine = await listUnits(db, head);
    expect(mine.map((u) => u.name)).toEqual(["Admission Hub"]);
    expect(mine[0].head?.name).toBe("SITA");
    expect((await membershipOf(db, "VIT", "uSita"))?.active?.role).toBe("HEAD");
  });

  it("the head adds a faculty member of another college; one unit per person; HOD sees it", async () => {
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    const hr = await requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VIT", recordId: "f-uSita" });
    await approveFaculty(hr, await staff("hodEce", "VIT", "HOD"), await staff("prVit", "VIT", "PRINCIPAL"));
    const head = await staff("uSita", "VIT", "PANEL_MEMBER");

    const mr = await requestPerson(db, head, unit.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" });
    // A second unit can't ask for Ravi while this waits.
    const tech = await createUnit(db, admin, { name: "Vishnu Tech Hub" });
    await expect(requestPerson(db, admin, tech.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" })).rejects.toThrow(/waiting for Admission Hub/);

    // HOD CSE's inbox shows it; the Principal's too.
    const hodView = await collegeView(db, await staff("hodCse", "VWU", "HOD"));
    expect(hodView.requests.map((r) => [r.person.name, r.canDecide])).toEqual([["RAVI", true]]);
    await approveFaculty(mr, await staff("hodCse", "VWU", "HOD"), await staff("prVwu", "VWU", "PRINCIPAL"));

    const view = await unitView(db, head, unit.id);
    expect(view.members.map((m) => [m.person.name, m.person.collegeName])).toEqual([["RAVI", "VWU"]]);
    expect(view.requests).toEqual([]);
    await expect(requestPerson(db, admin, tech.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" })).rejects.toThrow(/member of Admission Hub/);
    expect((await collegeView(db, await staff("hodCse", "VWU", "HOD"))).members.map((m) => m.person.name)).toEqual(["RAVI"]);

    // Removed: free to join elsewhere; the HOD is told.
    await removeMember(db, head, unit.id, view.members[0].id);
    expect(await membershipOf(db, "VWU", "uRavi")).toBeNull();
    expect(sent.some((n) => n.to === "hodCse" && n.title === "Removed from a Functional Unit")).toBe(true);
    await expect(requestPerson(db, admin, tech.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" })).resolves.toBeTruthy();
  });

  it("a sub-unit takes students after their HOD approves (no Principal step)", async () => {
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    const hr = await requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VIT", recordId: "f-uSita" });
    await approveFaculty(hr, await staff("hodEce", "VIT", "HOD"), await staff("prVit", "VIT", "PRINCIPAL"));
    const head = await staff("uSita", "VIT", "PANEL_MEMBER");

    await expect(requestPerson(db, head, unit.id, { kind: "STUDENT", collegeId: "VWU", recordId: "st1" })).rejects.toThrow(/sub-unit only/);
    const sub = await createUnit(db, head, { name: "Outreach", parentId: unit.id });
    expect(sub.parentId).toBe(unit.id);
    await expect(createUnit(db, head, { name: "Deeper", parentId: sub.id })).rejects.toThrow(/can't have sub-units/);
    await expect(createUnit(db, head, { name: "Top" })).rejects.toThrow(/Administration/);

    const sr = await requestPerson(db, head, sub.id, { kind: "STUDENT", collegeId: "VWU", recordId: "st1" });
    const done = await decideRequest(db, await staff("hodCse", "VWU", "HOD"), sr.id, { action: "APPROVE" });
    expect(done.status).toBe("APPROVED");
    expect((await membershipOf(db, "VWU", "S_st1"))?.active?.unitId).toBe(sub.id);
    expect((await unitView(db, head, sub.id)).members.map((m) => m.person.rollNumber)).toEqual(["26BV1A0501"]);
  });

  it("the parent's head names a sub-unit head from the unit's members (they move down)", async () => {
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    await approveFaculty(await requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VIT", recordId: "f-uSita" }), await staff("hodEce", "VIT", "HOD"), await staff("prVit", "VIT", "PRINCIPAL"));
    const head = await staff("uSita", "VIT", "PANEL_MEMBER");
    await approveFaculty(await requestPerson(db, head, unit.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" }), await staff("hodCse", "VWU", "HOD"), await staff("prVwu", "VWU", "PRINCIPAL"));
    const sub = await createUnit(db, head, { name: "Outreach", parentId: unit.id });

    const ravi = await staff("uRavi", "VWU", "PANEL_MEMBER");
    await expect(requestPerson(db, ravi, sub.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VWU", recordId: "f-uKiran" })).rejects.toThrow(/access/);
    const r = await requestPerson(db, head, sub.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" });
    await approveFaculty(r, await staff("hodCse", "VWU", "HOD"), await staff("prVwu", "VWU", "PRINCIPAL"));
    expect((await unitView(db, head, unit.id)).members).toEqual([]);
    expect((await membershipOf(db, "VWU", "uRavi"))?.active).toMatchObject({ unitId: sub.id, role: "HEAD" });
    expect((await listUnits(db, ravi)).map((u) => u.name)).toEqual(["Outreach"]);

    // Ravi now manages the sub-unit, but not the parent.
    await expect(unitView(db, ravi, unit.id)).rejects.toThrow(/access/);
    await removeHead(db, head, sub.id);
    expect(await membershipOf(db, "VWU", "uRavi")).toBeNull();
  });

  it("a reject needs a reason and frees the person; the unit side may cancel", async () => {
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    const r = await requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" });
    const hod = await staff("hodCse", "VWU", "HOD");
    await expect(decideRequest(db, hod, r.id, { action: "REJECT" })).rejects.toThrow(/reason/);
    await decideRequest(db, hod, r.id, { action: "REJECT", remarks: "Needed for labs" });
    expect(await membershipOf(db, "VWU", "uRavi")).toBeNull();
    expect((await unitView(db, admin, unit.id)).unit.pendingHead).toBeNull();

    const r2 = await requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VWU", recordId: "f-uKiran" });
    await expect(requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" })).rejects.toThrow(/already waiting/);
    await cancelRequest(db, admin, "VWU", r2.id);
    expect(await membershipOf(db, "VWU", "uKiran")).toBeNull();
    await expect(decideRequest(db, hod, r2.id, { action: "APPROVE" })).rejects.toThrow();
  });

  it("refuses exited faculty, people of another campus, and closing a unit that still has people", async () => {
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    await expect(requestPerson(db, admin, unit.id, { kind: "FACULTY", collegeId: "VIT", recordId: "f-gone" })).rejects.toThrow(/resigned/);
    await expect(requestPerson(db, admin, unit.id, { kind: "FACULTY", collegeId: "OTHER", recordId: "x" })).rejects.toThrow(/not on this campus/);
    await requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" });
    await expect(updateUnit(db, admin, unit.id, { active: false })).rejects.toThrow(/head/);
    await expect(createUnit(db, admin, { name: "Another", code: "AH" })).rejects.toThrow(/already used/);
  });

  it("only the Administration sets a top unit's timings and location", async () => {
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    const saved = await updateUnit(db, admin, unit.id, {
      timings: { startTime: "09:30", graceMinutes: 10, endTime: "17:00" },
      campusLocation: { shape: "circle", latitude: 16.5, longitude: 81.5, radiusMeters: 150 }, expectedVersion: 1,
    });
    expect(saved.timings).toEqual({ startTime: "09:30", graceMinutes: 10, endTime: "17:00" });
    await expect(updateUnit(db, admin, unit.id, { name: "X", expectedVersion: 1 })).rejects.toThrow(/changed/);
    await approveFaculty(await requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VIT", recordId: "f-uSita" }), await staff("hodEce", "VIT", "HOD"), await staff("prVit", "VIT", "PRINCIPAL"));
    await expect(updateUnit(db, await staff("uSita", "VIT", "PANEL_MEMBER"), unit.id, { timings: null })).rejects.toThrow(/Administration/);
  });

  it("the picker filters by college, department, year and section, and text narrows the list", async () => {
    fake.seed("colleges/VWU/departments/d1", { name: "CSE" });
    fake.seed("colleges/VWU/departments/d2", { name: "OLD", isActive: false });
    fake.seed("colleges/VWU/students/st2", { name: "Bala", department: "BASIC SCIENCE", secondaryDepartment: "CSE", year: 1, section: "B", rollNumber: "26BV1A0502", status: "REGULAR" });
    fake.seed("colleges/VWU/students/st3", { name: "Chitra", department: "CSE", year: 2, section: "A", rollNumber: "26BV1A0503", status: "DISCONTINUED" });
    const opts = await peopleOptions(db, admin);
    expect(opts.colleges.find((c) => c.id === "VWU")?.departments).toEqual(["CSE"]);
    expect(opts.colleges.map((c) => c.id)).not.toContain("OTHER");

    const cse = await searchPeople(db, admin, { kind: "FACULTY", collegeId: "VWU", department: "CSE" });
    expect(cse.map((p) => p.name)).toEqual(["KIRAN", "RAVI"]);
    expect((await searchPeople(db, admin, { kind: "FACULTY", collegeId: "VWU", department: "CSE", q: "e3" })).map((p) => p.name)).toEqual(["KIRAN"]);
    expect((await searchPeople(db, admin, { kind: "STUDENT", collegeId: "VWU", department: "CSE" })).map((p) => p.name)).toEqual(["Anil", "Bala"]);
    expect((await searchPeople(db, admin, { kind: "STUDENT", collegeId: "VWU", department: "CSE", year: "1", section: "b" })).map((p) => p.name)).toEqual(["Bala"]);
    expect((await searchPeople(db, admin, { kind: "FACULTY", q: "SITA" })).map((p) => p.name)).toEqual(["SITA"]);
    await expect(searchPeople(db, admin, { kind: "FACULTY", collegeId: "OTHER", department: "CSE" })).rejects.toThrow(/not on this campus/);
  });

  it("the workspace roster: the main head sees sub-units and their heads, a sub-unit head only theirs, with today's attendance", async () => {
    const vwuPr = await staff("prVwu", "VWU", "PRINCIPAL");
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    await approveFaculty(await requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VIT", recordId: "f-uSita" }), await staff("hodEce", "VIT", "HOD"), await staff("prVit", "VIT", "PRINCIPAL"));
    const main = await staff("uSita", "VIT", "PANEL_MEMBER");
    await approveFaculty(await requestPerson(db, main, unit.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" }), await staff("hodCse", "VWU", "HOD"), vwuPr);
    const sub = await createUnit(db, main, { name: "Outreach", parentId: unit.id });
    await approveFaculty(await requestPerson(db, main, sub.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VWU", recordId: "f-uKiran" }), await staff("hodCse", "VWU", "HOD"), vwuPr);
    const subHead = await staff("uKiran", "VWU", "PANEL_MEMBER");
    await decideRequest(db, await staff("hodCse", "VWU", "HOD"), (await requestPerson(db, subHead, sub.id, { kind: "STUDENT", collegeId: "VWU", recordId: "st1" })).id, { action: "APPROVE" });
    fake.seed("colleges/VWU/facultyMembers/f-uRavi", { legalName: "RAVI", department: "CSE", employeeId: "E1", userUid: "uRavi", status: "ACTIVE", designation: "Assistant Professor", mobileNo: "9876543210" });
    const now = new Date("2026-12-23T06:00:00Z");
    fake.seed("colleges/VWU/attendanceRecords/uRavi_2026-12-23", { status: "PRESENT", checkIn: "09:20", lateAfter: "09:05" });

    const r = await unitRoster(db, main, unit.id, now);
    expect(r.viewerRole).toBe("MAIN");
    expect(r.units.map((u) => u.name)).toEqual(["Admission Hub", "Outreach"]);
    expect(r.rows.map((x) => [x.person.name, x.role, x.unitName])).toEqual([["RAVI", "MEMBER", "Admission Hub"], ["KIRAN", "HEAD", "Outreach"], ["Anil", "MEMBER", "Outreach"]]);
    const ravi = r.rows[0];
    expect([ravi.designation, ravi.mobile, ravi.today]).toEqual(["Assistant Professor", "9876543210", { status: "LATE", checkIn: "09:20" }]);
    expect(r.rows[1].today).toEqual({ status: "NOT_CHECKED_IN" });
    expect(r.rows[2].today).toBeUndefined();

    const s = await unitRoster(db, subHead, sub.id, now);
    expect(s.viewerRole).toBe("SUB");
    expect(s.rows.map((x) => x.person.name)).toEqual(["Anil"]);
    await expect(unitRoster(db, subHead, unit.id, now)).rejects.toThrow(/access/);
    await expect(unitRoster(db, await staff("uRavi", "VWU", "PANEL_MEMBER"), unit.id, now)).rejects.toThrow(/access/);
    expect((await unitRoster(db, admin, unit.id, now)).rows.map((x) => x.person.name)).toEqual(["SITA", "RAVI", "KIRAN", "Anil"]);
  });

  it("today's status from the attendance record", () => {
    expect(todayStatusOf(null)).toEqual({ status: "NOT_CHECKED_IN" });
    expect(todayStatusOf({ status: "PRESENT", checkIn: "09:00" })).toEqual({ status: "PRESENT", checkIn: "09:00" });
    expect(todayStatusOf({ status: "ON_LEAVE" })).toEqual({ status: "ON_LEAVE" });
    expect(todayStatusOf({ status: "SOMETHING" })).toEqual({ status: "NOT_CHECKED_IN" });
  });

  it("the day carries the HOD Daily Attendance details: how they checked in, notes and reasons", () => {
    expect(todayStatusOf({
      status: "PRESENT", checkIn: "09:40", checkOut: "15:00", lateAfter: "09:10", checkInVerified: true, checkOutVerified: true,
      checkInProof: { method: "PASSKEY", deviceLabel: "Pixel 8" }, lateReason: "Bus late", earlyCheckOut: { reason: "Hospital" }, remarks: "Corrected by HOD",
    })).toEqual({
      status: "LATE", checkIn: "09:40", checkOut: "15:00", checkInVerified: true, checkOutVerified: true,
      checkInHow: expect.objectContaining({ method: "PASSKEY", device: "Pixel 8" }),
      lateReason: "Bus late", earlyOutReason: "Hospital", remarks: "Corrected by HOD",
    });
  });
});

describe("functional units: leaving, long departments and deleted records", () => {
  const leaderPair = async () => [await staff("hodCse", "VWU", "HOD"), await staff("prVwu", "VWU", "PRINCIPAL")] as const;
  const withHead = async () => {
    const unit = await createUnit(db, admin, { name: "Admission Hub" });
    await approveFaculty(await requestPerson(db, admin, unit.id, { purpose: "HEAD", kind: "FACULTY", collegeId: "VIT", recordId: "f-uSita" }), await staff("hodEce", "VIT", "HOD"), await staff("prVit", "VIT", "PRINCIPAL"));
    return unit;
  };

  it("someone who leaves is taken out, their waiting request is withdrawn and a head's post is freed", async () => {
    const unit = await withHead();
    const [hod, principal] = await leaderPair();
    await approveFaculty(await requestPerson(db, admin, unit.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" }), hod, principal);
    const waiting = await requestPerson(db, admin, unit.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uKiran" });

    const by = { uid: "prVwu", name: "Principal VWU" };
    expect(await endMemberships(db, "VWU", ["uRavi", "uKiran", "nobody"], by, "RESIGNED")).toBe(2);
    expect(await membershipOf(db, "VWU", "uRavi")).toBeNull();
    expect((await unitView(db, admin, unit.id)).members).toEqual([]);
    expect((await unitView(db, admin, unit.id)).requests).toEqual([]);
    expect(waiting.status).toBe("PENDING_HOD");
    expect(await endMemberships(db, "VWU", ["uRavi"], by, "RESIGNED")).toBe(0);

    expect(await endMemberships(db, "VIT", ["uSita"], by, "RETIRED")).toBe(1);
    expect((await unitView(db, admin, unit.id)).unit.head ?? null).toBeNull();
  });

  it("a member whose record is deleted is not listed", async () => {
    const unit = await withHead();
    const [hod, principal] = await leaderPair();
    await approveFaculty(await requestPerson(db, admin, unit.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" }), hod, principal);
    await db.collection("colleges").doc("VWU").collection("facultyMembers").doc("f-uRavi").delete();
    expect((await unitView(db, admin, unit.id)).members).toEqual([]);
    expect((await unitRoster(db, admin, unit.id)).rows.map((r) => r.person.name)).toEqual(["SITA"]);
  });

  it("a department longer than the list says so, and the typed name still finds someone beyond it", async () => {
    for (let i = 0; i < 305; i++) {
      fake.seed(`colleges/VWU/facultyMembers/a${String(i).padStart(3, "0")}`, { legalName: `AAA ${i}`, department: "BIG", userUid: `b${i}`, status: "ACTIVE" });
    }
    fake.seed("colleges/VWU/facultyMembers/zz", { legalName: "ZARA", department: "BIG", employeeId: "Z1", userUid: "uz", status: "ACTIVE" });
    const all = await searchPeopleListed(db, admin, { kind: "FACULTY", collegeId: "VWU", department: "BIG" });
    expect(all.truncated).toBe(true);
    expect(all.people).toHaveLength(300);
    const found = await searchPeopleListed(db, admin, { kind: "FACULTY", collegeId: "VWU", department: "BIG", q: "ZARA" });
    expect(found.people.map((p) => p.name)).toEqual(["ZARA"]);
  });
});
