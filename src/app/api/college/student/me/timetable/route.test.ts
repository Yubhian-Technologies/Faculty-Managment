import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { seedStudentWorld, SUNDAY, WEDNESDAY } from "@/test-support/studentSectionWorld";
import { resolveCollegeAcademicYear } from "@/lib/college/collegeAcademicYear";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";

// GET /api/college/student/me/timetable on the in-memory Firestore. The responses are recorded as snapshots from the
// implementation that read the section's documents through a per-instance cache; they must stay identical when the
// shared section-level data moves behind lib/students/sectionCore.ts.

let fake: FakeFirestore;
let caller = { uid: "u1", role: "STUDENT", collegeId: "c1" };
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => caller }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));

// How the fleet-wide cache behaves (see test-support/fleetCacheMock.ts).
const cacheMode = vi.hoisted(() => ({ mode: "real" as "real" | "json" | "fail" | "garbage" | "throws" | "hang", generation: 0, store: new Map<string, { exp: number; json: string }>(), gets: [] as string[], sets: [] as string[], keys: [] as string[], tags: [] as string[][], dropSets: [] as string[], background: [] as unknown[], afterUnavailable: false, hangPrefixes: [] as string[] }));
vi.mock("@/lib/cache/sharedCache", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).fleetCacheModule(await importOriginal<typeof import("@/lib/cache/sharedCache")>(), cacheMode));
vi.mock("next/server", async (importOriginal) => (await import("@/test-support/fleetCacheMock")).nextServerModule(await importOriginal<typeof import("next/server")>(), cacheMode));

let removeContext: () => void;
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); removeContext = startRequestScope(cacheMode); });
afterAll(() => { vi.useRealTimers(); removeContext(); });

async function fresh() {
  vi.resetModules();
  cacheMode.generation++; // a new server instance: its own per-instance copy
  const { GET } = await import("./route");
  return async (uid: string, query = "", collegeId = "c1") => {
    caller = { uid, role: "STUDENT", collegeId };
    const res = await GET(new Request(`http://x/api/college/student/me/timetable${query}`));
    const body = (await res.json()) as Record<string, unknown>;
    await settleBackground(cacheMode);
    return { status: res.status, body };
  };
}

type SlotOut = { id: string; subjectName: string; subjectCode?: string; shortCode?: string; subjectType?: string; cellColor?: string; substituteFacultyName?: string };
const slotsOf = (body: Record<string, unknown>) => body.slots as SlotOut[];

