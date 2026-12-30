import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// M11 of the students / staff audit: an HOD manages only their own departments' supporting staff designations.
const h = vi.hoisted(() => ({
  db: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeFirestore,
  role: "HOD",
}));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "h1", role: h.role }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/departments/scope", () => ({
  getHodDepartmentScope: async () => ({ own: ["CSE"] }),
  canHodManageFacultyDepartment: (_s: unknown, d: string) => d === "CSE",
  facultyManageableDepartmentNames: () => ["CSE"],
}));

import { GET, POST } from "./route";
import { DELETE, PATCH } from "./[id]/route";

const C = "colleges/c1";
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const req = (body?: unknown, method = "POST", query = "") => new Request(`http://x/d${query}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const patch = (id: string, body: unknown) => PATCH(req(body, "PATCH"), params(id));

beforeEach(() => {
  h.role = "HOD";
  h.db = new FakeFirestore({
    [`${C}/designations/mine`]: { name: "Lab Assistant", category: "TECHNICAL", departmentNames: ["CSE"] },
    [`${C}/designations/shared`]: { name: "Technician", category: "TECHNICAL", departmentNames: ["CSE", "ECE"] },
    [`${C}/designations/theirs`]: { name: "Mechanic", category: "TECHNICAL", departmentNames: ["ME"] },
  });
});

describe("HOD designations", () => {
  it("says which ones are theirs to change", async () => {
    const body = await (await GET(req(undefined, "GET", "?category=TECHNICAL"))).json();
    expect(Object.fromEntries(body.items.map((i: { id: string; canEdit: boolean }) => [i.id, i.canEdit]))).toEqual({ mine: true, shared: false, theirs: false });
    expect(body.manageableDepartments).toEqual(["CSE"]);
  });
  it("refuses shared and other departments' designations", async () => {
    for (const id of ["shared", "theirs"]) {
      expect((await patch(id, { isActive: false })).status).toBe(403);
      expect((await DELETE(req(undefined, "DELETE"), params(id))).status).toBe(403);
      expect(h.db.get(`${C}/designations/${id}`)).toBeDefined();
    }
  });
  it("cannot widen or create one outside their departments", async () => {
    expect((await patch("mine", { departmentNames: ["CSE", "ECE"] })).status).toBe(403);
    expect((await POST(req({ name: "X", category: "TECHNICAL", departmentNames: ["ME"] }))).status).toBe(403);
    expect((await POST(req({ name: "Y", category: "TECHNICAL", departmentNames: ["CSE"] }))).status).toBe(201);
  });
  it("renames its own, but not onto a taken name or one in use", async () => {
    expect((await patch("mine", { name: "Technician" })).status).toBe(409);
    expect((await patch("mine", { name: "Lab Technician" })).status).toBe(200);
    h.db.docs.set(`${C}/supportingStaff/s1`, { designation: "Lab Technician" });
    expect((await patch("mine", { name: "Other" })).status).toBe(409);
  });
  it("leaves the Principal unlimited", async () => {
    h.role = "PRINCIPAL";
    expect((await patch("theirs", { isActive: false })).status).toBe(200);
  });
});
