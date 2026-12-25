import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { initializeApp, getApps, getApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";
import { programmeClassId } from "./rules";

// A CSE Minor taken by ECE students, on a REAL Firestore (the local emulator), through the REAL routes.
// Skipped unless the emulator runs:
//   firebase emulators:exec --only firestore --project demo-ys "npx vitest run src/lib/programmes/programmes.emulator.test.ts"

const EMULATOR = !!process.env.FIRESTORE_EMULATOR_HOST;
const who = { uid: "u-ece", role: "PANEL_MEMBER" };
const db = () => getFirestore(getApps().length ? getApp() : initializeApp({ projectId: "demo-ys" }));

vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => db(), getAdminAuth: async () => { throw new Error("Auth must not be used"); } }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ uid: who.uid, email: `${who.uid}@x.test`, role: who.role, realRole: who.role, roles: [who.role], collegeId: "prog1" }),
  isDepartmentOffice: () => false,
}));

const C = "prog1";
const col = (n: string) => db().collection("colleges").doc(C).collection(n);
const CLASS = programmeClassId("minor1", "cse");
const DATE = "2026-12-16"; // a Wednesday

const as = (uid: string, role = "PANEL_MEMBER") => { who.uid = uid; who.role = role; };
const post = (body: unknown) => new Request("http://x", { method: "POST", body: JSON.stringify(body) });
const get = (q: string) => new Request(`http://x/?${q}`);
const read = async (r: Response) => ({ status: r.status, body: (await r.json()) as Record<string, never> });
const count = async (n: string) => (await col(n).get()).size;

async function seed() {
  await db().recursiveDelete(db().collection("colleges").doc(C));
  const ts = (d: string) => Timestamp.fromDate(new Date(d));
  await col("courseCatalog").doc("btech").set({ name: "B.Tech", code: "BTECH", durationYears: 4, isActive: true });
  for (const d of ["cse", "ece"]) {
    const name = d.toUpperCase();
    await col("departments").doc(d).set({ collegeId: C, name, code: name, isActive: true, assignedYears: [2, 3, 4] });
    await col("courses").doc(`c-${d}`).set({ collegeId: C, departmentId: d, catalogId: "btech", name: "B.Tech", durationYears: 4, isActive: true });
    await col("courseYearTimings").doc(`c-${d}_year2`).set({
      collegeId: C, departmentId: d, courseId: `c-${d}`, year: 2, collegeStartTime: "09:00", collegeEndTime: "16:00",
      numberOfPeriods: 2, periodDurationMinutes: 50, lunchBreak: { afterPeriod: 4, durationMinutes: 40 }, shortBreaks: [],
      periods: [{ period: 1, startTime: "09:00", endTime: "09:50" }, { period: 2, startTime: "09:50", endTime: "10:40" }],
      semesters: [{ semester: 3, startDate: ts("2026-07-01"), endDate: ts("2027-05-31") }],
    });
  }
  await col("subjects").doc("minor1").set({ collegeId: C, name: "Databases", code: "MN1", category: "MINOR", type: "THEORY", catalogId: "btech", hoursPerWeek: 3 });
  await col("subjectSemesterAssignments").doc("minor1_cse_3").set({ collegeId: C, subjectId: "minor1", departmentId: "cse", courseId: "c-cse", year: 2, semester: 3 });
  await col("sections").doc("eceA").set({ collegeId: C, name: "A", department: "ECE", courseId: "c-ece", courseName: "B.Tech", year: 2 });
  for (const n of [1, 2, 3]) {
    await col("students").doc(`s${n}`).set({ collegeId: C, uid: `u-s${n}`, name: `Student ${n}`, rollNumber: `ROLL${n}`, department: "ECE", section: "A", year: 2, courseId: "c-ece", course: "B.Tech", status: "REGULAR" });
  }
  await col("facultyMembers").doc("f1").set({ collegeId: C, legalName: "Faculty One", userUid: "u-fac", status: "ACTIVE", department: "CSE" });
  for (const d of ["CSE", "ECE"]) await col("timetableIncharges").doc(d).set({ uid: `u-${d.toLowerCase()}`, departmentName: d, year: 2 });
  await col("timetableSlots").doc("regular").set({ collegeId: C, sectionId: "eceA", courseId: "c-ece", year: 2, day: "WED", periodNumber: 2, subjectId: "sig", subjectName: "Signals", facultyId: "f9", assignmentId: "a9", semester: 3, department: "ECE" });
}

