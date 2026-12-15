import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// CRT (Campus Recruitment Training) through POST (open) and PATCH (submit): kept apart from the class sessions, and
// copied onto the subject's session when the item says CRT counts for the subject.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  role: "COLLEGE_STAFF",
  uid: "u9",
  tally: [] as unknown[],
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: "c1", uid: h.uid, role: h.role }),
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async () => "x", resolveSlotOwnerId: async () => "st1" }));
vi.mock("@/lib/studentAttendance/classDay", () => ({ getNoClassReason: async () => null, sectionsOffOn: async () => new Map() }));
vi.mock("@/lib/timetable/currentPeriod", () => ({
  checkFacultyPeriodWindow: async () => ({ ok: true, slot: { periodNumber: 3 }, startTime: "09:00", endTime: "09:50" }),
  periodWindowMessage: () => "closed",
}));
vi.mock("@/lib/studentAttendance/lateMarkServer", () => ({ checkLatePeriod: async () => ({ ok: false }), notifyLateMark: async () => {} }));
vi.mock("@/lib/attendance/checkInRuleServer", () => ({ checkMarkGate: async () => ({ ok: true }) }));
vi.mock("@/lib/studentAttendance/labAllocation", () => ({ checkAllocatedAccess: async () => ({ ok: false }) }));
vi.mock("@/lib/students/labFacultyWindow", () => ({ loadLabWindows: async () => ({}), facultyActiveOn: () => true }));
vi.mock("@/lib/students/labBatchMode", () => ({ loadLabBatchModes: async () => ({}), effectiveLabBatch: () => undefined }));
vi.mock("@/lib/studentAttendance/labClash", async () => ({
  ...(await vi.importActual<typeof import("@/lib/studentAttendance/labClash")>("@/lib/studentAttendance/labClash")),
  findLabClash: async () => { throw new Error("a CRT period must not be lab-clash checked"); },
}));
vi.mock("@/lib/students/sectionRosterCache", () => ({
  fetchSectionStudentsCached: async () => [{ id: "s1", rollNumber: "1", name: "A" }, { id: "s2", rollNumber: "2", name: "B" }],
}));
vi.mock("@/lib/studentAttendance/academicYearWindow", () => ({ resolveAcademicYearForDate: async () => "2026-27" }));
vi.mock("@/lib/leave/periodCoverage", () => ({ resolveSubstituteSlotsForDate: async () => new Map() }));
vi.mock("@/lib/studentAttendance/dayTally", () => ({ applyTallyDeltaInTx: (...a: unknown[]) => { h.tally.push(a[4]); } }));
vi.mock("@/lib/studentAttendance/onDuty", async () => ({
  ...(await vi.importActual<typeof import("@/lib/studentAttendance/onDuty")>("@/lib/studentAttendance/onDuty")),
  loadOnDutyDay: async () => null,
}));

import { POST } from "./route";
import { PATCH } from "./[id]/route";

const C = "colleges/c1";
const CRT_ID = "crt_sec1_i1";
const SID = `${CRT_ID}_2026-12-14_3`;
const HOST_SID = "a1_2026-12-14_3";
const OWN_SID = "crtown_sec1_2026-12-14_3";
const req = (body: unknown, method = "POST") => new Request("http://localhost/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const open = (assignmentId = CRT_ID) => POST(req({ assignmentId, date: "2026-12-14", periodNumber: 3 }));
const submit = () => PATCH(req({ entries: [{ studentId: "s1", status: "PRESENT" }, { studentId: "s2", status: "ABSENT" }], submit: true }, "PATCH"), { params: Promise.resolve({ id: SID }) });
const crtDoc = () => h.db.get(`${C}/crtAttendance/${SID}`) as Record<string, unknown> | undefined;
const hostDoc = () => h.db.get(`${C}/studentAttendance/${HOST_SID}`) as Record<string, unknown> | undefined;

function seed(extra: Record<string, unknown> = {}, counts = true) {
  h.db = new FakeFirestore({
    [`${C}/teachingAssignments/${CRT_ID}`]: { facultyId: "st1", facultyName: "Lab Asst", markerUid: "u9", markerType: "STAFF", crt: true, hostAssignmentId: "a1", countsForSubject: counts, sectionId: "sec1", subjectId: "crt-overlay", subjectName: "CRT", subjectCode: "CRT", subjectType: "NON_TEACHING", timetableSemester: 1 },
    [`${C}/teachingAssignments/a1`]: { facultyId: "f1", facultyName: "Dr Rao", sectionId: "sec1", subjectId: "maths", subjectName: "Maths", subjectCode: "M1", subjectType: "THEORY", timetableSemester: 1 },
    [`${C}/teachingAssignments/a2`]: { facultyId: "f1", facultyName: "Dr Rao", sectionId: "sec1", subjectId: "maths", subjectName: "Maths", subjectCode: "M1", timetableSemester: 1 },
    [`${C}/facultyMembers/f1`]: { userUid: "uRao", legalName: "Dr Rao" },
    [`${C}/sections/sec1`]: { department: "CSE", name: "A", year: 2, courseId: "btech" },
    ...extra,
  });
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  h.role = "COLLEGE_STAFF"; h.uid = "u9"; h.tally = [];
  seed();
});

