import { beforeEach, describe, expect, it, vi } from "vitest";
import { initializeApp, getApps, getApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

// A section rename on a REAL Firestore (the local emulator), through the REAL Edit Section route
// (sections/[id] PATCH -> lib/sections/sectionRename.ts): every record that copies the name follows, nothing of a
// same-named section of another course / department is touched, a rename that stops part-way loses nothing and is
// finished by Retry, and two renames can never land on one name. Skipped unless the emulator runs:
//   firebase emulators:exec --only firestore --project demo-ys "npx vitest run src/lib/sections/sectionRename.emulator.test.ts"

const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const fail = { inChunks: 0 };

vi.mock("@/lib/firebase/admin", () => {
  const app = () => (getApps().length ? getApp() : initializeApp({ projectId: "demo-ys" }));
  return { getAdminDb: () => getFirestore(app()), getAdminAuth: async () => { throw new Error("Auth must not be used"); } };
});
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ uid: "u1", email: "admin@x.test", role: "SUPER_ADMIN", realRole: "SUPER_ADMIN", roles: ["SUPER_ADMIN"], collegeId: "c-section-rename" }),
  isDepartmentOffice: () => false,
}));
// Failure injection: the engine reads the students' own copies (fee accounts ...) with getInChunks AFTER the students
// are committed and BEFORE the section's own name is written - the worst place for a rename to stop.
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

// Own ids, so this never touches another test's data on a shared emulator.
const C = "c-section-rename";
const L = "l-section-rename";