describe.skipIf(!EMULATOR)("Honors / Minor class (real Firestore)", () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-16T03:45:00Z")); // 09:15 IST
    await seed();
  });
  afterAll(() => { vi.useRealTimers(); });

  const enroll = async (studentIds: string[], remove = false) => {
    as("u-ece");
    const { POST } = await import("@/app/api/college/programme-enrollments/route");
    return read(await POST(post({ year: 2, semester: 3, classId: CLASS, studentIds, remove })));
  };
  const setClass = async (body: Record<string, unknown>, uid = "u-cse") => {
    as(uid);
    const { POST } = await import("@/app/api/college/programme-classes/route");
    return read(await POST(post({ year: 2, semester: 3, classId: CLASS, ...body })));
  };
  const ownSlots = async () => (await col("timetableSlots").where("electiveGroupId", "==", CLASS).get()).docs.map((d) => d.data());

  it("lets a student's own department add them, and only the offering department set faculty", async () => {
    expect((await enroll(["s1"])).body).toMatchObject({ changed: 1 });
    expect((await setClass({ facultyId: "f1" }, "u-ece")).status).toBe(403);
    expect((await setClass({ facultyId: "f1" })).status).toBe(200);
  });

  it("refuses a period that clashes with the student's own class, and places a free one", async () => {
    const clash = await setClass({ periods: [{ day: "WED", periodNumber: 2 }] });
    expect(clash.status).toBe(409);
    expect(String(clash.body.error)).toContain("Signals");
    expect(await ownSlots()).toHaveLength(0);
    expect((await setClass({ periods: [{ day: "WED", periodNumber: 1 }] })).status).toBe(200);
    expect(await ownSlots()).toMatchObject([{ sectionId: "eceA", programme: "MINOR", day: "WED", periodNumber: 1, facultyId: "f1" }]);
    expect((await enroll(["s2"])).body).toMatchObject({ changed: 1 });
    expect(await ownSlots()).toHaveLength(1);
  });

  it("shows the period to opted students only", async () => {
    const { studentSlotFilter } = await import("@/lib/openElectives/slotQueries");
    const [slot] = await ownSlots();
    expect((await studentSlotFilter(db(), C, "s1", 3))(slot)).toBe(true);
    expect((await studentSlotFilter(db(), C, "s3", 3))(slot)).toBe(false);
  });

  it("marks one list and keeps it apart from regular attendance", async () => {
    as("u-fac");
    const { GET, POST } = await import("@/app/api/college/open-elective-attendance/route");
    const q = `groupId=${CLASS}&batch=1&periodNumber=1&date=${DATE}`;
    const roster = await read(await GET(get(q)));
    expect(roster.body.students).toHaveLength(2);
    const saved = await read(await POST(post({ groupId: CLASS, batch: "1", periodNumber: 1, date: DATE, marks: { s1: "PRESENT", s2: "ABSENT" }, classNotes: "Keys" })));
    expect(saved.status).toBe(200);
    expect(await count("studentAttendance")).toBe(0);
    expect(await count("programmeAttendance")).toBe(1);

    as("u-s1", "STUDENT");
    const mine = await read(await (await import("@/app/api/college/programme-attendance/route")).GET());
    expect(mine.body.classes).toMatchObject([{ kind: "Minor", held: 1, rows: [{ held: 1, attended: 1, percentage: 100 }] }]);
  });

  it("lets the faculty post a missed period late, once, with a reason", async () => {
    vi.setSystemTime(new Date("2026-12-24T03:45:00Z")); // Thursday: yesterday's period was never posted
    as("u-fac");
    const late = await import("@/app/api/college/programme-attendance/late/route");
    const missed = await read(await late.GET());
    expect(missed.body.periods).toMatchObject([{ classId: CLASS, date: "2026-12-23", periodNumber: 1, blocked: null }]);

    const { POST } = await import("@/app/api/college/open-elective-attendance/route");
    const body = { groupId: CLASS, batch: "1", periodNumber: 1, date: "2026-12-23", marks: { s1: "PRESENT", s2: "PRESENT" }, classNotes: "Joins" };
    expect((await POST(post(body))).status).toBe(400); // no reason: an earlier day is not open
    expect((await POST(post({ ...body, lateMark: { reason: "Network down" } }))).status).toBe(200);
    expect((await POST(post({ ...body, lateMark: { reason: "Again" } }))).status).toBe(409);
    expect((await read(await late.GET())).body.periods).toEqual([]);
    expect(await count("studentAttendance")).toBe(0);
  });

  it("lets the offering HOD correct a period with a reason, and no other HOD", async () => {
    const route = await import("@/app/api/college/programme-attendance/correction/route");
    const q = `classId=${CLASS}&semester=3&date=2026-12-23&periodNumber=1`;
    vi.setSystemTime(new Date("2026-12-24T05:00:00Z")); // later than the late posting, so the version changes
    as("u-ece", "HOD");
    expect((await route.GET(get(q))).status).toBe(403);
    as("u-cse", "HOD");
    const sheet = await read(await route.GET(get(q)));
    expect(sheet.body).toMatchObject({ posted: true });
    const body = { classId: CLASS, semester: 3, date: "2026-12-23", periodNumber: 1, version: sheet.body.version, marks: { s1: "ABSENT", s2: "PRESENT" }, classNotes: "Joins" };
    expect((await route.POST(post(body))).status).toBe(400); // no reason
    expect((await route.POST(post({ ...body, reason: "Wrong student marked" }))).status).toBe(200);
    expect((await route.POST(post({ ...body, reason: "Stale" }))).status).toBe(409);
    const doc = (await col("programmeAttendance").where("date", "==", "2026-12-23").get()).docs[0].data();
    expect(doc).toMatchObject({ presentCount: 1, correctionReason: "Wrong student marked", lateMark: { reason: "Network down" } });
  });

  it("removes the section's period when its last student leaves, keeping the attendance", async () => {
    expect((await enroll(["s1", "s2"], true)).body).toMatchObject({ changed: 2 });
    expect(await ownSlots()).toHaveLength(0);
    expect((await col("teachingAssignments").where("sectionId", "==", "eceA").get()).size).toBe(0);
    expect(await count("programmeAttendance")).toBe(2);
  });
});
