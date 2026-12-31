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

import { createUnit, decideRequest, membershipOf, removeMember, requestPerson, staffActor, syncSeatUnitHeads, unitView, type Actor } from "./server";
import { unitAction } from "./actions";
import { ensureOfficeFacultyUnit, officeFacultyUnit } from "./officeFaculty";
import { canDecideUnitRoute, resolveUnitRoute } from "./leaveRoute";
import { unitStagesForStaff } from "@/lib/leave/leaveTarget";
import { attendanceSettingsFor, clearUnitSettingsCache } from "./attendanceSettings";
import type { FunctionalUnit } from "@/types/functionalUnit";

// College Functional Units: the Principal makes the Exam Cell a unit tied to its office seat; the seat holder is the
// head, the office's staff join at once, faculty are lent by their HOD, and leave / permissions go to the head.

let fake: FakeFirestore;
let db: FirebaseFirestore.Firestore;
let principal: Actor;
const staff = (uid: string, collegeId: string, ...roles: string[]) => staffActor(db, { uid, role: roles[0], roles, collegeId });
const AREA = { shape: "circle", latitude: 16.56, longitude: 81.52, radiusMeters: 200 };

beforeEach(async () => {
  sent.length = 0;
  clearUnitSettingsCache();
  fake = new FakeFirestore();
  db = asFirestore(fake);
  fake.seed("colleges/VWU", { name: "VWU", code: "VWU", locationId: "L", campusLocation: AREA });
  fake.seed("colleges/VIT", { name: "VIT", code: "VIT", locationId: "L" });
  for (const [c, uid, name, dept, emp] of [
    ["VWU", "uRaju", "RAJU", "BASIC SCIENCE", "E1"], ["VWU", "uRavi", "RAVI", "CSE", "E2"], ["VWU", "uKiran", "KIRAN", "CSE", "E3"], ["VIT", "uSita", "SITA", "ECE", "E4"],
  ] as const) {
    fake.seed(`colleges/${c}/facultyMembers/f-${uid}`, { legalName: name, department: dept, employeeId: emp, userUid: uid, status: "ACTIVE" });
    fake.seed(`colleges/${c}/users/${uid}`, { name, role: "PANEL_MEMBER" });
  }
  fake.seed("colleges/VWU/supportingStaff/s1", { legalName: "TEJA", department: "Exam Cell", employeeId: "S1", userUid: "uTeja", staffGroup: "COLLEGE", status: "ACTIVE" });
  fake.seed("colleges/VWU/supportingStaff/s2", { legalName: "NO LOGIN", department: "Exam Cell", employeeId: "S2", staffGroup: "COLLEGE", status: "ACTIVE" });
  fake.seed("colleges/VWU/supportingStaff/s3", { legalName: "LIB", department: "Library", employeeId: "S3", userUid: "uLib", staffGroup: "COLLEGE", status: "ACTIVE" });
  fake.seed("colleges/VWU/users/uTeja", { name: "TEJA", role: "COLLEGE_STAFF" });
  fake.seed("colleges/VWU/users/hodCse", { name: "HOD CSE", role: "HOD" });
  fake.seed("colleges/VWU/users/prVwu", { name: "Principal VWU", role: "PRINCIPAL" });
  fake.seed("colleges/VWU/roleSeats/seatExam", { role: "EXAM_CELL", label: "Exam Cell", holderUid: "uRaju", holderName: "RAJU", isActive: true });
  fake.seed("colleges/VWU/roleSeats/seatHod", { role: "HOD", label: "HOD CSE", holderUid: "hodCse", isActive: true });
  hodOf.hodCse = ["CSE"];
  principal = await staff("prVwu", "VWU", "PRINCIPAL");
});

async function examCell(): Promise<FunctionalUnit & { notes?: string[] }> {
  return createUnit(db, principal, { seatId: "seatExam", staffUnit: "Exam Cell", code: "EXAM" }) as Promise<FunctionalUnit & { notes?: string[] }>;
}

