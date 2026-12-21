// Regular exam fees charge only what the section was taught: the semester's curriculum AND the section's timetable
// for that semester (live, else the semester archive; no timetable known = the curriculum as before). The student's
// attendance in exactly those subjects is shown beside them.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { fakeFs, type FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";
import { slotSubjectIds } from "./timetableSubjects";
import { clearDepartmentTallyCache } from "@/lib/studentAttendance/history";

const state = vi.hoisted(() => ({
  db: null as unknown,
  session: { uid: "cell", role: "EXAM_CELL", collegeId: "c1", email: "x@y.z" },
}));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => state.db }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async (...roles: string[]) => {
    if (!roles.includes(state.session.role)) throw new Error("UNAUTHORIZED");
    return state.session;
  },
  requireRole: async (...roles: string[]) => {
    if (!roles.includes(state.session.role)) throw new Error("UNAUTHORIZED");
    return state.session;
  },
  requireSuperAdmin: async () => {
    if (state.session.role !== "SUPER_ADMIN") throw new Error("UNAUTHORIZED");
    return state.session;
  },
}));
vi.mock("@/lib/notify", () => ({ notify: async () => {}, batchNotify: async () => {} }));

import { PUT as saveSettings } from "@/app/api/admin/settings/exam-fee/[collegeId]/route";
import { POST as createRoute } from "@/app/api/college/exam-fees/notifications/route";
import { PATCH as patchRoute } from "@/app/api/college/exam-fees/notifications/[id]/route";
import { POST as studentsRoute } from "@/app/api/college/exam-fees/notifications/[id]/students/route";
import { GET as myRoute } from "@/app/api/college/student/me/exam-fees/route";
import { POST as startRoute } from "@/app/api/college/payments/ccavenue/start/route";
import { forgetExamFeeEnabled } from "./enabled";

const C = "colleges/c1";
let db: FakeFirestore;

const as = (role: string, uid: string) => { state.session = { uid, role, collegeId: "c1", email: `${uid}@x.in` }; };
const req = (method: string, body?: unknown, url = "http://localhost/api/x") =>
  new Request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) });
const p = <T extends Record<string, string>>(v: T) => ({ params: Promise.resolve(v) });
const ts = (iso: string) => Timestamp.fromDate(new Date(`${iso}T00:00:00Z`));

const curriculum = (id: string, code: string) => ({
  departmentId: "d1", courseId: "course1", year: 2, semester: 3, subjectId: id, subjectCode: code, subjectName: `Subject ${code}`, regulation: "R23",
});
const slot = (subjectId: string, semester: number | null, extra: Record<string, unknown> = {}) => ({
  sectionId: "secA", subjectId, day: "MON", periodNumber: 1, ...(semester == null ? {} : { semester }), ...extra,
});
const session = (subjectId: string, date: string, status: "PRESENT" | "ABSENT") => ({
  department: "CSE", sectionId: "secA", assignmentId: `as_${subjectId}`, subjectId, subjectName: `Subject ${subjectId}`, subjectCode: subjectId.toUpperCase(),
  date, periodNumber: 1, status: "SUBMITTED", entries: [{ studentId: "st1", rollNumber: "26A1", name: "Student u1", status }],
});

const notice = {
  title: "III Semester Regular", courseKey: "cat1", courseName: "B.Tech", courseIds: ["course1"], year: 2, semester: 3,
  regulation: "R23", examType: "REGULAR", examMonth: "2027-01", lastDate: "2099-01-10", slabs: [],
};

beforeEach(() => {
  process.env.PAYMENT_CONFIG_SECRET = "p".repeat(40);
  forgetExamFeeEnabled("c1");
  clearDepartmentTallyCache();
  const fake = fakeFs({
    "colleges/c1": { name: "Vishnu Women's University", code: "VWU" },
    [`${C}/courses/course1`]: { name: "B.Tech", departmentId: "d1", catalogId: "cat1", durationYears: 4 },
    [`${C}/departments/d1`]: { name: "CSE", isActive: true, courseIds: ["course1"] },
    [`${C}/sections/secA`]: { name: "A", department: "CSE", year: 2, courseId: "course1" },
    [`${C}/courseYearTimings/course1_year2`]: {
      courseId: "course1", year: 2,
      semesters: [{ semester: 3, startDate: ts("2026-07-01"), endDate: ts("2026-11-30") }, { semester: 4, startDate: ts("2026-12-07"), endDate: ts("2027-04-30") }],
    },
    [`${C}/students/st1`]: { uid: "u1", name: "Student u1", rollNumber: "26A1", rollNumberUpper: "26A1", year: 2, status: "REGULAR", department: "CSE", courseId: "course1", course: "B.Tech", regulation: "R23", section: "A" },
    // Semester 3 curriculum: s1, s2, s3.
    [`${C}/subjectSemesterAssignments/a1`]: curriculum("s1", "CS301"),
    [`${C}/subjectSemesterAssignments/a2`]: curriculum("s2", "CS302"),
    [`${C}/subjectSemesterAssignments/a3`]: curriculum("s3", "CS303"),
    [`${C}/subjects/s1`]: { code: "CS301", category: "PCC" },
    [`${C}/subjects/s2`]: { code: "CS302", category: "PCC" },
    [`${C}/subjects/s3`]: { code: "CS303", category: "PCC" },
  });
  db = fake.db;
  state.db = fake.firestore;
});

