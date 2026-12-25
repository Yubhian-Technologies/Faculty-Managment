import { describe, it, expect, vi, beforeEach } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

// GET / POST /api/college/subjects. Phase 0 of the Subjects hardening plan: pins today's behaviour and the known
// defects (#5, #6, #9). `it.fails` = the behaviour we WANT that the code does not have yet - it passes while the
// defect exists and goes red the day it is fixed (then change it to a plain `it`).

const h = vi.hoisted(() => ({
  db: null as unknown as ReturnType<typeof import("@/test-support/fakeFirestore").asFirestore>,
  session: { collegeId: "c1", uid: "u1", role: "PRINCIPAL", email: "p@x" } as { collegeId: string; uid: string; role: string; email: string },
  guardRoles: [] as string[][],
  guardError: null as Error | null,
  hodScope: { ownDepartmentNames: ["CSE"], childDepartmentNames: [] as string[], managedDepartmentNames: [] as string[] } as unknown,
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    h.guardRoles.push(roles);
    if (h.guardError) throw h.guardError;
    return h.session;
  },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/timetable/catalogSubjects", () => ({ expireCatalogSubjects: vi.fn() }));
vi.mock("@/lib/departments/scope", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/departments/scope")>()),
  getHodDepartmentScope: async () => h.hodScope,
}));

import { GET, POST } from "./route";

const C = "colleges/c1";
const subj = (over: Record<string, unknown> = {}) => ({
  category: "PCC", name: "Data Structures", code: "CS201", regulation: "R20", courseId: "c-cse", catalogId: "cat1",
  lectureHours: 3, tutorialHours: 0, practicalHours: 0, hoursPerWeek: 3, credits: 3, type: "THEORY", isActive: true, ...over,
});
function seed() {
  const f = new FakeFirestore();
  f.seed(`${C}/courseCatalog/cat1`, { name: "B.Tech", regulations: ["R20", "R23"] });
  f.seed(`${C}/courses/c-cse`, { name: "B.Tech", catalogId: "cat1", departmentId: "cse", isActive: true });
  f.seed(`${C}/courses/c-it`, { name: "B.Tech", catalogId: "cat1", departmentId: "it", isActive: true });
  f.seed(`${C}/courses/c-mba`, { name: "MBA", catalogId: "cat2", departmentId: "mba", isActive: true });
  f.seed(`${C}/subjects/s1`, subj({ name: "Zoology", code: "ZO1" }));
  f.seed(`${C}/subjects/s2`, subj({ name: "Algorithms", code: "CS202", courseId: "c-it" }));
  f.seed(`${C}/subjects/s3`, subj({ name: "Marketing", code: "MB1", courseId: "c-mba", catalogId: "cat2" }));
  f.seed(`${C}/subjects/s4`, subj({ name: "No Regulation", code: "NR1", regulation: undefined }));
  return f;
}
const get = (qs = "") => GET(new Request(`http://app.test/api/college/subjects${qs}`));
const post = (body: unknown) => POST(new Request("http://app.test/api/college/subjects", { method: "POST", body: JSON.stringify(body) }));
const names = async (res: Response) => ((await res.json()).subjects as { name: string }[]).map((s) => s.name);

let fake: FakeFirestore;
beforeEach(() => {
  fake = seed();
  h.db = asFirestore(fake);
  h.session = { collegeId: "c1", uid: "u1", role: "PRINCIPAL", email: "p@x" };
  h.guardRoles = [];
  h.guardError = null;
  h.hodScope = { ownDepartmentNames: ["CSE"], childDepartmentNames: [], managedDepartmentNames: [] };
});

describe("GET /subjects - filters", () => {
  it("one course, sorted by name", async () => {
    expect(await names(await get("?courseId=c-cse"))).toEqual(["No Regulation", "Zoology"]);
  });

  it("a catalog course finds the subjects of every sibling department's Course doc", async () => {
    expect(await names(await get("?catalogId=cat1"))).toEqual(["Algorithms", "No Regulation", "Zoology"]);
  });

  it("an unknown catalog is an empty list, not an error", async () => {
    const res = await get("?catalogId=nope");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ subjects: [], academicYears: [] });
  });

  it("with a course, the regulation is an exact match inside the query - a subject with no regulation is left out", async () => {
    fake.seed(`${C}/subjects/s5`, subj({ name: "Old Reg", code: "OR1", regulation: "R15" }));
    // The route's comment says a subject with no regulation "still matches any filter", but for a course-scoped
    // request the equality is pushed into Firestore first, so that leniency never gets to apply.
    expect(await names(await get("?courseId=c-cse&regulation=R20"))).toEqual(["Zoology"]);
  });

  it("without a course, a subject with no regulation still matches (the in-memory leniency)", async () => {
    fake.seed(`${C}/subjects/s5`, subj({ name: "Old Reg", code: "OR1", regulation: "R15" }));
    const listed = await names(await get("?regulation=R20"));
    expect(listed).toContain("No Regulation");
    expect(listed).not.toContain("Old Reg");
  });

  it("an HOD sees the subjects filed under their own department", async () => {
    h.session = { collegeId: "c1", uid: "h1", role: "HOD", email: "h@x" };
    fake.seed(`${C}/subjects/legacy1`, { name: "Legacy CSE", department: "CSE", code: "L1" });
    fake.seed(`${C}/subjects/legacy2`, { name: "Legacy MECH", department: "MECH", code: "L2" });
    expect(await names(await get())).toEqual(["Legacy CSE"]);
  });
});