describe.skipIf(!EMULATOR)("Section rename: everything follows, nothing else moves, a stopped rename is finished (real Firestore)", () => {
  const db = () => getFirestore(getApps().length ? getApp() : initializeApp({ projectId: "demo-ys" }));
  const college = () => db().collection("colleges").doc(C);
  const col = (n: string) => college().collection(n);
  const loc = (n: string) => db().collection("locations").doc(L).collection(n);
  const get = async (n: string, id: string) => (await col(n).doc(id).get()).data() ?? {};

  const COLLEGE_COLLECTIONS = [
    "departments", "courses", "sections", "students", "studentFees", "openElectiveEnrollments", "gatePasses",
    "studentAttendance", "midMarksSheets", "ceaMarks", "teachingAssignments", "leaveRequests", "approvalRequests",
    "auditLogs", "sectionKeys", "labAttendanceAllocations",
  ];

  async function clear() {
    for (const n of COLLEGE_COLLECTIONS) for (const d of (await col(n).get()).docs) await d.ref.delete();
    for (const id of ["st1", "st2", "stM"]) for (const d of (await col("students").doc(id).collection("departmentHistory").get()).docs) await d.ref.delete();
    for (const n of ["sportsEnrollments", "sportsEventParticipants"]) for (const d of (await loc(n).get()).docs) await d.ref.delete();
  }

  async function seed() {
    await clear();
    const t = new Date("2026-01-01T00:00:00Z");
    await college().set({ name: "Test College", locationId: L });
    await col("departments").doc("cse").set({ collegeId: C, name: "CSE", code: "CSE", isActive: true, createdAt: t });
    await col("departments").doc("bs").set({ collegeId: C, name: "BASIC SCIENCE", code: "BS", isActive: true, createdAt: t });
    await col("courses").doc("c-cse").set({ collegeId: C, departmentId: "cse", name: "B.Tech", durationYears: 4, isActive: true, createdAt: t });
    await col("courses").doc("c-mtech").set({ collegeId: C, departmentId: "cse", name: "M.Tech", durationYears: 2, isActive: true, createdAt: t });
    const section = (id: string, name: string, courseId: string) =>
      col("sections").doc(id).set({ collegeId: C, department: "CSE", courseId, name, year: 2, batch: "2025-2029", studentCount: 0, createdAt: t, updatedAt: t });
    await section("s1", "CSE-A", "c-cse");
    await section("s2", "CSE-A", "c-mtech");   // same name, other course: must never move
    await section("s4", "CSE-B", "c-cse");

    const student = (id: string, data: Record<string, unknown>) => col("students").doc(id).set({ name: id, rollNumber: id.toUpperCase(), year: 2, status: "REGULAR", ...data });
    await student("st1", { department: "CSE", section: "CSE-A", courseId: "c-cse" });
    await student("st2", { department: "BASIC SCIENCE", secondaryDepartment: "CSE", section: "CSE-A", courseId: "c-cse" }); // shared first year
    await student("stM", { department: "CSE", section: "CSE-A", courseId: "c-mtech" });
    await student("stD", { department: "CSE", section: "", courseId: "c-cse", status: "DETAINED", detainedFromDepartment: "CSE", detainedFromSection: "CSE-A", detainedFromYear: 2 });

    await col("studentFees").doc("f1").set({ studentId: "st1", department: "CSE", section: "CSE-A", year: 2, courseId: "c-cse" });
    await col("studentFees").doc("f2").set({ studentId: "st2", department: "BASIC SCIENCE", section: "CSE-A", year: 2, courseId: "c-cse" });
    await col("studentFees").doc("fM").set({ studentId: "stM", department: "CSE", section: "CSE-A", year: 2, courseId: "c-mtech" });
    await col("openElectiveEnrollments").doc("oe1").set({ studentId: "st2", section: "CSE-A", year: 2 });
    await col("gatePasses").doc("g1").set({ studentId: "st1", section: "CSE-A", year: 2 });

    await col("studentAttendance").doc("a1").set({ sectionId: "s1", sectionName: "CSE-A", date: "2026-11-02", year: 2 });
    await col("studentAttendance").doc("a2").set({ sectionId: "s2", sectionName: "CSE-A", date: "2026-11-02", year: 2 });
    await col("midMarksSheets").doc("m1").set({ sectionId: "s1", sectionName: "CSE-A", courseId: "c-cse" });
    await col("ceaMarks").doc("cea1").set({ sectionId: "s1", sectionName: "BSM-CSE-A" });
    await col("labAttendanceAllocations").doc("lab1").set({ sectionId: "s1", sectionName: "CSE-A" });
    await col("teachingAssignments").doc("ta1").set({ sectionId: "s1", sectionName: "CSE-A", department: "CSE" });
    // Legacy free-text assignment: CSE has TWO sections named CSE-A (B.Tech + M.Tech), so it cannot be told apart.
    await col("teachingAssignments").doc("taLegacy").set({ department: "CSE", section: "CSE-A", semester: 3 });
    await col("leaveRequests").doc("lr1").set({ periodSubstitutions: [{ sectionId: "s1", sectionName: "CSE-A" }, { sectionId: "s2", sectionName: "CSE-A" }] });
    await col("approvalRequests").doc("p1").set({
      kind: "STUDENT_PERMISSION", scope: "CSE", version: 1,
      payload: {
        students: [
          { id: "st1", department: "CSE", section: "CSE-A", year: 2 },
          { id: "e1", department: "ECE", section: "CSE-A", year: 2 },   // another department's same-named class
        ],
        sectionKeys: ["CSE-A|2"],
      },
    });
    await loc("sportsEnrollments").doc("se1").set({ collegeId: C, studentId: "st1", sectionId: "s1", sectionName: "CSE-A" });
    await loc("sportsEventParticipants").doc("sp1").set({ collegeId: C, studentId: "st2", sectionId: "", sectionName: "CSE-A" });
    await loc("sportsEventParticipants").doc("spM").set({ collegeId: C, studentId: "stM", sectionId: "s2", sectionName: "CSE-A" });
  }

  beforeEach(async () => { fail.inChunks = 0; vi.spyOn(console, "error").mockImplementation(() => {}); await seed(); });

  const patch = async (id: string, body: Record<string, unknown>) => {
    const { PATCH } = await import("@/app/api/college/sections/[id]/route");
    const res = await PATCH(new Request("http://x", { method: "PATCH", body: JSON.stringify(body) }), { params: Promise.resolve({ id }) });
    return { status: res.status, json: (await res.json()) as Record<string, unknown> };
  };

  /** `s2Name`: the M.Tech section of the same name - unchanged by an Edit Section rename, renamed too by a short-code change. */
  async function expectFullyRenamed(to: string, s2Name = "CSE-A") {
    const s1 = await get("sections", "s1");
    expect(s1.name).toBe(to);
    expect(s1.pendingRename).toBeUndefined();
    expect((await get("students", "st1")).section).toBe(to);
    const st2 = await get("students", "st2");
    expect(st2).toMatchObject({ section: to, department: "BASIC SCIENCE", secondaryDepartment: "CSE" });
    expect((await get("students", "stD")).detainedFromSection).toBe(to);
    expect((await get("studentFees", "f1")).section).toBe(to);
    expect((await get("studentFees", "f2")).section).toBe(to);
    expect((await get("openElectiveEnrollments", "oe1")).section).toBe(to);
    expect((await get("gatePasses", "g1")).section).toBe(to);
    expect((await get("studentAttendance", "a1")).sectionName).toBe(to);
    expect((await get("midMarksSheets", "m1")).sectionName).toBe(to);
    expect((await get("ceaMarks", "cea1")).sectionName).toBe(`BSM-${to}`);
    expect((await get("labAttendanceAllocations", "lab1")).sectionName).toBe(to);
    expect((await get("teachingAssignments", "ta1")).sectionName).toBe(to);
    expect((await get("leaveRequests", "lr1")).periodSubstitutions).toEqual([{ sectionId: "s1", sectionName: to }, { sectionId: "s2", sectionName: s2Name }]);
    const p1 = await get("approvalRequests", "p1") as { payload: { students: { section: string }[]; sectionKeys: string[] }; version: number };
    expect(p1.payload.students.map((s) => s.section)).toEqual([to, "CSE-A"]);
    expect(p1.payload.sectionKeys).toEqual([`${to}|2`, "CSE-A|2"]);
    expect(p1.version).toBe(2);
    expect((await loc("sportsEnrollments").doc("se1").get()).get("sectionName")).toBe(to);
    expect((await loc("sportsEventParticipants").doc("sp1").get()).get("sectionName")).toBe(to);
  }

  async function expectOtherCourseUntouched() {
    expect((await get("sections", "s2")).name).toBe("CSE-A");
    expect((await get("students", "stM")).section).toBe("CSE-A");
    expect((await get("studentFees", "fM")).section).toBe("CSE-A");
    expect((await get("studentAttendance", "a2")).sectionName).toBe("CSE-A");
    expect((await loc("sportsEventParticipants").doc("spM").get()).get("sectionName")).toBe("CSE-A");
    // Ambiguous legacy assignment: left alone (and counted), never guessed.
    expect((await get("teachingAssignments", "taLegacy")).section).toBe("CSE-A");
  }

  it("carries the new name to every record (a lower-case entry is stored upper-case), touches nothing of the other course", async () => {
    const r = await patch("s1", { name: "cse-ai-a" });
    expect(r.status).toBe(200);
    expect(r.json.renamed).toMatchObject({ from: "CSE-A", to: "CSE-AI-A", students: 2, legacyAssignmentsAmbiguous: 1 });
    await expectFullyRenamed("CSE-AI-A");
    await expectOtherCourseUntouched();
    // A pure rename is not a move: no department-history rows.
    for (const id of ["st1", "st2"]) expect((await col("students").doc(id).collection("departmentHistory").get()).size).toBe(0);
    const audits = (await col("auditLogs").get()).docs.map((d) => d.get("action"));
    expect(audits).toContain("SECTION_RENAMED");
    expect(audits).toContain("SECTION_UPDATED");
  });

  it("a rename that stops part-way loses nothing, blocks other renames, and Retry finishes it", async () => {
    fail.inChunks = 2;   // the first attempt and the in-request retry both fail
    const stopped = await patch("s1", { name: "CSE-AI-A" });
    expect(stopped.status).toBe(500);
    expect(stopped.json).toMatchObject({ code: "RENAME_NOT_FINISHED", pendingRename: { from: "CSE-A", to: "CSE-AI-A" } });

    // Students were committed first; the section keeps its old name and the marker.
    const half = await get("sections", "s1");
    expect(half.name).toBe("CSE-A");
    expect(half.pendingRename).toMatchObject({ from: "CSE-A", to: "CSE-AI-A" });
    expect((await get("students", "st1")).section).toBe("CSE-AI-A");

    // Nothing else may change the section's name meanwhile.
    const other = await patch("s1", { name: "CSE-Z" });
    expect(other.status).toBe(409);
    expect(other.json.code).toBe("RENAME_PENDING");
    // The waiting rename holds its new name: no other section can take it.
    const taken = await patch("s4", { name: "CSE-AI-A" });
    expect(taken.status).toBe(409);
    expect((await get("sections", "s4")).name).toBe("CSE-B");

    // Retry (the same name) finishes it - students already moved are not counted twice.
    const retry = await patch("s1", { name: "CSE-AI-A" });
    expect(retry.status).toBe(200);
    expect(retry.json.renamed).toMatchObject({ to: "CSE-AI-A", students: 0 });
    await expectFullyRenamed("CSE-AI-A");
    await expectOtherCourseUntouched();

    // Running it again changes nothing.
    const again = await patch("s1", { name: "CSE-AI-A" });
    expect(again.status).toBe(200);
    expect(again.json.renamed).toBeUndefined();
    await expectFullyRenamed("CSE-AI-A");
  });

  it("a name that already exists is refused before anything is written", async () => {
    const r = await patch("s1", { name: "CSE-B" });
    expect(r.status).toBe(409);
    expect((await get("sections", "s1")).name).toBe("CSE-A");
    expect((await get("sections", "s1")).pendingRename).toBeUndefined();
    expect((await get("students", "st1")).section).toBe("CSE-A");
  });

  it("two sections renamed to the same name at the same time: exactly one wins", async () => {
    const [a, b] = await Promise.all([patch("s1", { name: "CSE-C" }), patch("s4", { name: "CSE-C" })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const names = (await col("sections").where("courseId", "==", "c-cse").get()).docs.map((d) => d.get("name") as string);
    expect(names.filter((n) => n === "CSE-C")).toHaveLength(1);
  });

  it("a department short-code change (CSE -> CSX) renames its sections through the same engine", async () => {
    const { cascadeSectionCodeRename } = await import("@/lib/departments/sectionCodeRename");
    const result = await cascadeSectionCodeRename(db(), C, "CSE", "CSE", "CSX");
    expect(result.skipped).toEqual([]);
    expect(result.renamed.map((r) => `${r.sectionId}:${r.from}->${r.to}:${r.students}`).sort())
      .toEqual(["s1:CSE-A->CSX-A:2", "s2:CSE-A->CSX-A:1", "s4:CSE-B->CSX-B:0"]);
    await expectFullyRenamed("CSX-A", "CSX-A");
    // The M.Tech section is renamed too (its own short code), each record staying with its own section.
    expect((await get("sections", "s2")).name).toBe("CSX-A");
    expect((await get("students", "stM")).section).toBe("CSX-A");
    expect((await get("studentFees", "fM")).section).toBe("CSX-A");
    expect((await get("studentAttendance", "a2")).sectionName).toBe("CSX-A");
    // The legacy free-text assignment: both sections of that name were renamed to the same new name, but it is
    // still ambiguous which one it meant - left alone, never guessed.
    expect((await get("teachingAssignments", "taLegacy")).section).toBe("CSE-A");
  });

  it("an unrelated edit leaves the name, the students and every record as they are", async () => {
    const r = await patch("s1", { name: "CSE-A", classroomNumber: "B-204" });
    expect(r.status).toBe(200);
    expect(r.json.renamed).toBeUndefined();
    expect(await get("sections", "s1")).toMatchObject({ name: "CSE-A", classroomNumber: "B-204" });
    expect((await get("students", "st1")).section).toBe("CSE-A");
    expect((await get("studentAttendance", "a1")).sectionName).toBe("CSE-A");
  });
});