describe("college functional units", () => {
  it("the Principal makes the Exam Cell a unit: the seat holder heads it, its staff join at once", async () => {
    const unit = await examCell();
    expect(unit).toMatchObject({ name: "Exam Cell", collegeId: "VWU", seatId: "seatExam", staffUnit: "Exam Cell" });
    expect(unit.head?.name).toBe("RAJU");
    expect(unit.notes?.join(" ")).toMatch(/NO LOGIN has no login/);
    const view = await unitView(db, principal, unit.id);
    expect(view.members.map((m) => [m.person.kind, m.person.name])).toEqual([["SUPPORTING", "TEJA"]]);
    expect((await membershipOf(db, "VWU", "uTeja"))?.active?.unitId).toBe(unit.id);
    expect((await membershipOf(db, "VWU", "uRaju"))?.active?.role).toBe("HEAD");
    // A seat heads one unit; HOD / Principal posts are not offices; a head is never named by hand on a seat unit.
    await expect(createUnit(db, principal, { seatId: "seatExam", name: "Exam Cell 2", code: "EX2" })).rejects.toThrow(/already heads Exam Cell/);
    await expect(createUnit(db, principal, { seatId: "seatHod", name: "X", code: "X" })).rejects.toThrow(/office seat/);
    await expect(unitAction(db, principal, unit.id, { action: "SET_HEAD", uid: "uKiran" })).rejects.toThrow(/Role Assignments/);
    // Only a college leader makes a college unit.
    await expect(createUnit(db, await staff("hodCse", "VWU", "HOD"), { name: "Library" })).rejects.toThrow(/Principal/);
  });

  it("the head requests a faculty member; the HOD's release is final; leave and permissions go to the head", async () => {
    const unit = await examCell();
    const head = await staff("uRaju", "VWU", "EXAM_CELL");
    // A college unit takes its own college's people only.
    await expect(requestPerson(db, head, unit.id, { kind: "FACULTY", collegeId: "VIT", recordId: "f-uSita" })).rejects.toThrow();
    const req = await requestPerson(db, head, unit.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" });
    expect(req.status).toBe("PENDING_HOD");
    expect(req.collegeUnit).toBe(true);
    expect(sent.some((n) => n.to === "hodCse")).toBe(true);
    const done = await decideRequest(db, await staff("hodCse", "VWU", "HOD"), req.id, { action: "APPROVE" });
    expect(done.status).toBe("APPROVED");
    expect((await membershipOf(db, "VWU", "uRavi"))?.active?.unitId).toBe(unit.id);

    // Ravi's leave and Teja's (an office's staff) go to the unit head.
    const ravi = await resolveUnitRoute(db, "VWU", "uRavi");
    expect(ravi).toMatchObject({ approverUnitId: unit.id, headUid: "uRaju" });
    // An office's staff member (no HOD above them): the unit head stands at the HOD step.
    expect((await resolveUnitRoute(db, "VWU", "uTeja"))?.headUid).toBe("uRaju");
    expect(await unitStagesForStaff(db, "VWU", "uTeja", undefined, "COLLEGE_STAFF", ["PRINCIPAL"])).toContain("HOD");
    expect(await canDecideUnitRoute(db, head, ravi!)).toBe(true);
    expect(await canDecideUnitRoute(db, await staff("hodCse", "VWU", "HOD"), ravi!)).toBe(false);
    // Someone in no unit: their own department's answer, no unit route.
    expect(await resolveUnitRoute(db, "VWU", "uKiran")).toBeNull();

    // Check-in: no area saved on the unit -> the college's area.
    const at = await attendanceSettingsFor(db, "VWU", "uRavi");
    expect(at.unit?.id).toBe(unit.id);
    expect(at.campusLocation).toMatchObject({ latitude: 16.56 });

    // Removed: the HOD decides again.
    const member = (await unitView(db, head, unit.id)).members.find((m) => m.person.name === "RAVI")!;
    await removeMember(db, head, unit.id, member.id);
    expect(await resolveUnitRoute(db, "VWU", "uRavi")).toBeNull();
  });

  it("the Principal adding a college staff member approves it at once; a department staff member goes to the HOD", async () => {
    const unit = await createUnit(db, principal, { name: "Library", code: "LIB" });
    fake.seed("colleges/VWU/supportingStaff/s4", { legalName: "LAB", department: "CSE", employeeId: "S4", userUid: "uLab", staffGroup: "DEPT", status: "ACTIVE" });
    const a = await requestPerson(db, principal, unit.id, { kind: "SUPPORTING", collegeId: "VWU", recordId: "s3" });
    expect(a.status).toBe("APPROVED");
    const b = await requestPerson(db, principal, unit.id, { kind: "SUPPORTING", collegeId: "VWU", recordId: "s4" });
    expect(b.status).toBe("PENDING_HOD");
    // No seat: the Principal names the head directly.
    const out = await unitAction(db, principal, unit.id, { action: "SET_HEAD", uid: "uKiran" }) as { unit: FunctionalUnit };
    expect(out.unit.head?.name).toBe("KIRAN");
  });

  it("the head follows the seat: a new holder takes over, an emptied seat leaves no head", async () => {
    const unit = await examCell();
    const ravi = await requestPerson(db, await staff("uRaju", "VWU", "EXAM_CELL"), unit.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" });
    await decideRequest(db, await staff("hodCse", "VWU", "HOD"), ravi.id, { action: "APPROVE" });
    const route = (await resolveUnitRoute(db, "VWU", "uRavi"))!;

    fake.seed("colleges/VWU/roleSeats/seatExam", { role: "EXAM_CELL", label: "Exam Cell", holderUid: "uKiran", holderName: "KIRAN", isActive: true });
    await syncSeatUnitHeads(db, "VWU", "seatExam");
    expect((await unitView(db, principal, unit.id)).unit.head?.name).toBe("KIRAN");
    expect(await membershipOf(db, "VWU", "uRaju")).toBeNull();
    // A request already waiting moves with the seat (the head is read live).
    expect(await canDecideUnitRoute(db, await staff("uKiran", "VWU", "EXAM_CELL"), route)).toBe(true);
    expect(await canDecideUnitRoute(db, await staff("uRaju", "VWU", "PANEL_MEMBER"), route)).toBe(false);

    fake.seed("colleges/VWU/roleSeats/seatExam", { role: "EXAM_CELL", label: "Exam Cell", holderUid: null, holderName: "", isActive: true });
    await syncSeatUnitHeads(db, "VWU", "seatExam");
    expect((await unitView(db, principal, unit.id)).unit.head).toBeNull();
  });

  it("My Unit > Faculty: the office's head requests a faculty member; the unit is made for them on first use", async () => {
    fake.seed("colleges/VWU/users/uRaju", { name: "RAJU", role: "PANEL_MEMBER", seatRoles: ["EXAM_CELL"] });
    const head = await staff("uRaju", "VWU", "EXAM_CELL");
    expect(await officeFacultyUnit(db, head, "Exam Cell")).toBeNull();
    // Not the head of that office: refused.
    await expect(officeFacultyUnit(db, head, "Library")).rejects.toThrow(/Only the head/);
    await expect(ensureOfficeFacultyUnit(db, await staff("uKiran", "VWU", "PANEL_MEMBER"), "Exam Cell")).rejects.toThrow(/Only the head/);

    const unit = await ensureOfficeFacultyUnit(db, head, "Exam Cell");
    expect(unit).toMatchObject({ name: "Exam Cell", collegeId: "VWU", seatId: "seatExam" });
    expect(unit.head?.uid).toBe("uRaju");
    expect(unit.staffUnit).toBeUndefined();
    // Asked again: the same unit.
    expect((await ensureOfficeFacultyUnit(db, head, "Exam Cell")).id).toBe(unit.id);

    const req = await requestPerson(db, head, unit.id, { kind: "FACULTY", collegeId: "VWU", recordId: "f-uRavi" });
    expect(req.status).toBe("PENDING_HOD");
    expect((await decideRequest(db, await staff("hodCse", "VWU", "HOD"), req.id, { action: "APPROVE" })).status).toBe("APPROVED");
    expect((await resolveUnitRoute(db, "VWU", "uRavi"))?.headUid).toBe("uRaju");
    expect((await unitView(db, head, unit.id)).members.map((m) => m.person.name)).toEqual(["RAVI"]);
  });
});