describe("GET /subjects - known defects", () => {
  it.fails("#5 an HOD whose department scope resolves to nothing sees no subjects", async () => {
    h.session = { collegeId: "c1", uid: "h1", role: "HOD", email: "h@x" };
    h.hodScope = { ownDepartmentNames: [], childDepartmentNames: [], managedDepartmentNames: [] };
    // Today no department filter is added at all, so this HOD gets the whole college's subjects.
    expect(await names(await get())).toEqual([]);
  });

  it("#6 CURRENT BEHAVIOUR: a college-wide list is cut at 500 with no sign that it was cut", async () => {
    for (let i = 0; i < 520; i++) fake.seed(`${C}/subjects/bulk${i}`, subj({ name: `Bulk ${i}`, code: `B${i}` }));
    const body = await (await get()).json();
    expect(body.subjects).toHaveLength(500);
    expect(Object.keys(body).sort()).toEqual(["academicYears", "subjects"]); // no nextCursor / truncated flag
  });

  it.fails("#9 two non-teaching subjects that share a code are both listed when the session filter is on", async () => {
    // Counselling / Library / Sports legitimately share one code across semesters (nonTeaching.ts).
    fake.seed(`${C}/subjects/n1`, subj({ name: "Counselling I", code: "CNS", type: "NON_TEACHING", isNonTeachingLoad: true, academicYear: "2026-27" }));
    fake.seed(`${C}/subjects/n2`, subj({ name: "Counselling II", code: "CNS", type: "NON_TEACHING", isNonTeachingLoad: true, academicYear: "2026-27" }));
    const res = await get("?courseId=c-cse&academicYear=2026-27&regulations=R20");
    const listed = (await names(res)).filter((n) => n.startsWith("Counselling"));
    expect(listed).toEqual(["Counselling I", "Counselling II"]); // today the second is dropped by the code de-duplication
  });

  it("#9 teaching subjects that repeat a code across sessions are still de-duplicated (behaviour to keep)", async () => {
    fake.seed(`${C}/subjects/t1`, subj({ name: "Maths A", code: "MA1", academicYear: "2026-27" }));
    fake.seed(`${C}/subjects/t2`, subj({ name: "Maths B", code: "MA1", academicYear: "2026-27" }));
    const listed = (await names(await get("?courseId=c-cse&academicYear=2026-27&regulations=R20"))).filter((n) => n.startsWith("Maths"));
    expect(listed).toHaveLength(1);
  });
});

describe("POST /subjects", () => {
  const body = (over: Record<string, unknown> = {}) => ({
    courseId: "c-cse", regulation: "R20", category: "PCC", name: "Compilers", code: "CS301",
    lectureHours: 3, tutorialHours: 0, practicalHours: 0, credits: 3, ...over,
  });

  it("creates one master subject and returns its id", async () => {
    const res = await post(body());
    expect(res.status).toBe(201);
    const { id } = await res.json();
    expect(fake.read(`${C}/subjects/${id}`)).toMatchObject({ code: "CS301", regulation: "R20", courseId: "c-cse", catalogId: "cat1", isActive: true });
  });

  it("asks for a course and a regulation first", async () => {
    expect((await post(body({ courseId: undefined }))).status).toBe(400);
    expect((await post(body({ regulation: " " }))).status).toBe(400);
  });

  it("a repeated code is 409, a bad number is 400, and nothing is saved", async () => {
    await post(body());
    expect((await post(body({ name: "Other" }))).status).toBe(409);
    expect((await post(body({ code: "CS999", credits: "abc" }))).status).toBe(400);
    expect([...fake.docs.keys()].filter((k) => k.startsWith(`${C}/subjects/`) && fake.read(k)!.name === "Other")).toHaveLength(0);
  });

  it("a regulation the course does not have is refused", async () => {
    const res = await post(body({ regulation: "R99" }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/R99/);
  });
});

describe("who may call it", () => {
  it("POST asks for exactly the curriculum roles", async () => {
    await post({});
    expect(h.guardRoles[0]).toEqual(["PRINCIPAL", "VICE_PRINCIPAL", "SUPER_ADMIN", "ACADEMICS"]);
  });

  it("GET is read-only for staff - it never asks for a write role", async () => {
    await get("?courseId=c-cse");
    expect(h.guardRoles[0]).toContain("HOD");
    expect(h.guardRoles[0]).not.toContain("STUDENT");
  });

  it("a failed guard is a 401 with the standard message, for GET and POST", async () => {
    h.guardError = new Error("UNAUTHORIZED");
    for (const res of [await get("?courseId=c-cse"), await post({})]) {
      expect(res.status).toBe(401);
      expect((await res.json()).error).toBe("You do not have access, or your session has expired. Sign in again to continue.");
    }
  });
});
