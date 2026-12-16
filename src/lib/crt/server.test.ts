import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";

vi.mock("@/lib/notify", () => ({ notify: async () => undefined }));
const closed = vi.hoisted(() => ({ days: new Map<string, string>() }));
vi.mock("@/lib/studentAttendance/classDay", () => ({
  getNoClassReason: async (_db: unknown, _c: string, d: string) => closed.days.get(d) ?? null,
  sectionsOffOn: async () => new Map(),
}));
vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));
vi.mock("@/lib/college/semester", async (orig) => ({
  ...(await orig<typeof import("@/lib/college/semester")>()),
  resolveSectionCurrentSemester: async () => 1,
}));

import { addCrtItem, crtAttendanceView, describeCrt, removeCrtItem, resolveMarker, syncCrtSlots, crtSlotId, crtAssignmentId } from "./server";

const C = "colleges/c1";
const actor = { uid: "inc1", name: "Incharge" };
const marker = { markerType: "STAFF" as const, markerId: "st1", markerUid: "u9", markerName: "Lab Asst" };
const seed = () => fakeFs({
  [`${C}/sections/sec1`]: { name: "CSE-A", department: "CSE", courseId: "course1", year: 2 },
  [`${C}/courses/course1`]: { name: "B.Tech", departmentId: "d1" },
  [`${C}/timetableSlots/host`]: { sectionId: "sec1", day: "MON", periodNumber: 3, subjectId: "maths", subjectName: "Maths", facultyId: "f1", facultyName: "Ann", assignmentId: "a1", semester: 1, academicYear: "2026-27", source: "GENERATED" },
});
let fs: ReturnType<typeof seed>;
const docs = (prefix: string) => [...fs.db.docs.entries()].filter(([p]) => p.startsWith(`${C}/${prefix}/`)).map(([id, d]) => ({ id, ...(d as Record<string, unknown>) })) as Record<string, unknown>[];

beforeEach(() => { fs = seed(); });

