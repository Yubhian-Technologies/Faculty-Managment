import { describe, expect, it } from "vitest";
import {
  approverFor, approverUnitFor, cleanRemarks, cleanUnitBasics, cleanUnitSettings, firstStage, headsUnit, kindAllowed, memberIdOf, nextStatus, personKeyOf, requestBlocker,
} from "./rules";
import type { UnitHead, UnitMembership } from "@/types/functionalUnit";

const head = (uid: string, collegeId = "c1"): UnitHead => ({ uid, collegeId, collegeName: "VWU", facultyId: `f-${uid}`, name: uid, department: "CSE" });
const top = { id: "u1", parentId: null };
const sub = { id: "s1", parentId: "u1" };
const active = (unitId: string, role: "MEMBER" | "HEAD"): UnitMembership => ({
  personKey: "x", locationId: "l", active: { unitId, unitName: unitId === "u1" ? "Admission Hub" : "Outreach", parentId: null, role, since: "2026-12-01" },
});

describe("unit basics", () => {
  it("needs a name; the code defaults to the initials", () => {
    expect(() => cleanUnitBasics({ name: "  " })).toThrow("Enter the unit name.");
    expect(cleanUnitBasics({ name: "Admission  Hub" })).toEqual({ name: "Admission Hub", code: "AH" });
    expect(cleanUnitBasics({ name: "Vishnu Tech Hub", code: "vth" }).code).toBe("VTH");
    expect(() => cleanUnitBasics({ name: "X", code: "A B!" })).toThrow();
  });

  it("checks timings and the geo-fence; null clears", () => {
    expect(cleanUnitSettings({ timings: { startTime: "09:30", graceMinutes: 10 } }).timings).toEqual({ startTime: "09:30", graceMinutes: 10 });
    expect(() => cleanUnitSettings({ timings: { startTime: "9", graceMinutes: 1 } })).toThrow();
    expect(cleanUnitSettings({ campusLocation: null })).toEqual({ campusLocation: null });
    expect(() => cleanUnitSettings({ campusLocation: { shape: "circle", latitude: 999, longitude: 0, radiusMeters: 10 } })).toThrow();
  });
});

describe("who may be requested", () => {
  it("students only in sub-units", () => {
    expect(kindAllowed(top, "STUDENT")).toMatch(/sub-unit/);
    expect(kindAllowed(sub, "STUDENT")).toBeNull();
    expect(kindAllowed(top, "FACULTY")).toBeNull();
  });

  it("one unit and one waiting request per person", () => {
    expect(requestBlocker(null, top, "MEMBER", "Ravi")).toBeNull();
    expect(requestBlocker({ personKey: "x", locationId: "l", pending: { requestId: "r", unitId: "u2", unitName: "Tech Hub", purpose: "MEMBER" } }, top, "MEMBER", "Ravi"))
      .toBe("Ravi already has a request waiting for Tech Hub.");
    expect(requestBlocker(active("u2", "MEMBER"), top, "MEMBER", "Ravi")).toMatch(/one unit only/);
    expect(requestBlocker(active("u1", "MEMBER"), top, "MEMBER", "Ravi")).toMatch(/already a member/);
  });

  it("a member may be named the unit's head, or move down into a sub-unit", () => {
    expect(requestBlocker(active("u1", "MEMBER"), top, "HEAD", "Ravi")).toBeNull();
    expect(requestBlocker(active("u1", "MEMBER"), sub, "MEMBER", "Ravi")).toBeNull();
    expect(requestBlocker(active("u1", "MEMBER"), sub, "HEAD", "Ravi")).toBeNull();
    expect(requestBlocker(active("u1", "HEAD"), sub, "HEAD", "Ravi")).toMatch(/heads/);
  });

  it("keys and ids", () => {
    expect(personKeyOf({ kind: "FACULTY", uid: "U1", recordId: "f1" })).toBe("U1");
    expect(personKeyOf({ kind: "STUDENT", recordId: "s9" })).toBe("S_s9");
    expect(() => personKeyOf({ kind: "FACULTY", recordId: "f1" })).toThrow(/login/);
    expect(memberIdOf("u1", { kind: "FACULTY", collegeId: "c1", recordId: "f1" })).toBe("u1__c1__F_f1");
  });
});

describe("approval steps", () => {
  it("student: HOD and done", () => {
    expect(nextStatus("PENDING_HOD", "STUDENT", "HOD", "APPROVE")).toBe("APPROVED");
  });

  it("faculty: HOD, then Principal / VP", () => {
    expect(nextStatus("PENDING_HOD", "FACULTY", "HOD", "APPROVE")).toBe("PENDING_PRINCIPAL");
    expect(nextStatus("PENDING_PRINCIPAL", "FACULTY", "PRINCIPAL", "APPROVE")).toBe("APPROVED");
    expect(() => nextStatus("PENDING_PRINCIPAL", "FACULTY", "HOD", "APPROVE")).toThrow(/Principal/);
  });

  it("the Principal may decide the HOD stage; reject from any stage; decided is final", () => {
    expect(nextStatus("PENDING_HOD", "FACULTY", "PRINCIPAL", "APPROVE")).toBe("APPROVED");
    expect(nextStatus("PENDING_PRINCIPAL", "FACULTY", "PRINCIPAL", "REJECT")).toBe("REJECTED");
    expect(() => nextStatus("APPROVED", "FACULTY", "PRINCIPAL", "REJECT")).toThrow(/already/);
  });

  it("a reject needs a reason", () => {
    expect(() => cleanRemarks("", true)).toThrow(/reason/);
    expect(cleanRemarks("", false)).toBeUndefined();
  });
});

