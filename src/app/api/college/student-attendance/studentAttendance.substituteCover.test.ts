import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// Leave cover of (1) a counselling period - the substitute takes the absent counsellor's students, never their own
// subject, and can still mark their own counselling students; (2) a period the absent faculty had taken over through
// Adjust a Class, by a substitute who doesn't teach that section (it used to vanish). Real routes and rules.

const h = vi.hoisted(() => ({
  db: null as unknown as FakeFirestore,
  me: { uid: "uB", facultyId: "fB" },
  students: [{ id: "s1", rollNumber: "1", name: "A", mentorUid: "uA" }, { id: "s2", rollNumber: "2", name: "B", mentorUid: "uB" }],
}));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => ({ collegeId: "c1", uid: h.me.uid, role: "PANEL_MEMBER" }),
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/faculty/resolveFacultyMemberId", () => ({ resolveFacultyMemberId: async () => h.me.facultyId, resolveSlotOwnerId: async () => h.me.facultyId }));
vi.mock("@/lib/studentAttendance/classDay", () => ({ getNoClassReason: async () => null, getNoClassReasonCached: async () => null, getTimetableDay: async () => null, sectionsOffOn: async () => new Map() }));
vi.mock("@/lib/students/sectionRosterCache", () => ({
  fetchSectionStudentsCached: async (_ref: unknown, q: { counsellorUid?: string }) => h.students.filter((s) => !q.counsellorUid || s.mentorUid === q.counsellorUid),
}));
vi.mock("@/lib/college/collegeAcademicYear", () => ({ resolveCollegeAcademicYear: async () => "2026-27" }));
vi.mock("@/lib/studentAttendance/academicYearWindow", () => ({ resolveAcademicYearForDate: async () => "2026-27" }));
vi.mock("@/lib/studentAttendance/onDuty", async () => ({
  ...(await vi.importActual<typeof import("@/lib/studentAttendance/onDuty")>("@/lib/studentAttendance/onDuty")),
  loadOnDutyDay: async () => null,
}));
vi.mock("@/lib/studentAttendance/dayTally", () => ({ applyTallyDeltaInTx: () => {} }));

import { invalidateClassAdjustmentCache } from "@/lib/classAdjustments/inForce";
import { invalidateSubstitutionCache } from "@/lib/leave/periodCoverage";
import { POST } from "./route";
import { PATCH } from "./[id]/route";
import { GET as todayPeriods } from "./today-periods/route";

const C = "colleges/c1";
const DATE = "2026-10-06"; // a Tuesday
const slot = (facultyId: string, assignmentId: string, sectionId: string, subjectId: string, subjectName: string, periodNumber: number, extra = {}) =>
  ({ facultyId, assignmentId, sectionId, subjectId, subjectName, periodNumber, day: "TUE", courseId: "co1", year: 3, department: "ME", ...extra });
const asg = (facultyId: string, sectionId: string, subjectId: string, subjectName: string, extra = {}) =>
  ({ facultyId, facultyName: facultyId, sectionId, sectionName: "A", subjectId, subjectName, subjectCode: subjectId, subjectType: "THEORY", ...extra });
const leave = (uid: string, subs: { timetableSlotId: string; sectionId: string; periodNumber: number; subjectId: string; to: string }[]) => ({
  status: "APPROVED", uid, employeeName: uid, toDate: new Date("2026-10-06T00:00:00Z"),
  periodSubstitutions: subs.map((s) => ({ date: DATE, day: "TUE", periodNumber: s.periodNumber, timetableSlotId: s.timetableSlotId, sectionId: s.sectionId, subjectId: s.subjectId, subjectName: s.subjectId, substituteFacultyId: s.to, substituteFacultyName: s.to })),
});