describe("CRT overlay", () => {
  it("runs in an empty period on its own: a slot and an assignment with no subject underneath", async () => {
    const r = await addCrtItem(fs.firestore, "c1", "sec1", { day: "TUE", periodNumber: 2, ...marker }, actor);
    expect(r.ok).toBe(true);
    const crt = docs("timetableSlots").find((s) => s.kind === "CRT")!;
    expect(crt).toMatchObject({ day: "TUE", periodNumber: 2, markerUid: "u9" });
    expect(crt.hostAssignmentId).toBeUndefined();
    expect(docs("teachingAssignments")[0].hostAssignmentId).toBeUndefined();
    const view = await describeCrt(fs.firestore, "c1", "sec1");
    expect(view?.items[0]).toMatchObject({ hostIssue: "NONE" });
    expect(view?.items[0].host).toBeUndefined();
  });

  it("keeps the CRT period off the marker's teaching assignments by default, and puts it on them when asked (faculty only)", async () => {
    const faculty = { markerType: "FACULTY" as const, markerId: "f7", markerUid: "u7", markerName: "Dr Seven" };
    await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumber: 3, ...marker }, actor);
    expect(docs("teachingAssignments")[0]).toMatchObject({ isNonTeachingLoad: true, excludeFromResume: true, inTeachingLoad: false });
    await addCrtItem(fs.firestore, "c1", "sec1", { day: "TUE", periodNumber: 2, ...faculty, inTeachingLoad: true }, actor);
    const shown = docs("teachingAssignments").find((a) => a.markerUid === "u7")!;
    expect(shown).toMatchObject({ crt: true, isNonTeachingLoad: false, excludeFromResume: false, inTeachingLoad: true, hoursPerWeek: 1 });
    // Supporting staff cannot be put on a teaching load, whatever the request says.
    await addCrtItem(fs.firestore, "c1", "sec1", { day: "WED", periodNumber: 1, ...marker, inTeachingLoad: true }, actor);
    expect(docs("teachingAssignments").filter((a) => a.markerUid === "u9").every((a) => a.isNonTeachingLoad === true)).toBe(true);
  });

  it("adds one non-teaching slot + assignment beside the subject, keeping the subject's slot", async () => {
    const r = await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumber: 3, ...marker }, actor);
    expect(r.ok).toBe(true);
    const slots = docs("timetableSlots");
    expect(slots).toHaveLength(2);
    const crt = slots.find((s) => s.kind === "CRT")!;
    expect(crt).toMatchObject({ markerUid: "u9", markerType: "STAFF", facultyId: "st1", hostAssignmentId: "a1", source: "MANUAL" });
    const a = docs("teachingAssignments")[0];
    expect(a).toMatchObject({ crt: true, isNonTeachingLoad: true, excludeFromResume: true, countsForSubject: true, hostAssignmentId: "a1" });
    expect(slots.find((s) => String(s.id).endsWith("/host"))).toBeTruthy();
  });

  it("adds several periods of a day at once (with or without a subject), or none when one is refused", async () => {
    fs.db.docs.set(`${C}/timetableSlots/host4`, { ...(fs.db.docs.get(`${C}/timetableSlots/host`) as object), periodNumber: 4 });
    // Period 5 is empty - that is fine now; a repeated period number is counted once.
    expect((await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumbers: [4, 3, 3, 5], ...marker }, actor)).ok).toBe(true);
    expect(docs("timetableSlots").filter((s) => s.kind === "CRT").map((s) => s.periodNumber).sort()).toEqual([3, 4, 5]);
    // A period that already has CRT refuses the whole request and saves none of it.
    const again = await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumbers: [6, 5], ...marker }, actor);
    expect(again).toMatchObject({ ok: false, code: "CELL_HAS_CRT", error: expect.stringContaining("Period 5") });
    expect(docs("timetableSlots").filter((s) => s.kind === "CRT")).toHaveLength(3);
  });

  it("lets several faculty handle one period, each with their own slot, refusing only the same person twice", async () => {
    const second = { markerType: "STAFF" as const, markerId: "st2", markerUid: "u8", markerName: "Second Asst" };
    const r = await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumbers: [5], markers: [marker, second] }, actor);
    expect(r.ok).toBe(true);
    expect(docs("timetableSlots").filter((s) => s.kind === "CRT" && s.periodNumber === 5).map((s) => s.facultyId).sort()).toEqual(["st1", "st2"]);
    expect(await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumbers: [5], markers: [second] }, actor)).toMatchObject({ ok: false, code: "CELL_HAS_CRT" });
  });

  it("refuses a second CRT in the same cell, then removes the first cleanly", async () => {
    const first = await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumber: 3, ...marker }, actor);
    expect(await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumber: 3, ...marker }, actor)).toMatchObject({ ok: false, code: "CELL_HAS_CRT" });
    if (!first.ok) throw new Error("setup");
    expect((await removeCrtItem(fs.firestore, "c1", "sec1", first.id, actor)).ok).toBe(true);
    expect(docs("timetableSlots").filter((s) => s.kind === "CRT")).toHaveLength(0);
    // Nothing was marked, so no assignment is left behind to be listed as current.
    expect(docs("teachingAssignments").filter((x) => x.crt)).toHaveLength(0);
  });

  it("keeps a removed CRT period's assignment, retired, when attendance was recorded under it", async () => {
    const r = await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumber: 3, ...marker }, actor);
    if (!r.ok) throw new Error("setup");
    fs.db.docs.set(`${C}/crtAttendance/${crtAssignmentId("sec1", r.id)}_2026-12-14_3`, { assignmentId: crtAssignmentId("sec1", r.id), status: "SUBMITTED" });
    expect((await removeCrtItem(fs.firestore, "c1", "sec1", r.id, actor)).ok).toBe(true);
    expect(docs("teachingAssignments").filter((x) => x.crt)).toMatchObject([{ isPast: true }]);
  });

  it("sync is idempotent and follows a republished host subject", async () => {
    const r = await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumber: 3, ...marker, fromDate: "2026-12-01", toDate: "2026-12-31" }, actor);
    if (!r.ok) throw new Error("setup");
    fs.db.docs.set(`${C}/timetableSlots/host`, { ...(fs.db.docs.get(`${C}/timetableSlots/host`) as object), assignmentId: "a2" });
    const out = await syncCrtSlots(fs.firestore, "c1", "sec1", actor);
    expect(out).toMatchObject({ added: 0, removed: 0, updated: 1 });
    expect(docs("timetableSlots").filter((s) => s.kind === "CRT")).toHaveLength(1);
    expect(fs.db.docs.get(`${C}/timetableSlots/${crtSlotId("sec1", r.id)}`)).toMatchObject({ hostAssignmentId: "a2", activeFrom: "2026-12-01", activeTo: "2026-12-31" });
    const view = await describeCrt(fs.firestore, "c1", "sec1");
    expect(view?.items[0].host?.subjectName).toBe("Maths");
  });
});

