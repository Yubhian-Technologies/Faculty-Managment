import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

// GET /api/college/mid-question-banks on the in-memory Firestore: the faculty Mid Question Bank list. In "The HOD assigns"
// colleges it used to scan "who teaches what" (sections, curriculum, subjects, every teaching assignment) on EVERY call;
// it now uses the same 10-minute copy the SELF-mode list uses. Writes (start / assign / save) still read it fresh.

let fake: FakeFirestore;
let mode: "HOD" | "SELF" = "HOD";
let caller = { uid: "u1", role: "PANEL_MEMBER", collegeId: "c1" };
const facultyOf: Record<string, string> = { u1: "fac1", u2: "fac2", u3: "fac3" };

vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => caller }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async (_db: unknown, _c: string, uid: string) => facultyOf[uid] ?? "" }));
vi.mock("@/lib/exams/midSettings", () => ({ loadMidSettings: async () => ({ midAssignment: mode }) }));

import { GET } from "./route";

const db = () => asFirestore(fake) as unknown as FirebaseFirestore.Firestore;
const T0 = new Date("2026-12-15T05:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0); });
afterAll(() => { vi.useRealTimers(); });

// The 6 documents the teaching scan reads for this world: 2 sections, 1 curriculum row, 1 master subject, 2 teaching assignments.
const TEACHING_SCAN_DOCS = 6;
let collegeNo = 0;

async function seedWorld(): Promise<string> {
  fake = new FakeFirestore({ latencyMs: 0 });
  const c = `c${++collegeNo}`; // a new college id per test: the 10-minute copies are keyed by college
  caller = { ...caller, collegeId: c };
  const col = (name: string) => db().collection("colleges").doc(c).collection(name);
  await col("courses").doc("crs1").set({ name: "B.Tech", catalogId: "cat1", department: "CSE" });
  await col("midBankDeadlines").doc("d1").set({ courseKey: "cat1", courseName: "B.Tech", courseIds: ["crs1"], year: 1, semester: 1, midNumber: 1, deadline: "2026-12-30", extensions: [] });
  await col("sections").doc("secA").set({ courseId: "crs1", year: 1, department: "CSE", name: "CSE-A" });
  await col("sections").doc("secB").set({ courseId: "crs1", year: 1, department: "CSE", name: "CSE-B" });
  await col("subjectSemesterAssignments").doc("ssa1").set({ courseId: "crs1", semester: 1, subjectId: "subM", subjectName: "Maths", subjectCode: "M1" });
  await col("subjects").doc("subM").set({ type: "THEORY", name: "Maths" });
  await col("teachingAssignments").doc("ta1").set({ sectionId: "secA", subjectId: "subM", subjectName: "Maths", subjectCode: "M1", facultyId: "fac1", facultyName: "Fac One", isPast: false });
  await col("teachingAssignments").doc("ta2").set({ sectionId: "secB", subjectId: "subM", subjectName: "Maths", subjectCode: "M1", facultyId: "fac2", facultyName: "Fac Two", isPast: false });
  // The HOD assigned fac1 to prepare Maths for CSE.
  await col("midBankAssignments").doc("as1").set({
    deadlineId: "d1", subjectId: "subM", subjectName: "Maths", subjectCode: "M1", scope: "BRANCH", branch: "CSE", branches: ["CSE"],
    facultyIds: ["fac1"], facultyNames: ["Fac One"], assignedByUid: "hod", assignedByName: "HOD CSE", at: "2026-12-10",
  });
  // fac1's started bank (in progress = a draft), plus a withdrawn bank of someone no longer assigned.
  await col("midQuestionBanks").doc("d1__subM__cse__fac1").set({
    deadlineId: "d1", subjectId: "subM", branch: "CSE", ownerFacultyId: "fac1", ownerName: "Fac One", status: "IN_PROGRESS", completeCount: 3, totalCount: 10,
    sections: [{ sectionId: "secA", sectionName: "CSE-A" }], viewerFacultyIds: ["fac2"], updatedAt: new Date("2026-12-14T00:00:00Z"),
  });
  await col("midQuestionBanks").doc("d1__subM__cse__fac3").set({
    deadlineId: "d1", subjectId: "subM", branch: "CSE", ownerFacultyId: "fac3", ownerName: "Fac Three", status: "COMPLETE", completeCount: 10, totalCount: 10,
    sections: [{ sectionId: "secB", sectionName: "CSE-B" }], withdrawn: { at: "2026-12-12", byUid: "hod", byName: "HOD CSE" },
  });
  return c;
}

const call = async (uid: string) => { caller = { ...caller, uid }; const res = await GET(); expect(res.status).toBe(200); return ((await res.json()) as { items: Record<string, unknown>[] }).items; };
const readsOf = async (fn: () => Promise<unknown>) => { const b = fake.readCount; await fn(); return fake.readCount - b; };

describe("HOD mode: the teaching data is read once per 10 minutes, not on every call", () => {
  beforeEach(async () => { mode = "HOD"; vi.setSystemTime(T0); await seedWorld(); });

  it("the second consecutive call does not repeat the teaching scan", async () => {
    const first = await readsOf(() => call("u1"));
    const second = await readsOf(() => call("u1"));
    // Everything else (deadlines, the deadline's assignments, its banks) is read both times; only the scan is saved.
    expect(first - second).toBe(TEACHING_SCAN_DOCS);
    expect(second).toBeGreaterThan(0);
    // The scan is shared by every faculty member: another caller's first call does not repeat it either.
    const other = await readsOf(() => call("u2"));
    expect(other).toBe(second);
  });

  it("the cached copy ends after 10 minutes, and a teaching change then shows", async () => {
    // fac2 teaches Maths in CSE-B, so sees a read-only card.
    expect((await call("u2")).length).toBe(1);
    // fac2's assignment ends (a teaching-assignment change).
    await db().collection("colleges").doc(caller.collegeId).collection("teachingAssignments").doc("ta2").update({ isPast: true });
    // Within the TTL the cached rows are still used (this is the accepted 10-minute lag).
    expect((await call("u2")).length).toBe(1);
    vi.setSystemTime(new Date(T0.getTime() + 9 * 60_000));
    expect((await call("u2")).length).toBe(1);
    // After the TTL the scan runs again, reads the change, and the card is gone.
    vi.setSystemTime(new Date(T0.getTime() + 10 * 60_000 + 1000));
    const reads = await readsOf(async () => { expect(await call("u2")).toEqual([]); });
    expect(reads).toBeGreaterThanOrEqual(TEACHING_SCAN_DOCS);
  });

  it("the deadline is read fresh: its lock status follows the stored date even while the teaching data is cached", async () => {
    expect(((await call("u1"))[0].deadline as { locked: boolean }).locked).toBe(false);
    await db().collection("colleges").doc(caller.collegeId).collection("midBankDeadlines").doc("d1").update({ deadline: "2026-12-01" }); // already passed
    expect(((await call("u1"))[0].deadline as { locked: boolean }).locked).toBe(true);
  });

  it("each faculty member still gets their own answer from the shared data", async () => {
    // fac1 is assigned: their own bank, nothing else, with the HOD's note.
    const mine = await call("u1");
    expect(mine).toHaveLength(1);
    expect(mine[0].myBank).toMatchObject({ id: "d1__subM__cse__fac1", status: "IN_PROGRESS", completeCount: 3, totalCount: 10 });
    expect(mine[0].sharedBanks).toEqual([]);
    expect(String(mine[0].note)).toContain("Assigned by HOD CSE");
    // fac2 teaches but is not assigned: a read-only card with fac1's draft bank listed, and the withdrawn bank left out.
    const other = await call("u2");
    expect(other).toHaveLength(1);
    expect(other[0].myBank).toBeNull();
    const shared = other[0].sharedBanks as { id: string; status: string }[];
    expect(shared.map((b) => b.id)).toEqual(["d1__subM__cse__fac1"]);
    expect(shared[0].status).toBe("IN_PROGRESS"); // a draft is included
    // fac3 neither teaches nor is assigned: nothing.
    expect(await call("u3")).toEqual([]);
  });
});

describe("SELF mode is unchanged", () => {
  beforeEach(async () => { mode = "SELF"; vi.setSystemTime(T0); await seedWorld(); });

  it("lists each faculty member's own subject with their own bank, shared banks only where they are a viewer", async () => {
    const mine = await call("u1");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ subject: { id: "subM", name: "Maths" }, branch: "CSE" });
    expect((mine[0].myBank as { id: string }).id).toBe("d1__subM__cse__fac1");
    const other = await call("u2");
    expect(other).toHaveLength(1);
    expect(other[0].myBank).toBeNull();
    expect((other[0].sharedBanks as { id: string }[]).map((b) => b.id)).toEqual(["d1__subM__cse__fac1"]); // fac2 is a viewer of it
    expect(await call("u3")).toEqual([]);
  });

  it("still reads the caller's assignments, the deadlines and the deadline's banks (and the cached teaching rows once)", async () => {
    const first = await readsOf(() => call("u1"));
    const second = await readsOf(() => call("u1"));
    expect(first - second).toBe(TEACHING_SCAN_DOCS);
  });
});

describe("write paths keep the fresh read", () => {
  const src = readFileSync(new URL("./route.ts", import.meta.url), "utf8");
  it("the list functions use the cached copy and the start (POST) path uses the uncached one", () => {
    const hod = src.slice(src.indexOf("async function hodModeItems"));
    expect(hod).toContain("bankTeachingForCached(db, collegeId, d)");
    expect(hod).not.toMatch(/\bawait bankTeachingFor\(/);
    const post = src.slice(src.indexOf("export async function POST"), src.indexOf("async function hodModeItems"));
    expect(post).toMatch(/\bbankTeachingFor\(db, session\.collegeId, d\)/);
    expect(post).not.toContain("bankTeachingForCached");
  });
});