async function release() {
  as("SUPER_ADMIN", "sa");
  await saveSettings(req("PUT", { enabled: true, env: "TEST", merchantId: "123", accessCode: "ACCESS123", workingKey: "ABCDEF0123456789ABCDEF0123456789" }), p({ collegeId: "c1" }));
  forgetExamFeeEnabled("c1");
  as("EXAM_CELL", "cell");
  const created = await (await createRoute(req("POST", notice))).json();
  const id = created.notification.id as string;
  const res = await patchRoute(req("PATCH", { action: "publish", subjects: [{ subjectId: "s1", fee: 300 }, { subjectId: "s2", fee: 250 }, { subjectId: "s3", fee: 200 }] }), p({ id }));
  expect(res.status).toBe(200);
  return id;
}
type Mine = { notifications: { subjects: { subjectId: string }[]; attendance: { from: string; to: string; subjects: { subjectId: string; held: number; attended: number; percent: number | null }[]; total: { held: number; attended: number; percent: number | null } } | null }[] };
const mine = async (): Promise<Mine> => { as("STUDENT", "u1"); return (await myRoute()).json(); };
const ids = (m: Mine) => m.notifications[0].subjects.map((s) => s.subjectId).sort();
const seed = (path: string, data: Record<string, unknown>) => db.docs.set(`${C}/${path}`, data);

describe("which slots are a semester's subjects (pure)", () => {
  it("takes the semester's tagged periods, untagged only when asked, never CRT or counselling", () => {
    const slots = [
      { subjectId: "a", semester: 3 }, { subjectId: "b", semester: 4 }, { subjectId: "c" },
      { subjectId: "crt", semester: 3, kind: "CRT" }, { subjectId: "coun", semester: 3, counsellorUid: "f9" }, { semester: 3 },
    ];
    expect([...slotSubjectIds(slots, 3, { untagged: false })]).toEqual(["a"]);
    expect([...slotSubjectIds(slots, 3, { untagged: true })].sort()).toEqual(["a", "c"]);
  });
});

describe("Regular exam fee: curriculum AND timetable", () => {
  it("no timetable known: the whole curriculum, as before", async () => {
    await release();
    expect(ids(await mine())).toEqual(["s1", "s2", "s3"]);
  });

  it("live timetable: only curriculum subjects on it; a subject on the timetable but not in the curriculum never shows", async () => {
    seed("timetableSlots/t1", slot("s1", 3));
    seed("timetableSlots/t2", slot("s2", 3, { periodNumber: 2 }));
    seed("timetableSlots/t3", slot("x9", 3, { periodNumber: 3 })); // e.g. last semester's subject left on the timetable
    seed("timetableSlots/t4", slot("s3", 4, { periodNumber: 4 })); // another semester's period
    const id = await release();
    expect(ids(await mine())).toEqual(["s1", "s2"]);
    // The server refuses a subject that isn't listed for the student, whatever the browser sends.
    const res = await (async () => { as("STUDENT", "u1"); return startRoute(req("POST", { purpose: { kind: "EXAM", notificationId: id, subjectIds: ["s3"], amount: 1 } }, "https://fms.example.in/api/college/payments/ccavenue/start")); })();
    expect(res.status).toBe(409);
    // The Exam Cell can still add it for this student.
    as("EXAM_CELL", "cell");
    expect((await studentsRoute(req("POST", { rollNumber: "26A1", action: "ADD", subjectIds: ["s3"] }), p({ id }))).status).toBe(200);
    expect(ids(await mine())).toEqual(["s1", "s2", "s3"]);
  });

  it("semester over and its timetable replaced: the semester archive's copy decides", async () => {
    seed("timetableSlots/n1", slot("s9", 4)); // the live timetable is already semester 4
    seed("semesterArchives/course1_y2__s3__2026-07-01", { courseId: "course1", year: 2, semester: 3, start: "2026-07-01" });
    seed("semesterArchives/course1_y2__s3__2026-07-01/sections/secA", { sectionName: "A", department: "CSE", assignments: [], slots: [
      { id: "o1", data: slot("s1", 3) }, { id: "o2", data: slot("s3", 3, { periodNumber: 2 }) },
    ] });
    await release();
    expect(ids(await mine())).toEqual(["s1", "s3"]);
  });

  it("an earlier semester with no copy of its timetable: the curriculum, never the new semester's untagged periods", async () => {
    seed("timetableSlots/n1", slot("s9", 4));
    seed("timetableSlots/n2", slot("s1", null, { periodNumber: 2 })); // untagged, part of the semester-4 timetable
    await release();
    expect(ids(await mine())).toEqual(["s1", "s2", "s3"]);
  });

  it("a timetable with no semester tags at all is the timetable", async () => {
    seed("timetableSlots/u1", slot("s2", null));
    await release();
    expect(ids(await mine())).toEqual(["s2"]);
  });

  it("shows the student's attendance that semester in exactly the listed subjects", async () => {
    seed("timetableSlots/t1", slot("s1", 3));
    seed("timetableSlots/t2", slot("s2", 3, { periodNumber: 2 }));
    seed("studentAttendance/x1", session("s1", "2026-08-03", "PRESENT"));
    seed("studentAttendance/x2", session("s1", "2026-08-04", "ABSENT"));
    seed("studentAttendance/x3", session("s2", "2026-08-03", "PRESENT"));
    seed("studentAttendance/x4", session("s3", "2026-08-05", "PRESENT")); // not on the timetable: not counted here
    seed("studentAttendance/x5", session("s1", "2026-12-10", "ABSENT")); // semester 4: outside the window
    await release();
    const att = (await mine()).notifications[0].attendance!;
    expect(att.from).toBe("2026-07-01");
    expect(att.to).toBe("2026-11-30");
    expect(att.subjects).toEqual([
      { subjectId: "s1", held: 2, attended: 1, percent: 50 },
      { subjectId: "s2", held: 1, attended: 1, percent: 100 },
    ]);
    expect(att.total).toEqual({ held: 3, attended: 2, percent: 66.67 });
  });
});
