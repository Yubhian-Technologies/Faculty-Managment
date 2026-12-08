import { beforeEach, describe, expect, it, vi } from "vitest";
import { initializeApp, getApps, getApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

// Lab batch settings have TWO states only (Batch-wise / No batch); a lab with no document is No batch. Through the REAL
// routes on a real Firestore: unset reads as No batch, a null is refused, saving a mode never drops the in-charge's
// per-period choices, an existing Batch-wise lab is never changed by saves on another lab, and the first period choice on
// an unset lab does not flip it to Batch-wise. Skipped unless the emulator is running:
//   firebase emulators:exec --config <cfg> --only firestore --project demo-lb "npx vitest run src/app/api/college/section-lab-batch-settings/labBatchSettings.emulator.test.ts"

const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;

vi.mock("@/lib/firebase/admin", () => {
  const app = () => (getApps().length ? getApp() : initializeApp({ projectId: "demo-lb" }));
  return { getAdminDb: () => getFirestore(app()), getAdminAuth: async () => ({}) };
});
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ uid: "hod1", email: "hod@x.test", role: "HOD", realRole: "HOD", roles: ["HOD"], collegeId: "c1" }),
}));
vi.mock("@/lib/students/sectionInchargeAuth", () => ({
  authorizedSection: async (session: { collegeId: string }, sectionId: string) => {
    const db = getFirestore(getApps().length ? getApp() : initializeApp({ projectId: "demo-lb" }));
    const snap = await db.collection("colleges").doc(session.collegeId).collection("sections").doc(sectionId).get();
    return { section: { id: snap.id, ...snap.data() } };
  },
}));

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- loose JSON of a route response in a test
const C = "c1";
const SEC = "sec1";

