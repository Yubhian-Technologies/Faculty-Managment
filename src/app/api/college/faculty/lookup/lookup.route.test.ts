import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// A picker (here: the co-conducting faculty list) shows a department's people in the order the HOD / Principal arranged.

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "u1", role: "PANEL_MEMBER" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));

import { GET } from "./route";

const C = "colleges/c1";
const person = (legalName: string) => ({ legalName, department: "CSE", designation: "ASSISTANT_PROFESSOR", status: "ACTIVE" });
const names = async () => {
  const res = await GET(new Request("http://localhost/x?departmentId=cse"));
  return ((await res.json()) as { faculty: { name: string }[] }).faculty.map((f) => f.name);
};

beforeEach(() => {
  h.db = new FakeFirestore({
    [`${C}/departments/cse`]: { name: "CSE" },
    [`${C}/facultyMembers/f1`]: person("AMY"),
    [`${C}/facultyMembers/f2`]: person("BOB"),
    [`${C}/facultyMembers/f3`]: person("CAT"),
  });
});

describe("faculty/lookup whole-college list (search box)", () => {
  it("returns every available person with their Employee ID, by department then name, and leaves out exited people", async () => {
    h.db.docs.set(`${C}/facultyMembers/f1`, { ...person("AMY"), department: "ECE", employeeId: "E1" });
    h.db.docs.set(`${C}/facultyMembers/f2`, { ...person("BOB"), employeeId: "E2" });
    h.db.docs.set(`${C}/facultyMembers/f3`, { ...person("CAT"), status: "RESIGNED", employeeId: "E3" });
    const res = await GET(new Request("http://localhost/x?scope=college"));
    const { faculty } = (await res.json()) as { faculty: { id: string; name: string; employeeId: string; department: string }[] };
    expect(faculty.map((f) => [f.name, f.employeeId, f.department])).toEqual([["BOB", "E2", "CSE"], ["AMY", "E1", "ECE"]]);
  });

  it("still asks for a department when neither a department nor the whole college is requested", async () => {
    expect((await GET(new Request("http://localhost/x"))).status).toBe(400);
  });
});

describe("faculty/lookup picker order", () => {
  it("is by name until the department is arranged", async () => {
    expect(await names()).toEqual(["AMY", "BOB", "CAT"]);
  });

  it("follows the arranged order once it is, people the order doesn't name last", async () => {
    h.db.docs.set(`${C}/facultyOrders/cse`, { order: ["f3", "f2"] });
    expect(await names()).toEqual(["CAT", "BOB", "AMY"]);
  });
});
