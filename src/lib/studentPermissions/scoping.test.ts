import { describe, expect, it, vi } from "vitest";
import { createMemoryStore } from "@/lib/approvals";
import type { ApprovalRequest } from "@/lib/approvals";
import { buildIndexFields } from "./indexFields";
import { searchAll, searchAny } from "./paging";
import { byMentor, byOwnerDepartment, bySection, byStudentIds, spec } from "./specs";
import { PERMISSION_KIND, type PermissionPayload, type PermissionStudentRef } from "./types";

const scope = { ownDepartmentNames: ["CSE"], childDepartmentNames: ["CSE [CYBER SECURITY]"], managedDepartmentNames: ["ECE"] };
vi.mock("@/lib/departments/scope", () => ({ getHodDepartmentScope: vi.fn(async () => scope) }));
const { oversightSpecs } = await import("./scoping");

const stu = (id: string, department: string, year = 3, mentorUid?: string): PermissionStudentRef =>
  ({ id, rollNumber: id, name: id, department, year, section: "A", ...(mentorUid ? { mentorUid } : {}) });

function request(id: string, createdAt: string, scopeName: string, owner: string, students: PermissionStudentRef[], over: Partial<ApprovalRequest<PermissionPayload>> = {}): ApprovalRequest<PermissionPayload> {
  const payload = { students, studentUids: [], ...buildIndexFields(students, owner) } as unknown as PermissionPayload;
  return { id, kind: PERMISSION_KIND, collegeId: "c1", status: "PENDING", chain: ["HOD"], stageIndex: 0, pendingKey: `HOD|${scopeName}`, scope: scopeName,
    requesterUid: "u", requesterName: "U", requesterType: "STUDENT", payload, history: [], effectStatus: "NONE", version: 1, createdAt, updatedAt: createdAt, ...over };
}

const hod = { uid: "h1", name: "H", collegeId: "c1", roles: ["HOD"] as const };
const principal = { uid: "p1", name: "P", collegeId: "c1", roles: ["PRINCIPAL"] as const };

describe("department scoping at query level", () => {
  it("a CSE HOD sees CSE and its sub-department only - never ECE-owned or MECH rows", async () => {
    const s = createMemoryStore();
    await s.create(request("cse", "2026-02-01T00:00:00Z", "CSE", "CSE", [stu("s1", "CSE")]));
    await s.create(request("mech", "2026-02-02T00:00:00Z", "MECH", "MECH", [stu("s2", "MECH")]));
    await s.create(request("cyber", "2026-02-03T00:00:00Z", "CSE [CYBER SECURITY]", "BASIC SCIENCE", [stu("s3", "CSE [CYBER SECURITY]", 1)]));
    await s.create(request("sharedYear", "2026-02-04T00:00:00Z", "CSE", "BASIC SCIENCE", [stu("s4", "CSE", 1)]));
    const specs = await oversightSpecs({} as never, hod);
    const page = await searchAny(s, "c1", specs);
    // The sub-department is owned outright; the CSE first year belongs to Basic Science, not to this HOD.
    expect(page.items.map((r) => r.id).sort()).toEqual(["cse", "cyber"]);
  });

  it("the Principal's specs cover the whole college; a login with no oversight role gets none", async () => {
    const s = createMemoryStore();
    await s.create(request("a", "2026-02-01T00:00:00Z", "CSE", "CSE", [stu("s1", "CSE")]));
    await s.create(request("b", "2026-02-02T00:00:00Z", "MECH", "MECH", [stu("s2", "MECH")]));
    expect((await searchAny(s, "c1", await oversightSpecs({} as never, principal))).items).toHaveLength(2);
    expect(await oversightSpecs({} as never, { ...hod, roles: ["PANEL_MEMBER"] })).toEqual([]);
  });

  it("status is applied by the query, and the page cursor survives a two-spec union", async () => {
    const s = createMemoryStore();
    for (let i = 1; i <= 4; i++) await s.create(request(`o${i}`, `2026-03-0${i}T00:00:00Z`, "CSE", "CSE", [stu(`s${i}`, "CSE")], i === 2 ? { status: "APPROVED", pendingKey: null } : {}));
    await s.create(request("c1", "2026-03-05T00:00:00Z", "CSE [CYBER SECURITY]", "BASIC SCIENCE", [stu("sx", "CSE [CYBER SECURITY]", 1)]));
    const specs = await oversightSpecs({} as never, hod, [], "PENDING");
    const p1 = await searchAny(s, "c1", specs, { limit: 2 });
    expect(p1.items.map((r) => r.id)).toEqual(["c1", "o4"]);
    const p2 = await searchAny(s, "c1", specs, { limit: 2, before: p1.nextBefore! });
    expect(p2.items.map((r) => r.id)).toEqual(["o3", "o1"]);
    expect(p2.nextBefore).toBeNull();
  });

  it("mentor, class and student views are index lookups on the denormalised fields", async () => {
    const s = createMemoryStore();
    await s.create(request("m1", "2026-04-01T00:00:00Z", "CSE", "CSE", [stu("s1", "CSE", 3, "mentorA")]));
    await s.create(request("m2", "2026-04-02T00:00:00Z", "CSE", "CSE", [stu("s2", "CSE", 3, "mentorB")]));
    expect((await searchAll(s, "c1", [spec([byMentor("mentorA")])])).map((r) => r.id)).toEqual(["m1"]);
    expect((await searchAll(s, "c1", [spec([bySection("A", 3)])])).map((r) => r.id).sort()).toEqual(["m1", "m2"]);
    expect((await searchAll(s, "c1", [spec([byStudentIds(["s2", "zz"])])])).map((r) => r.id)).toEqual(["m2"]);
    expect((await searchAll(s, "c1", [spec([byOwnerDepartment("MECH")])]))).toEqual([]);
  });

});

describe("index fields", () => {
  it("are built once from the students", () => {
    const f = buildIndexFields([stu("s1", "CSE", 2, "m1"), stu("s2", "CSE", 2, "m1"), stu("s3", "CSE", 3)], "CSE");
    expect(f).toEqual({ studentIds: ["s1", "s2", "s3"], ownerDepartment: "CSE", years: [2, 3], sectionKeys: ["A|2", "A|3"], mentorUids: ["m1"] });
  });
});
