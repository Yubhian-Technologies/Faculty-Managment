import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// GET /api/college/students?sectionId=<id> - the Principal / VP / College Admin / College Office section roster
// (components/academics/SectionRoster.tsx): the section itself plus ONLY its own students, matched the canonical way
// (department or secondaryDepartment + name + year + course, alumni left out). Real route against an in-memory fake.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  session: null as null | { collegeId: string; uid: string; role: string },
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!h.session) throw new Error("UNAUTHORIZED");
    if (roles.length && !roles.includes(h.session.role)) throw new Error("UNAUTHORIZED");
    return h.session;
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db, getAdminAuth: async () => ({}) }));

import { GET } from "./route";

const C = "colleges/c1";
const get = (qs: string) => GET(new Request(`http://localhost/api/college/students?${qs}`));
const student = (over: Record<string, unknown>) => ({ status: "REGULAR", year: 2, courseId: "btech", ...over });

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.session = { collegeId: "c1", uid: "p1", role: "PRINCIPAL" };
  h.db = new FakeFirestore({
    [`${C}/sections/secA`]: { name: "CE-A", department: "CIVIL", year: 2, courseId: "btech", courseName: "B.Tech", batch: "2025-2029" },
    // In the section: by department, and a shared-first-year style student by secondaryDepartment.
    [`${C}/students/s1`]: student({ name: "Bhavya", rollNumber: "R2", department: "CIVIL", section: "CE-A" }),
    [`${C}/students/s2`]: student({ name: "Anitha", rollNumber: "R1", department: "BASIC SCIENCE", secondaryDepartment: "CIVIL", section: "CE-A" }),
    // Not in it: same name in another department / year / course, an alumna, another section.
    [`${C}/students/x1`]: student({ name: "Other Dept", rollNumber: "X1", department: "MECH", section: "CE-A" }),
    [`${C}/students/x2`]: student({ name: "Other Year", rollNumber: "X2", department: "CIVIL", section: "CE-A", year: 3 }),
    [`${C}/students/x3`]: student({ name: "Other Course", rollNumber: "X3", department: "CIVIL", section: "CE-A", courseId: "mtech" }),
    [`${C}/students/x4`]: student({ name: "Alumna", rollNumber: "X4", department: "CIVIL", section: "CE-A", status: "GRADUATED" }),
    [`${C}/students/x5`]: student({ name: "Other Section", rollNumber: "X5", department: "CIVIL", section: "CE-B" }),
    "colleges/c2/sections/secZ": { name: "CE-A", department: "CIVIL", year: 2, courseId: "btech" },
  });
});

describe("section roster by id", () => {
  it("returns the section and only its own students, in list order", async () => {
    const res = await get("sectionId=secA");
    expect(res.status).toBe(200);
    const body = await res.json() as { section: { id: string; name: string }; students: { id: string }[] };
    expect(body.section).toMatchObject({ id: "secA", name: "CE-A", department: "CIVIL", year: 2 });
    expect(body.students.map((s) => s.id)).toEqual(["s2", "s1"]);
  });

  it("works the same for the College Office (view only) and the Vice Principal", async () => {
    for (const role of ["COLLEGE_OFFICE", "VICE_PRINCIPAL"]) {
      h.session = { collegeId: "c1", uid: "u", role };
      const body = await (await get("sectionId=secA")).json() as { students: { id: string }[] };
      expect(body.students.map((s) => s.id).sort()).toEqual(["s1", "s2"]);
    }
  });

  it("a missing section, or one of another college, is 404", async () => {
    expect((await get("sectionId=nope")).status).toBe(404);
    expect((await get("sectionId=secZ")).status).toBe(404);
  });

  it("the old name + year request is unchanged (every same-named section of that year)", async () => {
    const body = await (await get("section=CE-A&year=2")).json() as { students: { id: string }[] };
    expect(body.students.map((s) => s.id).sort()).toEqual(["s1", "s2", "x1", "x3", "x4"]);
  });
});