describe("who decides a unit person's leave", () => {
  const unit = { head: head("H"), active: true };
  const parent = { head: head("P"), active: true };
  it("member -> unit head, else parent head; never themselves", () => {
    expect(approverFor({ uid: "M", role: "MEMBER" }, unit, parent)?.uid).toBe("H");
    expect(approverFor({ uid: "M", role: "MEMBER" }, { head: null, active: true }, parent)?.uid).toBe("P");
    expect(approverFor({ uid: "H", role: "MEMBER" }, unit, null)).toBeNull();
  });
  it("head -> parent head; a top head -> the college's own routing", () => {
    expect(approverFor({ uid: "H", role: "HEAD" }, unit, parent)?.uid).toBe("P");
    expect(approverFor({ uid: "H", role: "HEAD" }, unit, null)).toBeNull();
    expect(approverFor({ uid: "M", role: "MEMBER" }, { head: head("H"), active: false }, null)).toBeNull();
  });
  it("heads its unit and, for a sub-unit, the parent's head too", () => {
    expect(headsUnit({ uid: "H", collegeId: "c1" }, { head: head("H"), parentId: null }, null)).toBe(true);
    expect(headsUnit({ uid: "H", collegeId: "c2" }, { head: head("H"), parentId: null }, null)).toBe(false);
    expect(headsUnit({ uid: "P", collegeId: "c1" }, { head: head("S"), parentId: "u1" }, { head: head("P") })).toBe(true);
  });
});

describe("approverUnitFor", () => {
  const head = (uid: string) => ({ uid, collegeId: "C", collegeName: "C", facultyId: "f", name: uid.toUpperCase(), department: "D" });
  const main = { id: "M", name: "Main", head: head("hMain"), parentId: null, active: true };
  const sub = { id: "S", name: "Sub", head: head("hSub"), parentId: "M", active: true };
  const me = { uid: "me", collegeId: "C" };
  it("a member reports to their own unit's head", () => {
    expect(approverUnitFor(me, "MEMBER", main, null)?.id).toBe("M");
    expect(approverUnitFor(me, "MEMBER", sub, main)?.id).toBe("S");
  });
  it("a sub-unit with no head goes to the main unit's head", () => {
    expect(approverUnitFor(me, "MEMBER", { ...sub, head: null }, main)?.id).toBe("M");
  });
  it("a sub-unit head reports to the main head; a main head to nobody in the unit", () => {
    expect(approverUnitFor({ uid: "hSub", collegeId: "C" }, "HEAD", sub, main)?.id).toBe("M");
    expect(approverUnitFor({ uid: "hMain", collegeId: "C" }, "HEAD", main, null)).toBeNull();
  });
  it("never the person themselves, never a closed unit", () => {
    expect(approverUnitFor({ uid: "hSub", collegeId: "C" }, "MEMBER", sub, null)).toBeNull();
    expect(approverUnitFor(me, "MEMBER", { ...main, active: false }, null)).toBeNull();
  });
});

describe("college units and supporting staff", () => {
  it("a faculty member lent to a college unit: the HOD's release is final", () => {
    expect(nextStatus("PENDING_HOD", "FACULTY", "HOD", "APPROVE", true)).toBe("APPROVED");
    expect(nextStatus("PENDING_HOD", "FACULTY", "HOD", "APPROVE", false)).toBe("PENDING_PRINCIPAL");
    expect(nextStatus("PENDING_HOD", "FACULTY", "HOD", "REJECT", true)).toBe("REJECTED");
  });

  it("supporting staff: department staff go to their HOD, college / admin staff to the Principal", () => {
    expect(firstStage({ kind: "STAFF", staffGroup: "DEPT" })).toBe("PENDING_HOD");
    expect(firstStage({ kind: "STAFF", staffGroup: "COLLEGE" })).toBe("PENDING_PRINCIPAL");
    expect(firstStage({ kind: "STAFF", staffGroup: "ADMIN" })).toBe("PENDING_PRINCIPAL");
    expect(firstStage({ kind: "FACULTY" })).toBe("PENDING_HOD");
    expect(nextStatus("PENDING_HOD", "STAFF", "HOD", "APPROVE")).toBe("APPROVED");
  });

  it("staff keys are the login uid; member ids carry T_", () => {
    expect(personKeyOf({ kind: "STAFF", uid: "T1", recordId: "s1" })).toBe("T1");
    expect(() => personKeyOf({ kind: "STAFF", recordId: "s1" })).toThrow(/staff member has no login/);
    expect(memberIdOf("u1", { kind: "STAFF", collegeId: "c1", recordId: "s1" })).toBe("u1__c1__T_s1");
  });
});
