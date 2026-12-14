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
    [`${C}/facultyMembers/f1`]: person("Amy"),
    [`${C}/facultyMembers/f2`]: person("Bob"),
    [`${C}/facultyMembers/f3`]: person("Cat"),
  });
});

describe("faculty/lookup picker order", () => {
  it("is by name until the department is arranged", async () => {
    expect(await names()).toEqual(["Amy", "Bob", "Cat"]);
  });

  it("follows the arranged order once it is, people the order doesn't name last", async () => {
    h.db.docs.set(`${C}/facultyOrders/cse`, { order: ["f3", "f2"] });
    expect(await names()).toEqual(["Cat", "Bob", "Amy"]);
  });
});