describe.skipIf(!EMULATOR)("Lab batch settings: two states (real Firestore)", () => {
  const db = () => getFirestore(getApps().length ? getApp() : initializeApp({ projectId: "demo-lb" }));
  const col = (n: string) => db().collection("colleges").doc(C).collection(n);
  const setting = async (subjectId: string) => (await col("sectionLabBatchSettings").doc(`${SEC}_${subjectId}`).get()).data() as Json | undefined;
  const allSettings = async () => Object.fromEntries((await col("sectionLabBatchSettings").get()).docs.map((d) => [d.id, JSON.parse(JSON.stringify(d.data()))]));

  const settingsRoute = () => import("@/app/api/college/section-lab-batch-settings/route");
  const periodsRoute = () => import("@/app/api/college/section-lab-batch-settings/periods/route");
  const put = async (mod: () => Promise<{ PUT: (r: Request) => Promise<Response> }>, body: unknown) => {
    const { PUT } = await mod();
    const res = await PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(body) }));
    return { status: res.status, json: (await res.json()) as Json };
  };
  const get = async () => {
    const { GET } = await settingsRoute();
    const res = await GET(new Request(`http://x?sectionId=${SEC}`));
    return { status: res.status, json: (await res.json()) as Json };
  };
  const labOf = (json: Json, id: string) => (json.labs as Json[]).find((l) => l.subjectId === id)!;

  beforeEach(async () => {
    for (const n of ["sections", "subjects", "teachingAssignments", "students", "timetableSlots", "sectionLabBatchSettings", "labFacultyWindows", "auditLogs"]) {
      for (const d of (await col(n).get()).docs) await d.ref.delete();
    }
    vi.spyOn(console, "error").mockImplementation(() => {});
    await col("sections").doc(SEC).set({ collegeId: C, name: "A", department: "CSE", year: 2, labBatches: ["Batch 1", "Batch 2"] });
    for (const [id, name] of [["labA", "Physics Lab"], ["labB", "Chemistry Lab"], ["labC", "Bio Lab"], ["theory", "Maths"]]) {
      await col("subjects").doc(id).set({ collegeId: C, name, code: id.toUpperCase(), type: id === "theory" ? "THEORY" : "PRACTICAL" });
    }
    for (const [id, subjectId, facultyId] of [["t1", "labA", "f1"], ["t2", "labB", "f2"], ["t3", "labC", "f3"], ["t4", "theory", "f4"]]) {
      await col("teachingAssignments").doc(id).set({ collegeId: C, sectionId: SEC, subjectId, facultyId, facultyName: `Faculty ${facultyId}`, isPast: false });
    }
  });

  it("an unset lab reads as No batch; saved Batch-wise and No batch read as they are; there is no third value", async () => {
    await col("sectionLabBatchSettings").doc(`${SEC}_labB`).set({ collegeId: C, sectionId: SEC, subjectId: "labB", batchWise: true, batchByFaculty: { f2: "Batch 2" } });
    await col("sectionLabBatchSettings").doc(`${SEC}_labC`).set({ collegeId: C, sectionId: SEC, subjectId: "labC", batchWise: false, batchByFaculty: {} });
    const r = await get();
    expect(r.status).toBe(200);
    expect(labOf(r.json, "labA").batchWise).toBe(false); // unset -> No batch
    expect(labOf(r.json, "labB").batchWise).toBe(true);
    expect(labOf(r.json, "labB").faculty[0].batch).toBe("Batch 2");
    expect(labOf(r.json, "labC").batchWise).toBe(false);
    for (const l of r.json.labs as Json[]) expect(typeof l.batchWise).toBe("boolean");
  });

  it("a null (the old 'clear it' request) is refused and nothing is written or deleted", async () => {
    await col("sectionLabBatchSettings").doc(`${SEC}_labB`).set({ collegeId: C, sectionId: SEC, subjectId: "labB", batchWise: true, batchByFaculty: { f2: "Batch 2" }, batchByPeriod: { MON_2: "Batch 1" } });
    const before = await allSettings();
    for (const bad of [null, "yes", 1]) {
      const r = await put(settingsRoute, { sectionId: SEC, subjectId: "labB", batchWise: bad });
      expect(r.status, String(bad)).toBe(400);
    }
    expect(await allSettings()).toEqual(before);
  });

  it("switching a Batch-wise lab to No batch keeps the in-charge's per-period choices (nothing is lost)", async () => {
    await col("sectionLabBatchSettings").doc(`${SEC}_labA`).set({
      collegeId: C, sectionId: SEC, subjectId: "labA", batchWise: true, batchByFaculty: { f1: "Batch 1" },
      batchByPeriod: { MON_2: "Batch 1" }, batchByPeriodFaculty: { TUE_3: { f1: "Batch 2" } },
    });
    const r = await put(settingsRoute, { sectionId: SEC, subjectId: "labA", batchWise: false });
    expect(r.status).toBe(200);
    expect(await setting("labA")).toMatchObject({ batchWise: false, batchByFaculty: {}, batchByPeriod: { MON_2: "Batch 1" }, batchByPeriodFaculty: { TUE_3: { f1: "Batch 2" } } });
  });

  it("saving a Batch-wise lab's faculty batches keeps its per-period choices too", async () => {
    await col("sectionLabBatchSettings").doc(`${SEC}_labA`).set({
      collegeId: C, sectionId: SEC, subjectId: "labA", batchWise: true, batchByFaculty: { f1: "Batch 1" }, batchByPeriod: { MON_2: "Batch 1" },
    });
    const r = await put(settingsRoute, { sectionId: SEC, subjectId: "labA", batchWise: true, batchByFaculty: { f1: "Batch 2" } });
    expect(r.status).toBe(200);
    expect(await setting("labA")).toMatchObject({ batchWise: true, batchByFaculty: { f1: "Batch 2" }, batchByPeriod: { MON_2: "Batch 1" } });
  });

  it("making an unset lab Batch-wise creates it; saves on one lab never touch another lab's document", async () => {
    await col("sectionLabBatchSettings").doc(`${SEC}_labB`).set({ collegeId: C, sectionId: SEC, subjectId: "labB", batchWise: true, batchByFaculty: { f2: "Batch 2" }, batchByPeriod: { MON_2: "Batch 2" } });
    const labB = await setting("labB");
    const r = await put(settingsRoute, { sectionId: SEC, subjectId: "labA", batchWise: true, batchByFaculty: { f1: "Batch 1" } });
    expect(r.status).toBe(200);
    expect(await setting("labA")).toMatchObject({ batchWise: true, batchByFaculty: { f1: "Batch 1" } });
    expect(await setting("labB")).toEqual(labB);
    expect(await setting("labC")).toBeUndefined(); // an unset lab is not written by anything but its own save
  });

  it("dates-only saves leave the mode and batches exactly as they are", async () => {
    await col("sectionLabBatchSettings").doc(`${SEC}_labA`).set({ collegeId: C, sectionId: SEC, subjectId: "labA", batchWise: true, batchByFaculty: { f1: "Batch 1" } });
    const before = await setting("labA");
    const r = await put(settingsRoute, { sectionId: SEC, subjectId: "labA", windowByFaculty: { f1: { from: "2026-12-01", to: "2026-12-20" } } });
    expect(r.status).toBe(200);
    expect(await setting("labA")).toEqual(before);
  });

  it("the first period choice on an unset lab saves it as No batch (not Batch-wise) plus the choice; an existing Batch-wise lab stays Batch-wise", async () => {
    // Two labs side by side on Monday period 2 (labA + labB).
    for (const [id, subjectId, facultyId] of [["s1", "labA", "f1"], ["s2", "labB", "f2"]]) {
      await col("timetableSlots").doc(id).set({ collegeId: C, sectionId: SEC, subjectId, facultyId, day: "MON", periodNumber: 2, assignmentId: id === "s1" ? "t1" : "t2" });
    }
    await col("sectionLabBatchSettings").doc(`${SEC}_labB`).set({ collegeId: C, sectionId: SEC, subjectId: "labB", batchWise: true, batchByFaculty: {} });
    const r = await put(periodsRoute, { sectionId: SEC, choices: { MON_2: { labA: "Batch 1", labB: "Batch 2" } } });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(await setting("labA")).toMatchObject({ batchWise: false, batchByPeriod: { MON_2: "Batch 1" } });
    expect(await setting("labB")).toMatchObject({ batchWise: true, batchByPeriod: { MON_2: "Batch 2" } });
  });
});
