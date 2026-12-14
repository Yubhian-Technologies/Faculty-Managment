import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "p1", role: "HOD" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/teaching/assignmentSemester", () => ({ assignmentSemesterClassifier: () => async () => "CURRENT" }));

import { GET } from "./route";

const C = "colleges/c1";
const load = async () => ((await (await GET(new Request("http://localhost/x?ids=f1,f2"))).json()) as { loads: Record<string, { hours: number; subjects: number }> }).loads;

function seed(crt: object | null) {
  h.db = new FakeFirestore({
    [`${C}/teachingAssignments/a1`]: { facultyId: "f1", subjectType: "THEORY", hoursPerWeek: 4 },
    [`${C}/teachingAssignments/a2`]: { facultyId: "f1", subjectType: "THEORY", hoursPerWeek: 3 },
    // the CRT marker's own assignment is non-teaching: never part of anyone's load
    ...(crt ? { [`${C}/teachingAssignments/crt1`]: { facultyId: "f2", crt: true, isNonTeachingLoad: true, excludeFromResume: true, hoursPerWeek: 1, hostAssignmentId: "a1", ...crt } } : {}),
  });
}
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("faculty-load with CRT", () => {
  it("no CRT: the planned hours", async () => {
    seed(null);
    expect((await load()).f1).toEqual({ hours: 7, subjects: 2 });
  });
  it("CRT that replaces the subject takes one period off that subject's faculty, and adds nothing for the marker", async () => {
    seed({ replacesSubjectLoad: true });
    const l = await load();
    expect(l.f1).toEqual({ hours: 6, subjects: 2 });
    expect(l.f2).toEqual({ hours: 0, subjects: 0 });
  });
  it("CRT that does not replace the subject changes nothing", async () => {
    seed({ replacesSubjectLoad: false });
    expect((await load()).f1.hours).toBe(7);
  });
  it("a CRT block that has ended no longer reduces the load", async () => {
    seed({ replacesSubjectLoad: true, activeFrom: "2020-01-01", activeTo: "2020-02-01" });
    expect((await load()).f1.hours).toBe(7);
  });
  it("a retired CRT assignment no longer reduces the load", async () => {
    seed({ replacesSubjectLoad: true, isPast: true });
    expect((await load()).f1.hours).toBe(7);
  });
});
