import { beforeEach, describe, expect, it, vi } from "vitest";
import { initializeApp, getApps, getApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

// Moving a section on a REAL Firestore (the local emulator), through the REAL Edit Section route: nothing keeps the old
// department, a same-named section elsewhere is untouched, a stopped move is finished by Retry, and the journal puts
// everything back. Skipped unless the emulator runs:
//   firebase emulators:exec --only firestore --project demo-ys "npx vitest run src/lib/sections/sectionRelocate.emulator.test.ts"

const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const fail = { inChunks: 0 };

vi.mock("@/lib/firebase/admin", () => {
  const app = () => (getApps().length ? getApp() : initializeApp({ projectId: "demo-ys" }));
  return { getAdminDb: () => getFirestore(app()), getAdminAuth: async () => { throw new Error("Auth must not be used"); } };
});
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ uid: "u1", email: "admin@x.test", role: "SUPER_ADMIN", realRole: "SUPER_ADMIN", roles: ["SUPER_ADMIN"], collegeId: "c-section-move" }),
  isDepartmentOffice: () => false,
}));
// The engine reads the students' own copies with getInChunks AFTER the students are moved: a move stopping there.
vi.mock("@/lib/firestore/inQuery", async (original) => {
  const real = await original<typeof import("@/lib/firestore/inQuery")>();
  return {
    ...real,
    getInChunks: ((...args: Parameters<typeof real.getInChunks>) => {
      if (fail.inChunks > 0) { fail.inChunks--; throw new Error("injected failure"); }
      return real.getInChunks(...args);
    }) as typeof real.getInChunks,
  };
});

const C = "c-section-move";

