import { describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

vi.mock("@/lib/audit/writeAuditLog", () => ({ writeAuditLog: vi.fn(async () => undefined) }));
vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(async () => undefined) }));
vi.mock("@/lib/students/provisionLogin", () => ({ setStudentLoginActive: vi.fn(async () => undefined) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminAuth: async () => ({}), getAdminDb: () => ({}) }));
import { applyLifecycle, lifecycleCache } from "./lifecycleServer";
import { releaseDetainedStudents } from "./detainedSweep";

const C = "colleges/c1";
const who = { collegeId: "c1", uid: "p1", role: "PRINCIPAL", name: "Principal" };

function seed() {
  return new FakeFirestore({
    [`${C}/sections/sec1`]: { name: "A", year: 2, department: "CSE", courseId: "btech", classRepresentatives: [{ studentId: "cr1" }, { studentId: "cr2" }] },
    [`${C}/students/cr1`]: { name: "Rep One", status: "DETAINED", department: "CSE", year: 2, section: "A", courseId: "btech", detainedUntil: "2026-11-21", detainedFromSection: "A" },
    [`${C}/students/cr2`]: { name: "Rep Two", status: "DETAINED", department: "CSE", year: 2, section: "A", courseId: "btech", detainedUntil: "2026-11-21", detainedFromSection: "A" },
    [`${C}/students/x`]: { name: "Plain", status: "REGULAR", department: "CSE", year: 2, section: "A", courseId: "btech", rollNumber: "R1", mentorUid: "m1", mentorName: "Mentor" },
  }) as unknown as FirebaseFirestore.Firestore;
}
const get = async (db: FirebaseFirestore.Firestore, p: string) => (await db.doc(p).get()).data();

describe("Class Representatives of detained students", () => {
  it("both leave the list when the sweep takes them out the same day", async () => {
    const db = seed();
    await releaseDetainedStudents(db, "c1", new Date("2026-11-23T06:00:00Z"));
    expect((await get(db, `${C}/sections/sec1`))?.classRepresentatives).toEqual([]);
  });
});

describe("Remove undoes a discontinuation completely", () => {
  it("discontinue then remove: back in the section, mentor back, no trace in the register", async () => {
    const db = seed();
    const cache = await lifecycleCache(db, who);
    expect((await applyLifecycle(db, who, cache, "x", { action: "DISCONTINUE", reason: "left" })).ok).toBe(true);
    expect(await get(db, `${C}/students/x`)).toMatchObject({ status: "DISCONTINUED", section: "" });
    const res = await applyLifecycle(db, who, cache, "x", { action: "REMOVE" });
    expect(res.ok).toBe(true);
    const s = await get(db, `${C}/students/x`);
    expect(s).toMatchObject({ status: "REGULAR", section: "A", year: 2, department: "CSE", mentorUid: "m1" });
    for (const k of ["discontinuedAt", "discontinuedReason", "discontinuedFrom", "mentorBeforeDiscontinue", "reinstatedAt"]) expect(s).not.toHaveProperty(k);
  });

  it("only the Principal side may remove a discontinuation (College Office is refused)", async () => {
    const db = seed();
    await applyLifecycle(db, who, await lifecycleCache(db, who), "x", { action: "DISCONTINUE", reason: "left" });
    const hod = { ...who, role: "COLLEGE_OFFICE" };
    const res = await applyLifecycle(db, hod, await lifecycleCache(db, hod), "x", { action: "REMOVE" });
    expect(res).toMatchObject({ ok: false, status: 403 });
  });
});

describe("Remove undoes a detention", () => {
  it("detained and out of the section: remove puts them back and clears the detention", async () => {
    const db = seed();
    const cache = await lifecycleCache(db, who);
    await applyLifecycle(db, who, cache, "x", { action: "DETAIN", reason: "short attendance", now: new Date("2026-12-20T06:00:00Z") });
    await applyLifecycle(db, who, cache, "x", { action: "LEAVE_SECTION" });
    expect(await get(db, `${C}/students/x`)).toMatchObject({ status: "DETAINED", section: "" });
    expect((await applyLifecycle(db, who, cache, "x", { action: "REMOVE" })).ok).toBe(true);
    const s = await get(db, `${C}/students/x`);
    expect(s).toMatchObject({ status: "REGULAR", section: "A", year: 2 });
    for (const k of ["detainedAt", "detainedReason", "detainedFromSection", "detainedUntil", "detainedOutAt"]) expect(s).not.toHaveProperty(k);
  });

  it("refuses a regular student", async () => {
    const db = seed();
    const res = await applyLifecycle(db, who, await lifecycleCache(db, who), "x", { action: "REMOVE" });
    expect(res).toMatchObject({ ok: false, status: 400 });
  });
});

describe("Remove gives back what leaving the section took", () => {
  it("a Class Representative and lab batch are restored after detain, take out, remove", async () => {
    const db = new FakeFirestore({
      [`${C}/sections/sec1`]: { name: "A", year: 2, department: "CSE", courseId: "btech", classRepresentatives: [{ studentId: "cr1", name: "Rep One" }] },
      [`${C}/students/cr1`]: { name: "Rep One", status: "REGULAR", department: "CSE", year: 2, section: "A", courseId: "btech", labBatch: "B1" },
    }) as unknown as FirebaseFirestore.Firestore;
    const cache = await lifecycleCache(db, who);
    await applyLifecycle(db, who, cache, "cr1", { action: "DETAIN", reason: "short attendance" });
    await applyLifecycle(db, who, cache, "cr1", { action: "LEAVE_SECTION" });
    expect((await get(db, `${C}/sections/sec1`))?.classRepresentatives).toEqual([]);
    expect(await get(db, `${C}/students/cr1`)).toMatchObject({ section: "", labBatch: "", labBatchBeforeExit: "B1" });
    expect((await applyLifecycle(db, who, cache, "cr1", { action: "REMOVE" })).ok).toBe(true);
    expect((await get(db, `${C}/sections/sec1`))?.classRepresentatives).toEqual([{ studentId: "cr1", name: "Rep One" }]);
    const s = await get(db, `${C}/students/cr1`);
    expect(s).toMatchObject({ section: "A", labBatch: "B1", status: "REGULAR" });
    expect(s).not.toHaveProperty("classRepBeforeExit");
    expect(s).not.toHaveProperty("labBatchBeforeExit");
  });

  it("does not give the place back when the section has no room left", async () => {
    const db = new FakeFirestore({
      [`${C}/sections/sec1`]: { name: "A", year: 2, department: "CSE", courseId: "btech", classRepresentativeCount: 1, classRepresentatives: [] },
      [`${C}/students/a`]: { name: "A", status: "DETAINED", department: "CSE", year: 2, section: "", courseId: "btech", detainedFromSection: "A", detainedFromYear: 2, detainedFromDepartment: "CSE", detainedFromCourseId: "btech", classRepBeforeExit: { sectionId: "sec1", rep: { studentId: "a", name: "A" } } },
    }) as unknown as FirebaseFirestore.Firestore;
    await db.doc(`${C}/sections/sec1`).update({ classRepresentatives: [{ studentId: "other", name: "Other" }] });
    expect((await applyLifecycle(db, who, await lifecycleCache(db, who), "a", { action: "REMOVE" })).ok).toBe(true);
    expect((await get(db, `${C}/sections/sec1`))?.classRepresentatives).toEqual([{ studentId: "other", name: "Other" }]);
  });
});
