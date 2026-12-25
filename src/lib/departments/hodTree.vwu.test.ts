import { beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { applyPlan, planAttach, type Dept } from "../../../scripts/lib/attachSubDepartments.mjs";
import rows from "./__fixtures__/vwu-departments.json";

// Before / after of attaching a new main BASIC SCIENCE (BS) department over the four BS departments, on the real VWU
// department shape (names, codes, ids, structure - no personal data): who can see / approve what, who is notified.

vi.mock("@/lib/roles/activeHodDepartment", () => ({ narrowToActiveHodDepartment: async (_uid: string, names: string[]) => names }));
vi.mock("@/lib/leave/roleDelegation", () => ({ activeDelegatedRoles: async () => ({ roles: [], departments: [] }), findActiveDelegates: async () => [] }));

import { resolveHodDepartments } from "@/lib/budget/departmentScope";
import { getHodDepartmentScope, editableDepartmentNames, facultyManageableDepartmentNames } from "@/lib/departments/scope";
import { notifyPendingApprover } from "@/lib/leave/adjustmentRequests";
import { getDepartmentHeadUids } from "@/lib/notify";
import { freshmanLandingDepartmentNames, getFreshmanDepartmentIds, isCommonYearDepartment, type DepartmentWithId } from "@/lib/college/academicStructure";
import { forgetDepartmentTree } from "@/lib/departments/hodTree";

const C = "vwu";
const DEPTS = rows as unknown as Dept[];
const byCode = (code: string) => DEPTS.find((d) => d.code === code)!;
// One HOD login per department; a parent's children share its HOD, exactly as VWU's CSE / ECE / AI do.
const sharedWith: Record<string, string> = { CS: "CSE", EVT: "ECE", CSM: "AI", CAD: "AI" };
const hodUid = (code: string) => `hod-${sharedWith[code] ?? code}`;
const PARENT_ID = "bs-parent";
const plan = planAttach(DEPTS, [], { parentName: "BASIC SCIENCE", parentCode: "BS", childCodes: ["BSE", "BSP", "BSC", "BSM"] });

async function world(state: "before" | "after") {
  const fake = new FakeFirestore({ latencyMs: 0 });
  const db = asFirestore(fake);
  const list = state === "after" ? applyPlan(DEPTS, plan, PARENT_ID) : DEPTS;
  const col = db.collection("colleges").doc(C);
  for (const d of list) {
    const { id, ...data } = d;
    await col.collection("departments").doc(id).set({ ...data, collegeId: C, hodUid: id === PARENT_ID ? "" : hodUid(d.code as string) });
  }
  const users = new Set(list.filter((d) => d.id !== PARENT_ID).map((d) => hodUid(d.code as string)));
  for (const u of users) {
    const own = list.filter((d) => d.id !== PARENT_ID && hodUid(d.code as string) === u).map((d) => d.name);
    await col.collection("users").doc(u).set({ role: "HOD", department: own[0], departments: own, name: u });
  }
  // The main BS HOD, appointed later in Role Assignments.
  if (state === "after") await col.collection("users").doc("hod-BS").set({ role: "HOD", department: "BASIC SCIENCE", departments: ["BASIC SCIENCE"], name: "main" });
  return { db, list };
}

const sortNames = (a: string[]) => [...a].sort();

beforeEach(() => forgetDepartmentTree());

describe("the plan", () => {
  it("is clean and changes nothing but the parent pointer on the four", () => {
    expect(plan.errors).toEqual([]);
    expect(plan.parentDoc).toMatchObject({ name: "BASIC SCIENCE", code: "BS", hasSubDepartments: true, parentRunsOwnSections: false, hodUid: "" });
    const after = applyPlan(DEPTS, plan, PARENT_ID);
    expect(after).toHaveLength(DEPTS.length + 1);
    for (const code of ["BSE", "BSP", "BSC", "BSM"]) {
      const b = byCode(code), a = after.find((d) => d.id === b.id)!;
      expect(a.parentDepartmentId).toBe(PARENT_ID);
      const { parentDepartmentId, hasSubDepartments, ...restA } = a; void parentDepartmentId; void hasSubDepartments;
      const { hasSubDepartments: hb, ...restB } = b; void hb;
      expect(restA).toEqual(restB); // name, code, id, years, managed branches, cross-listing: identical
    }
    // Every other department is untouched.
    for (const d of DEPTS.filter((x) => !["BSE", "BSP", "BSC", "BSM"].includes(x.code as string))) expect(after.find((x) => x.id === d.id)).toEqual(d);
  });
  it("clears only the stale false flags, and refuses a name or code that already exists", () => {
    expect(plan.staleFlags.map((f) => f.name).sort()).toEqual(["BASIC SCIENCE - CHEMISTRY", "BASIC SCIENCE - MATHS"]);
    expect(planAttach(applyPlan(DEPTS, plan, PARENT_ID), [], { parentName: "BASIC SCIENCE", parentCode: "BS", childCodes: ["BSE"] }).errors.length).toBeGreaterThan(0);
  });
});

describe("structure the college already relies on", () => {
  it("the first year keeps the same landing departments and the parent is the shared first-year department", () => {
    const before = freshmanLandingDepartmentNames(DEPTS as unknown as DepartmentWithId[]);
    const afterList = applyPlan(DEPTS, plan, PARENT_ID) as unknown as DepartmentWithId[];
    const after = freshmanLandingDepartmentNames(afterList);
    expect(sortNames([...after])).toEqual(sortNames([...before]));
    expect(isCommonYearDepartment(afterList.find((d) => d.id === PARENT_ID)!)).toBe(true);
    expect([...getFreshmanDepartmentIds(afterList)]).toEqual([PARENT_ID]);
  });
});

describe("who sees and approves what (before -> after)", () => {
  it("every existing HOD keeps exactly the departments and authority they had", async () => {
    const b = await world("before"), a = await world("after");
    for (const u of new Set(DEPTS.map((d) => hodUid(d.code as string)))) {
      const rb = await resolveHodDepartments(b.db, C, u), ra = await resolveHodDepartments(a.db, C, u);
      const sb = await getHodDepartmentScope(b.db, C, u), sa = await getHodDepartmentScope(a.db, C, u);
      expect(sortNames(ra), `${u} approval departments`).toEqual(sortNames(rb));
      expect(sortNames(editableDepartmentNames(sa)), `${u} editable`).toEqual(sortNames(editableDepartmentNames(sb)));
      expect(sortNames(facultyManageableDepartmentNames(sa)), `${u} faculty`).toEqual(sortNames(facultyManageableDepartmentNames(sb)));
    }
  });
  it("the main BS HOD manages and approves for all four, and nothing else", async () => {
    const a = await world("after");
    const four = ["BASIC SCIENCE - ENGLISH", "BASIC SCIENCE - PHYSICS", "BASIC SCIENCE - CHEMISTRY", "BASIC SCIENCE - MATHS"];
    const approves = await resolveHodDepartments(a.db, C, "hod-BS");
    expect(sortNames(approves)).toEqual(sortNames(["BASIC SCIENCE", ...four]));
    const scope = await getHodDepartmentScope(a.db, C, "hod-BS");
    expect(sortNames(facultyManageableDepartmentNames(scope))).toEqual(sortNames(["BASIC SCIENCE", ...four]));
    // The branches the four coordinate for the first year roll up to the main HOD.
    for (const branch of ["INFORMATION TECHNOLOGY", "MECHANICAL ENGINEERING", "COMPUTER SCIENCE AND ENGINEERING", "CIVIL ENGINEERING", "ELECTRICAL & ELECTRONICS ENGINEERING", "ARTIFICIAL INTELLIGENCE"]) expect(editableDepartmentNames(scope)).toContain(branch);
    // Not unrelated departments' faculty.
    for (const other of ["ELECTRONICS & COMMUNICATION ENGINEERING", "CSE [CYBER SECURITY]", "MASTER OF BUSINESS ADMINISTRATION"]) expect(approves).not.toContain(other);
  });
  it("a sub-HOD still approves only their own department", async () => {
    const a = await world("after");
    expect(await resolveHodDepartments(a.db, C, "hod-BSM")).toEqual(["BASIC SCIENCE - MATHS"]);
    expect(await resolveHodDepartments(a.db, C, "hod-BSE")).toEqual(["BASIC SCIENCE - ENGLISH"]);
  });
  it("an HOD of a department with no sub-departments is unchanged", async () => {
    const a = await world("after");
    expect(await resolveHodDepartments(a.db, C, "hod-ME")).toEqual(["MECHANICAL ENGINEERING"]);
  });
});

describe("leave notifications", () => {
  async function recipients(state: "before" | "after", department: string) {
    const w = await world(state);
    await notifyPendingApprover(w.db, C, "PENDING_HOD", { employeeName: "X", totalDays: 1, department } as never);
    const snap = await w.db.collection("colleges").doc(C).collection("notifications").get();
    return snap.docs.map((d) => d.get("toUid") as string).sort();
  }
  it("a Maths faculty request reaches the Maths sub-HOD and the main BS HOD, once each", async () => {
    expect(await recipients("before", "BASIC SCIENCE - MATHS")).toEqual(["hod-BSM"]);
    expect(await recipients("after", "BASIC SCIENCE - MATHS")).toEqual(["hod-BS", "hod-BSM"]);
  });
  it("each of the four reaches its own sub-HOD plus the main HOD", async () => {
    for (const [code, name] of [["BSE", "BASIC SCIENCE - ENGLISH"], ["BSP", "BASIC SCIENCE - PHYSICS"], ["BSC", "BASIC SCIENCE - CHEMISTRY"]] as const) {
      expect(await recipients("after", name)).toEqual(["hod-BS", `hod-${code}`].sort());
    }
  });
  it("the existing CSE / ECE / AI hierarchies notify exactly the same people before and after", async () => {
    for (const dept of ["CSE [CYBER SECURITY]", "COMPUTER SCIENCE AND ENGINEERING", "ELECTRONICS ENGINEERING [VLSI DESIGN & TECHNOLOGY]", "ELECTRONICS & COMMUNICATION ENGINEERING", "CSE[ARTIFICIAL INTELLIGENCE & DATA SCIENCE]", "ARTIFICIAL INTELLIGENCE"]) {
      expect(await recipients("after", dept), dept).toEqual(await recipients("before", dept));
      expect((await recipients("after", dept)).length, dept).toBe(1); // one person, one notification
    }
  });
  it("other callers of the plain HOD lookup are not widened", async () => {
    const a = await world("after");
    expect(await getDepartmentHeadUids(a.db, C, "BASIC SCIENCE - MATHS")).toEqual(["hod-BSM"]);
  });
});
