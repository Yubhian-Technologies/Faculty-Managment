import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { importMobileWarnings } from "@/lib/faculty/mobileDuplicate";

// Faculty Mobile No is warned about, never refused; a department that does not exist is refused.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "p1", role: "PRINCIPAL" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/audit/writeAuditLog", () => ({ writeAuditLog: async () => {} }));
vi.mock("@/lib/faculty/displayNameDirectory", () => ({ expireDisplayNames: () => {} }));
vi.mock("@/lib/auth/liveRoles", () => ({ forgetHeldRoles: () => {} }));

import { POST } from "./route";

const C = "colleges/c1";
const body = (over: Record<string, unknown> = {}) => ({
  linkUid: "u1", department: "CSE", employeeId: "E9", designation: "Professor", highestQualification: "M.Tech",
  joiningDate: "2020-06-01", mobileNo: "9876543210", legalName: "A KUMAR", gender: "Male", dateOfBirth: "1980-01-01",
  aadharNo: "123412341234", panNo: "ABCDE1234F", ratificationStatus: "Ratified", ...over,
});
const post = (b: unknown) => POST(new Request("http://localhost/x", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }));

beforeEach(() => {
  h.db = new FakeFirestore({
    [`${C}/departments/d1`]: { name: "CSE", code: "CSE" },
    [`${C}/users/u1`]: { name: "A Kumar", role: "PANEL_MEMBER", email: "a@x.edu" },
    [`${C}/facultyMembers/f1`]: { legalName: "B RAO", employeeId: "E1", mobileNo: "9876543210", department: "CSE" },
  });
});

describe("faculty Mobile No and department", () => {
  it("saves and names the other person holding the number", async () => {
    const res = await post(body());
    expect(res.status).toBe(201);
    const json = (await res.json()) as { warnings?: string[] };
    expect(json.warnings).toHaveLength(1);
    expect(json.warnings?.[0]).toContain("E1");
  });

  it("gives no warning for a number nobody else has", async () => {
    const json = (await (await post(body({ mobileNo: "9000000001" }))).json()) as { warnings?: string[] };
    expect(json.warnings).toBeUndefined();
  });

  it("refuses a department that does not exist", async () => {
    const res = await post(body({ department: "NOPE" }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("Department not found. It may have been deleted.");
  });

  it("import: repeats inside the file are warned on both rows, failed rows are not", async () => {
    h.db.docs.set(`${C}/facultyMembers/n1`, { legalName: "C", employeeId: "E2", mobileNo: "9111111111" });
    h.db.docs.set(`${C}/facultyMembers/n2`, { legalName: "D", employeeId: "E3", mobileNo: "9111111111" });
    const rows = [
      { row: 2, employeeId: "E2", mobileNo: "9111111111", id: "n1" },
      { row: 3, employeeId: "E3", mobileNo: "9111111111", id: "n2" },
      { row: 4, employeeId: "E4", mobileNo: "9876543210", id: "n3" },
    ];
    const out = await importMobileWarnings(h.db as never, "c1", rows, new Set([4]));
    expect(out.map((w) => w.row)).toEqual([2, 3]);
  });
});
