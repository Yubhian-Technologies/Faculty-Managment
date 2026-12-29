import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ uid: "u1", role: "PANEL_MEMBER", roles: ["PANEL_MEMBER"], collegeId: "c1" }) }));

import { GET } from "./route";

const roll = (i: number) => `23CSE${String(i).padStart(4, "0")}`;
const student = (i: number, status = "REGULAR") => [`colleges/c1/students/s${i}`, { rollNumber: roll(i), name: `N${i}`, status, department: "CSE", section: "A", year: 3 }] as const;
const call = async (qs: string) => (await GET(new Request(`http://x/api/college/student-permissions/student-lookup?${qs}`))).json();

describe("student lookup", () => {
  beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

  it("finds a Regular student behind 20 who are not", async () => {
    h.db = new FakeFirestore(Object.fromEntries([...Array.from({ length: 20 }, (_, i) => student(i, "DETAINED")), student(20)]));
    expect((await call("mode=search&q=23CSE")).students.map((s: { rollNumber: string }) => s.rollNumber)).toEqual([roll(20)]);
  });

  it("returns at most 20", async () => {
    h.db = new FakeFirestore(Object.fromEntries(Array.from({ length: 25 }, (_, i) => student(i))));
    expect((await call("mode=search&q=23CSE")).students).toHaveLength(20);
  });

  it("cuts a long section to the first 300 by Regd. No and says so", async () => {
    // Stored in reverse, so an unsorted cut would drop the lowest numbers.
    h.db = new FakeFirestore(Object.fromEntries([["colleges/c1/sections/sec", { department: "CSE", name: "A", year: 3 }], ...Array.from({ length: 301 }, (_, i) => student(300 - i))]));
    const body = await call("mode=roster&sectionId=sec");
    expect(body.truncated).toBe(true);
    expect(body.students).toHaveLength(300);
    expect([body.students[0].rollNumber, body.students[299].rollNumber]).toEqual([roll(0), roll(299)]);
  });
});