describe.skipIf(!EMULATOR)("Section move: everything follows, a stopped move is finished, the journal undoes it (real Firestore)", () => {
  const db = () => getFirestore(getApps().length ? getApp() : initializeApp({ projectId: "demo-ys" }));
  const college = () => db().collection("colleges").doc(C);
  const col = (n: string) => college().collection(n);
  const get = async (n: string, id: string) => (await col(n).doc(id).get()).data() ?? {};

  const COLLECTIONS = [
    "departments", "courses", "sections", "students", "studentFees", "studentAttendance", "teachingAssignments",
    "timetableSlots", "approvalRequests", "leaveRequests", "auditLogs", "sectionKeys", "sectionMoveJournal",
  ];
  const MOVED = ["sections", "students", "studentFees", "studentAttendance", "teachingAssignments", "timetableSlots", "approvalRequests", "leaveRequests"];

  async function clear() {
    for (const id of ["st1", "st2"]) for (const d of (await col("students").doc(id).collection("departmentHistory").get()).docs) await d.ref.delete();
    for (const n of COLLECTIONS) for (const d of (await col(n).get()).docs) await d.ref.delete();
  }

  async function seed() {
    await clear();
    await col("departments").doc("p").set({ name: "ENGG", code: "EN" });
    await col("departments").doc("d1").set({ name: "CSE", code: "CSE", parentDepartmentId: "p", assignedYears: [2] });
    await col("departments").doc("d2").set({ name: "IT", code: "IT", parentDepartmentId: "p", assignedYears: [2] });
    await col("courses").doc("c1").set({ name: "B.Tech", departmentId: "p", durationYears: 4 });
    const section = { name: "A", department: "CSE", departmentId: "d1", courseId: "c1", year: 2 };
    await col("sections").doc("s1").set(section);
    await col("sections").doc("sibling").set({ ...section, department: "ECE", departmentId: "d3" });
    const student = { section: "A", department: "CSE", departmentId: "d1", courseId: "c1", year: 2, status: "REGULAR" };
    await col("students").doc("st1").set({ ...student, name: "One" });
    await col("students").doc("st2").set({ ...student, name: "Two" });
    await col("students").doc("other").set({ ...student, department: "ECE", departmentId: "d3", name: "Other" });
    await col("studentFees").doc("f1").set({ studentId: "st1", section: "A", department: "CSE", year: 2 });
    const flat = { sectionId: "s1", sectionName: "A", department: "CSE", departmentId: "d1", year: 2, courseId: "c1" };
    await col("studentAttendance").doc("a1").set(flat);
    await col("teachingAssignments").doc("t1").set({ ...flat, facultyId: "f" });
    await col("timetableSlots").doc("ts1").set({ sectionId: "s1", department: "CSE", year: 2, courseId: "c1" });
    await col("timetableSlots").doc("ts2").set({ sectionId: "sibling", department: "ECE", year: 2, courseId: "c1" });
    await col("approvalRequests").doc("r1").set({
      kind: "STUDENT_PERMISSION", version: 1,
      payload: { studentIds: ["st1"], students: [{ id: "st1", department: "CSE", section: "A", year: 2 }], sectionKeys: ["A|2"] },
    });
    await col("leaveRequests").doc("l1").set({ periodSubstitutions: [{ sectionId: "s1", sectionName: "A", department: "CSE" }, { sectionId: "sibling", department: "ECE" }] });
  }

  const snapshot = async () => {
    const out: Record<string, unknown> = {};
    for (const n of MOVED) for (const d of (await col(n).get()).docs) out[`${n}/${d.id}`] = d.data();
    return out;
  };

  async function patch(body: unknown) {
    const { PATCH } = await import("@/app/api/college/sections/[id]/route");
    const res = await PATCH(
      new Request("http://localhost/x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      { params: Promise.resolve({ id: "s1" }) },
    );
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  }

  const stillOnCse = async () => Object.entries(await snapshot())
    .filter(([path]) => !path.endsWith("/sibling") && !path.endsWith("/other") && !path.endsWith("/ts2"))
    // The sibling's substitution inside the shared leave request is its own.
    .filter(([path, data]) => JSON.stringify(data, (k, v) => (v?.sectionId === "sibling" ? null : v)).includes('"CSE"') || path === "never")
    .map(([path]) => path);

  beforeEach(async () => { fail.inChunks = 0; await seed(); });

  it("a preview counts and writes nothing", async () => {
    const before = await snapshot();
    const r = await patch({ departmentId: "d2", dryRun: true });
    expect(r.status).toBe(200);
    expect(r.body.preview).toMatchObject({ students: 2 });
    expect(await snapshot()).toEqual(before);
  });

  it("moves every record and leaves the same-named section alone, then the journal puts it all back", async () => {
    const before = await snapshot();
    const r = await patch({ departmentId: "d2" });
    expect(r.status).toBe(200);
    expect(await get("sections", "s1")).toMatchObject({ department: "IT" });
    expect((await get("sections", "s1")).pendingMove).toBeUndefined();
    expect(await stillOnCse()).toEqual([]);
    expect(await get("students", "other")).toMatchObject({ department: "ECE" });
    expect(await get("timetableSlots", "ts2")).toMatchObject({ department: "ECE" });
    expect((await get("approvalRequests", "r1")).version).toBe(2);

    const { undoSectionMove } = await import("@/lib/sections/sectionRelocate");
    const moveId = (await col("sectionMoveJournal").limit(1).get()).docs[0].get("moveId") as string;
    await undoSectionMove(db(), C, moveId);
    expect(await snapshot()).toEqual(before);
  });

  it("a move that stops keeps the section where it was until Retry finishes it", async () => {
    fail.inChunks = 2; // both attempts of the request
    const stopped = await patch({ departmentId: "d2" });
    expect(stopped.status).toBe(500);
    expect(stopped.body.code).toBe("MOVE_NOT_FINISHED");
    expect(await get("sections", "s1")).toMatchObject({ department: "CSE" });
    expect((await patch({ departmentId: "d2" })).status).toBe(409);
    const retried = await patch({ retryMove: true });
    expect(retried.status).toBe(200);
    expect(await stillOnCse()).toEqual([]);
  });

  it("refuses a move onto an existing section of that name", async () => {
    await col("sections").doc("taken").set({ name: "A", department: "IT", courseId: "c1", year: 2 });
    expect((await patch({ departmentId: "d2" })).status).toBe(409);
    expect((await get("sections", "s1")).pendingMove).toBeUndefined();
  });
});