const json = (body: unknown, method = "POST") => new Request("http://localhost/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const open = (assignmentId: string, periodNumber: number) => POST(json({ assignmentId, date: DATE, periodNumber }));
// Every student on the sheet has to be marked for a submit.
const submit = (id: string, ...ids: string[]) => PATCH(json({ entries: ids.map((studentId) => ({ studentId, status: "PRESENT" })), classNotes: "done", submit: true }, "PATCH"), { params: Promise.resolve({ id }) });
const stored = (id: string) => h.db.get(`${C}/studentAttendance/${id}`) as Record<string, unknown> & { entries: { studentId: string }[] } | undefined;
type Listed = { assignmentId: string; periodNumber: number; sharedSubmittedBy: string | null; attendanceOnly: boolean; sessionStatus: string | null };
const listed = async () => ((await (await todayPeriods(new Request("http://localhost/x"))).json()) as { periods: Listed[] }).periods;
const at = (hhmm: string) => vi.setSystemTime(new Date(`${DATE}T${hhmm}:00+05:30`));
const as = (facultyId: string) => { h.me = { uid: facultyId.replace("f", "u"), facultyId }; };

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.useFakeTimers({ toFake: ["Date"] });
  at("10:10");
  as("fB");
  invalidateClassAdjustmentCache();
  invalidateSubstitutionCache();
  h.db = new FakeFirestore({
    [`${C}/courseYearTimings/co1_year3`]: { courseId: "co1", year: 3, collegeEndTime: "17:00", periods: [{ period: 1, startTime: "09:00", endTime: "09:50" }, { period: 2, startTime: "10:00", endTime: "10:50" }, { period: 3, startTime: "11:00", endTime: "11:50" }] },
    [`${C}/sections/sec1`]: { department: "ME", name: "A", year: 3, courseId: "co1" },
    [`${C}/sections/sec2`]: { department: "ME", name: "B", year: 3, courseId: "co1" },
    [`${C}/subjects/subC`]: { type: "NON_TEACHING" },
    [`${C}/subjects/subY`]: { type: "PRACTICAL" },
    [`${C}/subjects/subA`]: { type: "THEORY" },
    ...Object.fromEntries(["fA", "fB", "fM", "fY", "fO"].map((id) => [`${C}/facultyMembers/${id}`, { legalName: id, userUid: id.replace("f", "u") }])),
    // Counselling, period 2: Asha (fA) and Bala (fB) each with their own students; Mohan (fM) teaches theory there.
    [`${C}/timetableSlots/slotCA`]: slot("fA", "aCA", "sec1", "subC", "Counselling", 2, { counsellorUid: "uA" }),
    [`${C}/timetableSlots/slotCB`]: slot("fB", "aCB", "sec1", "subC", "Counselling", 2, { counsellorUid: "uB" }),
    [`${C}/teachingAssignments/aCA`]: asg("fA", "sec1", "subC", "Counselling", { counselling: true, counsellorUid: "uA" }),
    [`${C}/teachingAssignments/aCB`]: asg("fB", "sec1", "subC", "Counselling", { counselling: true, counsellorUid: "uB" }),
    [`${C}/teachingAssignments/aM`]: asg("fM", "sec1", "subM", "Maths"),
    // Period 3 of sec2 is Yamini's lab; Asha took it over to teach her own subject. fO teaches nothing in sec2.
    [`${C}/timetableSlots/slotY`]: slot("fY", "aY", "sec2", "subY", "Lab Y", 3),
    [`${C}/teachingAssignments/aY`]: asg("fY", "sec2", "subY", "Lab Y", { subjectType: "PRACTICAL" }),
    [`${C}/teachingAssignments/aTaken`]: asg("fA", "sec2", "subA", "Thermodynamics"),
    [`${C}/classAdjustments/adj1`]: { date: DATE, status: "ACCEPTED", legs: [{ slotId: "slotY", sectionId: "sec2", sectionName: "B", day: "TUE", periodNumber: 3, fromFacultyId: "fY", fromFacultyName: "Yamini", fromAssignmentId: "aY", fromSubjectId: "subY", fromSubjectName: "Lab Y", toFacultyId: "fA", toFacultyName: "Asha", toAssignmentId: "aTaken", toSubjectId: "subA", toSubjectName: "Thermodynamics", courseId: "co1", year: 3, department: "ME" }] },
  });
});
afterEach(() => vi.useRealTimers());

const coverCounselling = (to: string) => h.db.collection(`${C}/leaveRequests`).doc("l1").set(leave("uA", [{ timetableSlotId: "slotCA", sectionId: "sec1", periodNumber: 2, subjectId: "subC", to }]));
const coverTaken = (to: string) => h.db.collection(`${C}/leaveRequests`).doc("l2").set(leave("uA", [{ timetableSlotId: "slotY", sectionId: "sec2", periodNumber: 3, subjectId: "subY", to }]));

describe("leave cover of a counselling period", () => {
  it("a co-counsellor marks the absent counsellor's students AND their own, neither shown as already done", async () => {
    await coverCounselling("fB");
    expect((await listed()).map((p) => [p.assignmentId, p.attendanceOnly]).sort()).toEqual([["aCA", true], ["aCB", false]]);

    expect((await open("aCA", 2)).status).toBe(201);
    expect(stored(`aCA_${DATE}_2`)!.entries.map((e) => e.studentId)).toEqual(["s1"]);
    expect((await submit(`aCA_${DATE}_2`, "s1")).status).toBe(200);

    expect((await listed()).find((p) => p.assignmentId === "aCB")).toMatchObject({ sharedSubmittedBy: null, sessionStatus: null });
    expect((await open("aCB", 2)).status).toBe(201);
    expect(stored(`aCB_${DATE}_2`)!.entries.map((e) => e.studentId)).toEqual(["s2"]);
  });

  it("marking their own first doesn't hide the covered one", async () => {
    await coverCounselling("fB");
    await open("aCB", 2);
    expect((await submit(`aCB_${DATE}_2`, "s2")).status).toBe(200);
    expect((await listed()).find((p) => p.assignmentId === "aCA")).toMatchObject({ sharedSubmittedBy: null, sessionStatus: null });
    expect((await open("aCA", 2)).status).toBe(201);
  });

  it("a substitute who teaches the section gets the counselling students, not their own subject", async () => {
    as("fM");
    await coverCounselling("fM");
    expect((await listed()).map((p) => [p.assignmentId, p.attendanceOnly])).toEqual([["aCA", true]]);
    expect((await open("aM", 2)).status).toBe(403);
    expect((await open("aCA", 2)).status).toBe(201);
    expect(stored(`aCA_${DATE}_2`)!.entries.map((e) => e.studentId)).toEqual(["s1"]);
  });
});

