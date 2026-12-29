import { beforeEach, describe, expect, it, vi } from "vitest";
import { initializeApp, getApps, getApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const who = { role: "PRINCIPAL", uid: "u1" };

vi.mock("@/lib/firebase/admin", () => {
  const app = () => (getApps().length ? getApp() : initializeApp({ projectId: "demo-audit" }));
  return { getAdminDb: () => getFirestore(app()), getAdminAuth: async () => { throw new Error("no auth"); } };
});
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ uid: who.uid, email: "a@x.test", role: who.role, realRole: who.role, roles: [who.role], collegeId: "audit" }),
  requireRole: async () => ({ uid: who.uid, role: who.role, collegeId: "audit" }),
  isDepartmentOffice: () => false,
}));

const db = () => getFirestore(getApps().length ? getApp() : initializeApp({ projectId: "demo-audit" }));
const col = (n: string) => db().collection("colleges").doc("audit").collection(n);
const req = (method: string, body?: unknown) => new Request("http://x", { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const t = new Date("2026-01-01T00:00:00Z");

async function wipe() {
  await fetch(`http://${process.env.FIRESTORE_EMULATOR_HOST}/emulator/v1/projects/demo-audit/databases/(default)/documents`, { method: "DELETE" });
}

// Regressions for the 28/12/2026 audit: concurrent marks / results / promotion writes, seating eligibility and
// published-plan locking. Real routes on the Firestore emulator (skipped without it), in its own project.
describe.skipIf(!EMULATOR)("exam and student workflow regressions (real Firestore)", () => {
  beforeEach(async () => { who.role = "PRINCIPAL"; who.uid = "u1"; vi.spyOn(console, "error").mockImplementation(() => {}); await wipe(); });

  // ── Internal marks ───────────────────────────────────────────────
  async function seedMarks(n = 6) {
    await col("subjects").doc("sub").set({ name: "Maths", code: "M1", type: "THEORY", createdAt: t });
    await col("examConfigurations").doc("c1_year2_THEORY").set({ courseId: "c1", year: 2, examType: "THEORY", status: "ACTIVE", internalMaxMarks: 30, externalMaxMarks: 70, components: [{ id: "k", name: "Assignment", maxMarks: 30, isActive: true }] });
    const entries = Array.from({ length: n }, (_, i) => ({ studentId: `s${i}`, rollNumber: `R${i}`, name: `S${i}`, componentMarks: {} }));
    await col("internalExamMarks").doc("a1").set({ collegeId: "audit", assignmentId: "a1", courseId: "c1", year: 2, subjectId: "sub", subjectName: "Maths", sectionName: "A", department: "CSE", facultyId: "fac", facultyName: "F", status: "DRAFT", entries, totalStudents: n, enteredCount: 0 });
  }
  const patchMarks = async (body: unknown) => {
    const { PATCH } = await import("@/app/api/college/internal-exam-marks/[id]/route");
    return PATCH(req("PATCH", body), ctx("a1"));
  };

  it("marks: two saves at the same time (two students) both survive", async () => {
    await seedMarks(); who.role = "PANEL_MEMBER"; who.uid = "fac";
    const res = await Promise.all([0, 1, 2, 3, 4, 5].map((i) => patchMarks({ entries: [{ studentId: `s${i}`, componentMarks: { k: 10 + i } }] })));
    expect(res.map((r) => r.status)).toEqual(Array(6).fill(200));
    const saved = ((await col("internalExamMarks").doc("a1").get()).data()!.entries as { componentMarks: { k?: number } }[]).filter((e) => e.componentMarks.k != null).length;
    expect(saved).toBe(6);
  });

  it("marks: a save in flight can't change a batch that was just submitted", async () => {
    await seedMarks(1); who.role = "PANEL_MEMBER"; who.uid = "fac";
    let lost = 0;
    for (let k = 0; k < 8; k++) {
      await seedMarks(1);
      const [a, b] = await Promise.all([
        patchMarks({ entries: [{ studentId: "s0", componentMarks: { k: 25 } }], submit: true }),
        patchMarks({ entries: [{ studentId: "s0", componentMarks: { k: 3 } }] }),
      ]);
      const d = (await col("internalExamMarks").doc("a1").get()).data()!;
      if (a.status === 200 && b.status === 200 && d.status === "SUBMITTED" && d.entries[0].componentMarks.k !== 25) lost++;
    }
    expect(lost).toBe(0);
  });

  // ── Seating ──────────────────────────────────────────────────────
  const stu = (id: string, extra: Record<string, unknown>) => col("students").doc(id).set({ name: id, rollNumber: id.toUpperCase(), department: "CSE", section: "A", year: 1, courseId: "btech", status: "REGULAR", ...extra });

  it("seating: a section holds only its own course's students", async () => {
    await stu("s1", {}); await stu("m1", { courseId: "mtech" });
    const { loadSectionStudents } = await import("@/lib/exams/seatingStudents");
    const got = (await loadSectionStudents(db(), "audit", { id: "sec", name: "A", year: 1, department: "CSE", courseId: "btech" } as never)).map((s) => s.id);
    expect(got).toEqual(["s1"]);
  });

  it("seating: a shared first-year student (secondaryDepartment) is seated, like on the marks list", async () => {
    await stu("s1", { department: "Basic Science", secondaryDepartment: "CSE" });
    const section = { id: "sec", name: "A", year: 1, department: "CSE", courseId: "btech" };
    const { loadSectionStudents } = await import("@/lib/exams/seatingStudents");
    const { sectionRoster } = await import("@/lib/exams/sectionRoster");
    const marks = (await sectionRoster(db().collection("colleges").doc("audit"), { department: "CSE", sectionName: "A", courseId: "btech", year: 1 })).length;
    const seat = (await loadSectionStudents(db(), "audit", section as never)).length;
    expect(seat).toBe(marks);
  });

  async function seedPlan(status: string) {
    await col("examSeatingPlans").doc("p").set({ collegeId: "audit", name: "P", status, mode: "QUICK", sections: [], rooms: [{ roomId: "r", name: "R1", capacity: 2, students: [{ id: "s1" }] }], unplaced: [], createdAt: t });
  }
  const seatingRoute = () => import("@/app/api/college/exam-seating/[id]/route");

  it("seating: a PUBLISHED plan is locked against edits", async () => {
    who.role = "EXAM_CELL"; await seedPlan("PUBLISHED");
    const { PATCH } = await seatingRoute();
    const r = await PATCH(req("PATCH", { rooms: [{ roomId: "r", students: [] }], unplaced: [{ id: "s1" }], status: "DRAFT" }), ctx("p"));
    expect(r.status).toBeGreaterThanOrEqual(400);
  });

  it("seating: unknown status values are rejected", async () => {
    who.role = "EXAM_CELL"; await seedPlan("DRAFT");
    const { PATCH } = await seatingRoute();
    const r = await PATCH(req("PATCH", { status: "BANANA" }), ctx("p"));
    expect(r.status).toBe(400);
  });

  // ── Results import ───────────────────────────────────────────────
  async function seedResults() {
    await col("users").doc("u1").set({ name: "Exam Cell" });
    await col("departments").doc("cse").set({ name: "CSE" });
    await col("students").doc("s1").set({ name: "Asha", rollNumber: "R1", rollNumberUpper: "R1", department: "CSE", courseId: "c1", regulation: "R23", batch: "2023-2027", year: 2, section: "A", status: "REGULAR" });
    await col("subjects").doc("sub").set({ name: "Maths", code: "M1", credits: 3, courseId: "cat", regulation: "R23", isActive: true });
  }
  const meta = { courseKey: "cat", courseName: "B.Tech", courseIds: ["c1"], department: "CSE", departmentId: "cse", regulation: "R23", batch: "2023-2027", year: 2, semester: 3, examType: "REGULAR", examHeld: "2024-11" };
  const rows = [{ row: 2, rollNumber: "R1", subjectCode: "M1", grade: "A" }];
  const importResults = async () => {
    const { POST } = await import("@/app/api/college/exam-results/import/route");
    return POST(req("POST", { meta, rows }));
  };

  it("results: the same file imported twice at once gives one result per student", async () => {
    who.role = "EXAM_CELL"; await seedResults();
    await Promise.all([importResults(), importResults()]);
    const n = (await col("semesterResults").get()).size;
    expect(n).toBe(1);
  });

  it("results: two drafts of one Regular exam can't both be published", async () => {
    who.role = "EXAM_CELL"; await seedResults();
    await importResults();
    // A second draft of the same exam, as data imported before the lock existed would look.
    const first = (await col("semesterResultBatches").get()).docs[0];
    await col("semesterResultBatches").doc("second").set(first.data());
    const record = (await col("semesterResults").get()).docs[0].data();
    await col("semesterResults").doc("second_s1").set({ ...record, batchId: "second" });
    const { PATCH } = await import("@/app/api/college/exam-results/batches/[id]/route");
    const ids = (await col("semesterResultBatches").get()).docs.map((d) => d.id);
    const statuses: number[] = [];
    for (const id of ids) statuses.push((await PATCH(req("PATCH", { action: "publish" }), ctx(id))).status);
    const published = (await col("semesterResults").where("status", "==", "PUBLISHED").get()).size;
    expect(published).toBeLessThanOrEqual(1);
  });

  // ── Electives ────────────────────────────────────────────────────
  it("electives: two enrolments of one student into different subjects don't both report success", async () => {
    who.role = "HOD";
    await col("openElectiveGroups").doc("g").set({ subjectIds: ["x", "y"] });
    await col("students").doc("s1").set({ name: "A", rollNumber: "R1", department: "CSE", section: "A", year: 3, status: "REGULAR" });
    await col("timetableIncharges").doc("i").set({ uid: "u1", departmentName: "CSE", year: 3 });
    who.role = "PANEL_MEMBER";
    const { POST } = await import("@/app/api/college/open-elective-enrollments/route");
    const res = await Promise.all(["x", "y"].map((subjectId) => POST(req("POST", { groupId: "g", subjectId, semester: 5, studentIds: ["s1"] }))));
    const bodies = (await Promise.all(res.map((r) => r.json()))) as { enrolled?: number }[];
    expect(bodies.reduce((s, b) => s + (b.enrolled ?? 0), 0)).toBeLessThanOrEqual(1);
  });

  // ── Exam fees ────────────────────────────────────────────────────
  it("exam fees: a discontinued student can't pay, even with Exam Cell added subjects", async () => {
    const today = new Date().toISOString().slice(0, 10);
    await col("examNotifications").doc("n").set({ status: "PUBLISHED", examType: "REGULAR", examMonth: "2026-11", semester: 3, year: 2, courseIds: ["btech"], courseKey: "cat", courseName: "B.Tech", branches: [], lastDate: "2099-01-01", slabs: [], subjects: [{ subjectId: "sub", code: "M1", name: "Maths", fee: 100, offered: true, branches: ["CSE"] }], paidSubjectIds: [] });
    const { registrationRef } = await import("@/lib/examFees/refs");
    await registrationRef(db(), "audit", "n", "s1").set({ paid: {}, payments: [], finePaid: 0, extraSubjectIds: ["sub"] });
    const { prepareExamPayment } = await import("@/lib/examFees/server");
    let amount: number | string;
    try { amount = (await prepareExamPayment(db(), "audit", { id: "s1", status: "DISCONTINUED", department: "CSE", courseId: "btech", year: 2 } as never, "n", ["sub"], today)).amount; }
    catch (e) { amount = `refused: ${(e as Error).message}`; }
    expect(String(amount)).toMatch(/refused/);
  });

  // ── Detain / promote race ────────────────────────────────────────
  it("promotion: a student detained while being promoted is not promoted", async () => {
    let bad = 0;
    for (let k = 0; k < 8; k++) {
      await wipe();
      await col("courses").doc("btech").set({ catalogId: "cat", durationYears: 4 });
      await col("sections").doc("from").set({ name: "A", year: 2, department: "CSE", courseId: "btech" });
      await col("sections").doc("to").set({ name: "A", year: 3, department: "CSE", courseId: "btech" });
      await stu("s1", { year: 2 });
      const promote = (await import("@/app/api/college/students/promote/route")).POST;
      const { applyLifecycle, lifecycleCache } = await import("@/lib/students/lifecycleServer");
      const actor = { collegeId: "audit", uid: "u1", role: "PRINCIPAL", name: "P" };
      const cache = await lifecycleCache(db(), actor);
      await Promise.all([
        promote(req("POST", { studentIds: ["s1"], action: "PROMOTE", sourceSectionId: "from", targetSectionId: "to" })),
        applyLifecycle(db(), actor, cache, "s1", { action: "DETAIN", reason: "x" }),
      ]);
      const s = (await col("students").doc("s1").get()).data()!;
      if (s.status === "DETAINED" && s.detainedFromYear !== s.year) bad++;
    }
    expect(bad).toBe(0);
  });

  it("marks: a detention that is later removed does not wipe the draft marks", async () => {
    await seedMarks(2); who.role = "PANEL_MEMBER"; who.uid = "fac";
    await col("users").doc("fac").set({ uid: "fac", name: "F" });
    await col("facultyMembers").doc("fm").set({ userUid: "fac", collegeId: "audit" });
    await col("sections").doc("sec").set({ name: "A", year: 2, department: "CSE", courseId: "c1" });
    await col("teachingAssignments").doc("a1").set({ facultyId: "fm", sectionId: "sec", courseId: "c1", subjectId: "sub", subjectName: "Maths", subjectCode: "M1", department: "CSE" });
    for (const i of [0, 1]) await stu(`s${i}`, { year: 2, courseId: "c1" });
    await patchMarks({ entries: [{ studentId: "s0", componentMarks: { k: 22 } }] });
    const { POST } = await import("@/app/api/college/internal-exam-marks/route");
    const load = () => POST(req("POST", { assignmentId: "a1" }));
    await col("students").doc("s0").update({ status: "DETAINED" });
    await load();
    await col("students").doc("s0").update({ status: "REGULAR" });
    await load();
    const e = ((await col("internalExamMarks").doc("a1").get()).data()!.entries as { studentId: string; componentMarks: { k?: number } }[]).find((x) => x.studentId === "s0");
    expect(e?.componentMarks.k).toBe(22);
  });

  it("marks: submitted marks cannot be blanked by a correction", async () => {
    await seedMarks(1); who.role = "PANEL_MEMBER"; who.uid = "fac";
    await patchMarks({ entries: [{ studentId: "s0", componentMarks: { k: 20 } }], submit: true });
    who.role = "PRINCIPAL"; who.uid = "p";
    const r = await patchMarks({ entries: [{ studentId: "s0", componentMarks: { k: null } }] });
    expect(r.status).toBe(400);
  });
});
