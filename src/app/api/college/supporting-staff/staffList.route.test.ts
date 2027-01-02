import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// A department's supporting staff belong to that department only: an HOD's list is their own department + true
// sub-departments, never the branches a sub-department merely manages. An explicit `department` may still name one.

const h = vi.hoisted(() => ({
  db: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeFirestore,
  role: "HOD",
}));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "hod1", role: h.role }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({
  // A sub-HOD of Basic Science - English: own department, no children, manages Civil.
  getHodDepartmentScope: async () => ({ ownDepartmentNames: ["Basic Science - English"], childDepartmentNames: [], managedDepartmentNames: ["Civil Engineering"] }),
  canHodManageFacultyDepartment: () => true,
  facultyManageableDepartmentNames: (s: { ownDepartmentNames: string[]; childDepartmentNames: string[] }) => [...s.ownDepartmentNames, ...s.childDepartmentNames],
}));

import { GET } from "./route";

const list = (qs = "") => GET(new Request(`http://localhost/x${qs}`));
const names = async (res: Response) => ((await res.json()).staff as { department: string }[]).map((s) => s.department).sort();

beforeEach(() => {
  h.role = "HOD";
  h.db = new FakeFirestore({});
  const rec = (department: string) => ({ staffCategory: "TECHNICAL", department, legalName: "X" });
  h.db.docs.set("colleges/c1/supportingStaff/a", rec("Basic Science - English"));
  h.db.docs.set("colleges/c1/supportingStaff/b", rec("Civil Engineering"));
  h.db.docs.set("colleges/c1/supportingStaff/c", rec("Information Technology"));
});

describe("HOD supporting staff list", () => {
  it("shows only the department's own staff, not a managed branch's", async () => {
    expect(await names(await list())).toEqual(["Basic Science - English"]);
  });
  it("an explicit department can still name a managed branch", async () => {
    expect(await names(await list("?department=Civil%20Engineering"))).toEqual(["Civil Engineering"]);
  });
});

describe("Library screens", () => {
  it("list Library staff only for a College Admin (reads as the Principal)", async () => {
    h.role = "PRINCIPAL";
    h.db.docs.set("colleges/c1/supportingStaff/l", { staffCategory: "NON_TECHNICAL", department: "Library", legalName: "L" });
    expect(await names(await list("?unit=library"))).toEqual(["Library"]);
  });
});