describe("leave cover of a period taken over through Adjust a Class", () => {
  beforeEach(() => at("11:10"));

  // The period handed over was Yamini's LAB, so it stays her lab (lib/classAdjustments/inForce.ts `giverLab`):
  // Asha marks it under Yamini's assignment, and so does whoever covers Asha. A theory period instead becomes
  // the taker's own subject.
  const theory = () => h.db.collection(`${C}/subjects`).doc("subY").set({ type: "THEORY" });
  const cases = [
    { name: "a lab", setUp: async () => {}, assignment: "aY", subjectName: "Lab Y", other: "aTaken" },
    { name: "a theory period", setUp: theory, assignment: "aTaken", subjectName: "Thermodynamics", other: "aY" },
  ];

  describe.each(cases)("$name", ({ setUp, assignment, subjectName, other }) => {
    beforeEach(async () => { await setUp(); });

    it("a substitute who doesn't teach the section sees it, opens it and submits it", async () => {
      as("fO");
      await coverTaken("fO");
      expect((await listed()).map((p) => [p.assignmentId, p.periodNumber, p.attendanceOnly])).toEqual([[assignment, 3, true]]);
      expect((await open(assignment, 3)).status).toBe(201);
      expect(stored(`${assignment}_${DATE}_3`)).toMatchObject({ subjectName, attendanceOnly: true, substituteForFacultyId: "uA", facultyId: "uO" });
      expect((await submit(`${assignment}_${DATE}_3`, "s1", "s2")).status).toBe(200);
      expect(stored(`${assignment}_${DATE}_3`)!.status).toBe("SUBMITTED");
    });

    it("nobody can open it without the cover, and the cover opens no other class of that period", async () => {
      as("fO");
      expect((await open(assignment, 3)).status).toBe(403);
      await coverTaken("fO");
      invalidateSubstitutionCache();
      expect((await open(other, 3)).status).toBe(403);
    });
  });
});

describe("the person on leave, for a period their substitute holds", () => {
  // Period 1, sec1: Asha's (fA) theory class. Mohan (fM) teaches that section; Omar (fO) does not.
  const setUp = async (to: string) => {
    at("09:10");
    await h.db.collection(`${C}/timetableSlots`).doc("slotT").set(slot("fA", "aA", "sec1", "subA", "Thermodynamics", 1));
    await h.db.collection(`${C}/teachingAssignments`).doc("aA").set(asg("fA", "sec1", "subA", "Thermodynamics"));
    await h.db.collection(`${C}/leaveRequests`).doc("l3").set(leave("uA", [{ timetableSlotId: "slotT", sectionId: "sec1", periodNumber: 1, subjectId: "subA", to }]));
  };
  const mine = async () => (await listed()).filter((p) => p.periodNumber === 1);

  it.each(["fM", "fO"])("is neither listed nor open to post (substitute %s)", async (to) => {
    await setUp(to);
    as("fA");
    expect(await mine()).toEqual([]);
    const res = await open("aA", 1);
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe(`${to} is taking this class as your substitute.`);
  });

  it("a lab is hidden from them too, and the substitute marks it for them (attendance only), even teaching the section", async () => {
    await h.db.collection(`${C}/subjects`).doc("subA").set({ type: "PRACTICAL" });
    await setUp("fM");
    as("fA");
    expect(await mine()).toEqual([]);
    expect((await open("aA", 1)).status).toBe(403);
    as("fM");
    expect((await mine()).map((p) => [p.assignmentId, p.attendanceOnly])).toEqual([["aA", true]]);
  });

  it("a substitute who teaches the section posts under their own subject", async () => {
    await setUp("fM");
    as("fM");
    expect((await mine()).map((p) => [p.assignmentId, p.attendanceOnly])).toEqual([["aM", false]]);
    expect((await open("aM", 1)).status).toBe(201);
  });

  it("an attendance-only cover stays with the person on leave, who can view it once submitted", async () => {
    await setUp("fO");
    as("fO");
    expect((await open("aA", 1)).status).toBe(201);
    expect((await submit(`aA_${DATE}_1`, "s1", "s2")).status).toBe(200);
    as("fA");
    expect((await mine()).map((p) => [p.assignmentId, p.sessionStatus])).toEqual([["aA", "SUBMITTED"]]);
  });
});