describe("CRT attendance", () => {
  it("lets the supporting staff it was given to open it - in its own collection, topic CRT, even beside the subject's session", async () => {
    h.db.docs.set(`${C}/studentAttendance/other_2026-12-14_3`, { sectionId: "sec1", date: "2026-12-14", periodNumber: 3, assignmentId: "a1", subjectId: "maths", status: "DRAFT", entries: [] });
    const res = await open();
    expect(res.status).toBe(201);
    expect(crtDoc()).toMatchObject({ crt: true, classNotes: "CRT", totalStudents: 2, facultyId: "u9" });
    expect(h.db.get(`${C}/studentAttendance/${SID}`)).toBeUndefined();
  });

  it("in an empty period (no subject) there is no topic to enter - submits as CRT and counts for the students under the subject CRT", async () => {
    seed({ [`${C}/teachingAssignments/${CRT_ID}`]: { facultyId: "st1", facultyName: "Lab Asst", markerUid: "u9", markerType: "STAFF", crt: true, countsForSubject: true, sectionId: "sec1", subjectId: "crt-overlay", subjectName: "CRT", subjectCode: "CRT", subjectType: "NON_TEACHING", timetableSemester: 1 } });
    expect((await open()).status).toBe(201);
    expect(crtDoc()).toMatchObject({ crt: true, classNotes: "CRT" });
    const entries = [{ studentId: "s1", status: "PRESENT" }, { studentId: "s2", status: "ABSENT" }];
    const res = await PATCH(req({ entries, submit: true }, "PATCH"), { params: Promise.resolve({ id: SID }) });
    expect(res.status).toBe(200);
    expect(crtDoc()).toMatchObject({ status: "SUBMITTED", classNotes: "CRT" });
    // No subject under it: CRT is a subject of its own for the students - one counted session, held and attended once.
    expect(h.db.get(`${C}/studentAttendance/${OWN_SID}`)).toMatchObject({ status: "SUBMITTED", subjectId: "crt-overlay", subjectName: "CRT", crtOwn: true, presentCount: 1, totalStudents: 2, facultyId: "u9" });
    expect(h.tally).toHaveLength(1);
    expect(h.tally[0]).toMatchObject({ subjectId: "crt-overlay" });
  });

  it("several faculty on one empty period: the first to submit counts once, a colleague is told it is already marked", async () => {
    const own = (id: string, uid: string) => ({ facultyId: id, facultyName: id, markerUid: uid, markerType: "STAFF", crt: true, countsForSubject: false, sectionId: "sec1", subjectId: "crt-overlay", subjectName: "CRT", subjectCode: "CRT", subjectType: "NON_TEACHING", timetableSemester: 1 });
    seed({ [`${C}/teachingAssignments/${CRT_ID}`]: own("st1", "u9"), [`${C}/teachingAssignments/crt_sec1_i2`]: own("st1", "u8") });
    expect((await open()).status).toBe(201);
    expect((await submit()).status).toBe(200);
    expect(h.tally).toHaveLength(1);
    h.uid = "u8";
    const refused = await open("crt_sec1_i2");
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe("ALREADY_MARKED");
    expect(h.tally).toHaveLength(1);
  });

  it("refuses a supporting-staff login on any ordinary subject", async () => {
    const res = await open("a1");
    expect(res.status).toBe(403);
  });

  it("refuses supporting staff it was not given to", async () => {
    h.uid = "someone-else";
    expect((await open()).status).toBe(403);
  });

  it("submit copies the marks onto the subject's session once, owned by the subject faculty, and counts it once", async () => {
    await open();
    const res = await submit();
    expect(res.status).toBe(200);
    expect(crtDoc()).toMatchObject({ status: "SUBMITTED", mirrorsToAssignmentId: "a1" });
    expect(hostDoc()).toMatchObject({ status: "SUBMITTED", assignmentId: "a1", subjectId: "maths", facultyId: "uRao", classNotes: "CRT", mirroredFrom: SID, presentCount: 1, totalStudents: 2 });
    // exactly one tally write: the subject's. The CRT session itself never counts.
    expect(h.tally).toHaveLength(1);
    expect(h.tally[0]).toMatchObject({ subjectId: "maths" });
  });

  it("records CRT on its own when the item says so - the subject is untouched", async () => {
    seed({}, false);
    await open();
    expect((await submit()).status).toBe(200);
    expect(hostDoc()).toBeUndefined();
    expect(crtDoc()).toMatchObject({ status: "SUBMITTED", mirrorNote: expect.stringContaining("separately") });
    expect(h.tally).toHaveLength(0);
  });

  it("never overwrites a subject session the faculty already submitted", async () => {
    await open();
    h.db.docs.set(`${C}/studentAttendance/${HOST_SID}`, { assignmentId: "a1", status: "SUBMITTED", entries: [{ studentId: "s1", status: "ABSENT" }], subjectId: "maths" });
    expect((await submit()).status).toBe(200);
    expect(hostDoc()).toMatchObject({ status: "SUBMITTED", entries: [{ studentId: "s1", status: "ABSENT" }] });
    expect(crtDoc()).toMatchObject({ status: "SUBMITTED", mirrorNote: expect.stringContaining("already submitted") });
    expect(h.tally).toHaveLength(0);
  });

  it("faculty marker (PANEL_MEMBER) works the same way", async () => {
    h.role = "PANEL_MEMBER";
    expect((await open()).status).toBe(201);
    expect((await submit()).status).toBe(200);
    expect(hostDoc()).toMatchObject({ mirroredFrom: SID });
  });

  it("supporting staff cannot save an ordinary session", async () => {
    const res = await PATCH(req({ submit: true }, "PATCH"), { params: Promise.resolve({ id: "a1_2026-12-14_3" }) });
    expect(res.status).toBe(403);
  });
});