describe("student/me/timetable", () => {
  beforeEach(() => { vi.setSystemTime(WEDNESDAY); fake = new FakeFirestore({ latencyMs: 0 }); cacheMode.mode = "real"; cacheMode.store.clear(); cacheMode.gets = []; cacheMode.sets = []; });

  it("the section's current-semester week with subject details, assignments and curriculum order", async () => {
    seedStudentWorld(fake, { labSettings: "none" });
    const get = await fresh();
    const { status, body } = await get("u1");
    expect(status).toBe(200);
    expect(body).toMatchSnapshot();
    // 6 days x 7 periods + the older academic year's slot (this route has never filtered by academic year); the other semester's slot is left out.
    expect(slotsOf(body)).toHaveLength(43);
    expect(slotsOf(body).map((s) => s.id)).toContain("secA_WED_old_year");
    expect(slotsOf(body).map((s) => s.id)).not.toContain("secA_WED_old_sem");
  });

  it("direct timing: resolved semester and available semesters come from the timing", async () => {
    seedStudentWorld(fake);
    const get = await fresh();
    const { body } = await get("u1");
    expect(body.resolvedSemester).toBe(3);
    expect((body.availableSemesters as unknown[]).length).toBe(2);
    // a requested semester that is configured is used, one that is not is ignored
    expect((await get("u1", "?semester=4")).body.resolvedSemester).toBe(4);
    expect((await get("u1", "?semester=9")).body.resolvedSemester).toBe(3);
  });

  it("inherited timing (a sub-department section)", async () => {
    seedStudentWorld(fake);
    const get = await fresh();
    const { body } = await get("u4");
    expect(body).toMatchSnapshot();
    expect((body.timing as { courseId: string }).courseId).toBe("cBS");
    expect(body.resolvedSemester).toBe(1);
  });

  it("Sunday gives the same weekly view", async () => {
    vi.setSystemTime(SUNDAY);
    seedStudentWorld(fake);
    const get = await fresh();
    const { body } = await get("u1");
    expect(body).toMatchSnapshot();
  });

  it("lab settings do not change this route (it never filters by lab batch)", async () => {
    seedStudentWorld(fake, { labSettings: "split" });
    const get = await fresh();
    const one = (await get("u1")).body;
    const two = (await get("u2")).body;
    expect(slotsOf(one).map((s) => s.id)).toEqual(slotsOf(two).map((s) => s.id));
    expect(one).toMatchSnapshot();
  });

  it("elective periods show only the student's own batch; mid-scoped and CRT-dated slots are NOT date-filtered here", async () => {
    seedStudentWorld(fake, { extras: true });
    const year = await resolveCollegeAcademicYear(asFirestore(fake), "c1");
    fake.seed("colleges/c1/openElectiveEnrollments/en1", { studentId: "s2", academicYear: year, semester: 3, groupId: "g1", subjectId: "el1", electiveBatch: "E1" });
    const get = await fresh();
    const s1 = (await get("u1")).body; // not enrolled
    const s2 = (await get("u2")).body; // enrolled in E1
    const names1 = slotsOf(s1).map((s) => s.subjectName);
    const names2 = slotsOf(s2).map((s) => s.subjectName);
    expect(names1).not.toContain("Elective One");
    expect(names1).not.toContain("Elective Two");
    expect(names2).toContain("Elective One");
    expect(names2).not.toContain("Elective Two");
    for (const n of ["Mid One Only", "Mid Two Only", "CRT", "CRT Later", "CRT Earlier"]) expect(names2).toContain(n);
    expect(s2).toMatchSnapshot("enrolled");
    expect(s1).toMatchSnapshot("not enrolled");
  });

  it("a leave substitute is attached to its slot", async () => {
    seedStudentWorld(fake, { substitution: true });
    const get = await fresh();
    const { body } = await get("u1");
    expect(slotsOf(body).find((s) => s.id === "secA_WED_2")?.substituteFacultyName).toBe("Sub Teacher");
    expect(body).toMatchSnapshot();
  });

  it("another section's student gets that section", async () => {
    seedStudentWorld(fake, { labSettings: "split" });
    const get = await fresh();
    const a = (await get("u1")).body;
    const b = (await get("u3")).body;
    expect((a.section as { id: string }).id).toBe("secA");
    expect((b.section as { id: string }).id).toBe("secB");
    expect(slotsOf(b).every((s) => s.id.startsWith("secB_"))).toBe(true);
    expect(b).toMatchSnapshot("section B");
  });

  it("password change, unlinked login and a student with no section", async () => {
    seedStudentWorld(fake);
    const get = await fresh();
    expect((await get("u5")).status).toBe(403);
    expect((await get("u99")).body).toMatchSnapshot("unlinked");
    expect((await get("u6")).body).toMatchSnapshot("no section");
  });

  it("answers identically whether the shared cache is a per-instance copy, JSON between instances, failing or returning unusable data", async () => {
    const worlds = [
      { labSettings: "split" as const, extras: true, substitution: true },
      { labSettings: "none" as const },
    ];
    for (const world of worlds) {
      const answers: Record<string, unknown[]> = {};
      for (const mode of ["real", "json", "json-again", "fail", "garbage"] as const) {
        cacheMode.mode = mode === "json-again" ? "json" : mode;
        if (mode !== "json-again") cacheMode.store.clear();
        fake = new FakeFirestore({ latencyMs: 0 });
        seedStudentWorld(fake, world);
        const year = await resolveCollegeAcademicYear(asFirestore(fake), "c1");
        fake.seed("colleges/c1/openElectiveEnrollments/en1", { studentId: "s2", academicYear: year, semester: 3, groupId: "g1", subjectId: "el1", electiveBatch: "E1" });
        const get = await fresh();
        answers[mode] = [];
        for (const [uid, query] of [["u1", ""], ["u2", ""], ["u3", ""], ["u4", ""], ["u1", "?semester=4"], ["u5", ""], ["u6", ""], ["u99", ""]]) answers[mode].push(await get(uid, query));
      }
      for (const mode of ["json", "json-again", "fail", "garbage"]) expect(answers[mode]).toEqual(answers.real);
    }
  });
});