describe("resolveMarker", () => {
  it("reads the person from their own record and refuses no login or an exited person", async () => {
    fs.db.docs.set(`${C}/supportingStaff/st1`, { legalName: "Lab Asst", userUid: "u9", status: "ACTIVE" });
    fs.db.docs.set(`${C}/supportingStaff/st2`, { legalName: "No Login" });
    fs.db.docs.set(`${C}/facultyMembers/f9`, { legalName: "Gone", userUid: "u8", status: "RESIGNED" });
    expect(await resolveMarker(fs.firestore, "c1", "STAFF", "st1")).toMatchObject({ ok: true, marker: { markerUid: "u9", markerName: "Lab Asst" } });
    expect(await resolveMarker(fs.firestore, "c1", "STAFF", "st2")).toMatchObject({ ok: false });
    expect(await resolveMarker(fs.firestore, "c1", "FACULTY", "f9")).toMatchObject({ ok: false });
    expect(await resolveMarker(fs.firestore, "c1", "BOSS", "x")).toMatchObject({ ok: false });
    expect(await resolveMarker(fs.firestore, "c1", "STAFF", "nobody")).toMatchObject({ ok: false });
  });
});

describe("crtAttendanceView", () => {
  // 2026-12-07, 12-14 and 12-21 are Mondays; the CRT period is Monday period 3.
  const submitted = (itemId: string, date: string, extra: object) => fs.db.docs.set(`${C}/crtAttendance/crt_sec1_${itemId}_${date}_3`, {
    status: "SUBMITTED", presentCount: 1, totalStudents: 2, entries: [{ name: "A", status: "PRESENT" }, { name: "B", status: "ABSENT" }], ...extra,
  });
  it("lists every CRT date up to today: marked (mirrored or not), a draft, a holiday and one nobody marked", async () => {
    closed.days = new Map([["2026-12-21", "Winter holiday"]]);
    const r = await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumber: 3, ...marker }, actor);
    if (!r.ok) throw new Error("setup");
    submitted(r.id, "2026-12-07", { mirrorsToAssignmentId: "a1" });
    fs.db.docs.set(`${C}/crtAttendance/crt_sec1_${r.id}_2026-12-14_3`, { status: "DRAFT", presentCount: 0, totalStudents: 2, entries: [] });
    const out = await crtAttendanceView(fs.firestore, "c1", "sec1", "2026-11-30", "2026-12-28", "2026-12-28");
    expect(out?.rows.map((x) => [x.date, x.status])).toEqual([
      ["2026-12-28", "NOT_MARKED"], ["2026-12-21", "NO_CLASS"], ["2026-12-14", "DRAFT"], ["2026-12-07", "SUBMITTED"], ["2026-11-30", "NOT_MARKED"],
    ]);
    const done = out!.rows.find((x) => x.date === "2026-12-07")!;
    expect(done).toMatchObject({ mirrored: true, presentCount: 1, totalStudents: 2, absentees: ["B"], markerName: "Lab Asst" });
    expect(out!.rows.find((x) => x.date === "2026-12-21")?.noClassReason).toBe("Winter holiday");
  });
  it("flags a past CRT period nobody marked, and shows why the subject did not take the marks", async () => {
    closed.days = new Map();
    const r = await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumber: 3, ...marker }, actor);
    if (!r.ok) throw new Error("setup");
    submitted(r.id, "2026-12-14", { mirrorNote: "The subject faculty has already started marking this period; CRT is recorded on its own." });
    const out = await crtAttendanceView(fs.firestore, "c1", "sec1", "2026-12-07", "2026-12-14", "2026-12-14");
    expect(out!.rows.map((x) => [x.date, x.status])).toEqual([["2026-12-14", "SUBMITTED"], ["2026-12-07", "NOT_MARKED"]]);
    expect(out!.rows[0]).toMatchObject({ mirrorNote: expect.stringContaining("already started") });
    expect(out!.rows[0].mirrored).toBeUndefined();
  });
  it("has nothing for a section with no CRT, or dates not yet due", async () => {
    closed.days = new Map();
    expect(await crtAttendanceView(fs.firestore, "c1", "sec1", "2026-12-01", "2026-12-31", "2026-12-31")).toEqual({ rows: [] });
    const r = await addCrtItem(fs.firestore, "c1", "sec1", { day: "MON", periodNumber: 3, ...marker }, actor);
    if (!r.ok) throw new Error("setup");
    expect((await crtAttendanceView(fs.firestore, "c1", "sec1", "2026-12-15", "2026-12-31", "2026-12-16"))?.rows).toEqual([]);
  });
});
