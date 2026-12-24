import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { seedStudentWorld, SUNDAY, WEDNESDAY } from "@/test-support/studentSectionWorld";
import { startRequestScope, settleBackground } from "@/test-support/fleetCacheMock";

// GET /api/college/student/me/today on the in-memory Firestore. These responses are recorded as snapshots from the
// implementation that read every section-level document on every request; they must stay identical when the
// section-level reads move behind a shared cache (lib/students/sectionCore.ts).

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

/** A fresh server instance: every module-level cache starts empty. */
async function fresh() {
  vi.resetModules();
  cacheMode.generation++; // a new server instance: its own per-instance copy
  const { GET } = await import("./route");
  return async (uid: string, collegeId = "c1") => {
    caller = { uid, role: "STUDENT", collegeId };
    const res = await GET();
    const body = (await res.json()) as Record<string, unknown>;
    await settleBackground(cacheMode);
    return { status: res.status, body };
  };
}

const codes = (body: Record<string, unknown>) => (body.periods as { periodNumber: number; code: string; labBatch: string; faculty: string }[]).map((p) => `${p.periodNumber}:${p.code}${p.labBatch ? `[${p.labBatch}]` : ""}`);

describe("student/me/today", () => {
  beforeEach(() => { vi.setSystemTime(WEDNESDAY); fake = new FakeFirestore({ latencyMs: 0 }); cacheMode.mode = "real"; cacheMode.store.clear(); cacheMode.gets = []; cacheMode.sets = []; });

  it("a normal Wednesday, direct timing, no lab settings (every lab is for the whole section)", async () => {
    seedStudentWorld(fake, { labSettings: "none" });
    const get = await fresh();
    const { status, body } = await get("u1");
    expect(status).toBe(200);
    expect(body).toMatchSnapshot();
    expect(codes(body)).toEqual(["1:S-m1", "2:S-m2", "3:S-m3", "4:S-m4", "5:S-l1", "6:S-l1", "7:S-l2"]);
  });

  it("lab split: each batch sees its own lab periods, two lab settings documents", async () => {
    seedStudentWorld(fake, { labSettings: "split" });
    const get = await fresh();
    const one = await get("u1"); // Batch 1
    const two = await get("u2"); // Batch 2
    expect(one.body).toMatchSnapshot("batch 1");
    expect(two.body).toMatchSnapshot("batch 2");
    expect(codes(one.body).filter((c) => c.includes("["))).toEqual(["5:S-l1[Batch 1]"]);
    expect(codes(two.body).filter((c) => c.includes("["))).toEqual(["6:S-l1[Batch 2]", "7:S-l2[Batch 2]"]);
  });

  it("inherited timing (a sub-department section with no timing row of its own)", async () => {
    seedStudentWorld(fake);
    const get = await fresh();
    const { status, body } = await get("u4");
    expect(status).toBe(200);
    expect(body).toMatchSnapshot();
    expect(body.hasTiming).toBe(true);
  });

  it("Sunday has no timetable", async () => {
    vi.setSystemTime(SUNDAY);
    seedStudentWorld(fake);
    const get = await fresh();
    const { body } = await get("u1");
    expect(body).toMatchSnapshot();
    expect(body.periods).toEqual([]);
    expect(body.day).toBeNull();
  });

  it("mid-scoped and CRT-dated slots are filtered by the date; electives are not filtered here", async () => {
    seedStudentWorld(fake, { extras: true, labSettings: "none" });
    const get = await fresh();
    const { body } = await get("u1");
    expect(body).toMatchSnapshot();
    const names = (body.periods as { subjectName: string }[]).map((p) => p.subjectName);
    expect(names).toContain("Mid One Only");
    expect(names).not.toContain("Mid Two Only");
    expect(names).toContain("CRT");
    expect(names).not.toContain("CRT Later");
    expect(names).not.toContain("CRT Earlier");
    // The slot named a subject filed under another course: its short code still comes from that subject.
    expect((body.periods as { subjectName: string; code: string }[]).find((p) => p.subjectName === "CRT")?.code).toBe("CRT");
    // An elective period shows both batches' subjects (this route has never filtered electives).
    expect(names).toContain("Elective One");
    expect(names).toContain("Elective Two");
    // A subject with no short code falls back to its code.
    expect((body.periods as { subjectName: string; code: string }[]).find((p) => p.subjectName === "Elective One")?.code).toBe("EL1");
  });

  it("an Honors / Minor period shows only to the students who opted in; other students of the section do not see it", async () => {
    seedStudentWorld(fake, { labSettings: "none" });
    fake.seed("colleges/c1/subjects/hm1", { courseId: "cCSE", name: "Honors Subject", code: "HON1", shortCode: "H-1", type: "THEORY" });
    fake.seed("colleges/c1/timetableSlots/secA_WED_3_prog", {
      sectionId: "secA", day: "WED", periodNumber: 3, subjectId: "hm1", subjectName: "Honors Subject", facultyId: "fh", facultyName: "Faculty H",
      courseId: "cCSE", year: 2, semester: 3, assignmentId: "as_prog", electiveGroupId: "prog_hm1_d1", electiveBatch: "1", programme: "HONORS",
    });
    fake.seed("colleges/c1/openElectiveEnrollments/e1", {
      studentId: "s1", groupId: "prog_hm1_d1", subjectId: "hm1", programme: "HONORS", electiveBatch: "1", academicYear: "2026-27", semester: 3,
    });
    const get = await fresh();
    const opted = (await get("u1")).body;
    const other = (await get("u2")).body;
    const names = (b: Record<string, unknown>) => (b.periods as { subjectName: string }[]).map((p) => p.subjectName);
    expect(names(opted)).toContain("Honors Subject");
    expect(names(other)).not.toContain("Honors Subject");
    // Everything else of the day is unchanged for both.
    expect(codes(other)).toEqual(["1:S-m1", "2:S-m2", "3:S-m3", "4:S-m4", "5:S-l1", "6:S-l1", "7:S-l2"]);
    expect(names(opted).filter((n) => n !== "Honors Subject")).toEqual(names(other));
  });

  it("an Honors / Minor period is hidden when the student's enrolment is for another class or semester", async () => {
    seedStudentWorld(fake, { labSettings: "none" });
    fake.seed("colleges/c1/timetableSlots/secA_WED_3_prog", {
      sectionId: "secA", day: "WED", periodNumber: 3, subjectId: "hm1", subjectName: "Honors Subject", facultyId: "fh",
      courseId: "cCSE", year: 2, semester: 3, assignmentId: "as_prog", electiveGroupId: "prog_hm1_d1", electiveBatch: "1", programme: "HONORS",
    });
    fake.seed("colleges/c1/openElectiveEnrollments/e1", { studentId: "s1", groupId: "prog_other", subjectId: "hm1", programme: "MINOR", electiveBatch: "1", academicYear: "2026-27", semester: 3 });
    fake.seed("colleges/c1/openElectiveEnrollments/e2", { studentId: "s1", groupId: "prog_hm1_d1", subjectId: "hm1", programme: "HONORS", electiveBatch: "1", academicYear: "2026-27", semester: 4 });
    const get = await fresh();
    const names = ((await get("u1")).body.periods as { subjectName: string }[]).map((p) => p.subjectName);
    expect(names).not.toContain("Honors Subject");
  });

  it("a leave substitute shows on the period", async () => {
    seedStudentWorld(fake, { substitution: true });
    const get = await fresh();
    const { body } = await get("u1");
    expect(body).toMatchSnapshot();
    const p2 = (body.periods as { periodNumber: number; faculty: string; isSubstitute: boolean }[]).find((p) => p.periodNumber === 2);
    expect(p2).toMatchObject({ isSubstitute: true, faculty: "Sub Teacher" });
  });

  it("another section's student gets their own periods; both are the same fixture", async () => {
    seedStudentWorld(fake, { labSettings: "split", substitution: true });
    const get = await fresh();
    const a = await get("u1");
    const b = await get("u3");
    expect(a.body.className).not.toBe(b.body.className);
    expect(b.body).toMatchSnapshot("section B");
    // Section B's lab is "no batch": every lab period is for the whole section.
    expect(codes(b.body).filter((c) => c.includes("l1")).length).toBe(2);
  });

  it("a student whose password must be changed is refused; an unlinked login and a student with no section get empty answers", async () => {
    seedStudentWorld(fake);
    const get = await fresh();
    expect((await get("u5")).status).toBe(403);
    const unlinked = await get("u99");
    expect(unlinked.body.student).toBeNull();
    expect(unlinked.body).toMatchSnapshot("unlinked");
    const noSection = await get("u6");
    expect(noSection.body).toMatchSnapshot("no section");
    expect(noSection.body.hasSection).toBe(false);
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
        if (mode !== "json-again") cacheMode.store.clear(); // json-again = a second server instance, the shared copy already warm
        fake = new FakeFirestore({ latencyMs: 0 });
        seedStudentWorld(fake, world);
        const get = await fresh();
        answers[mode] = [];
        for (const uid of ["u1", "u2", "u3", "u4", "u5", "u6", "u99"]) answers[mode].push(await get(uid));
      }
      for (const mode of ["json", "json-again", "fail", "garbage"]) expect(answers[mode]).toEqual(answers.real);
    }
  });
});
