import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const h = vi.hoisted(() => ({ db: null as unknown, role: "PRINCIPAL" }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ uid: "u1", collegeId: "c1", role: h.role, email: "p@x" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db, getAdminAuth: async () => ({}) }));
vi.mock("@/lib/audit/actorOf", () => ({ actorOf: async () => ({ name: "Principal" }) }));
vi.mock("@/lib/audit/writeAuditLog", () => ({ writeAuditLog: vi.fn(async () => undefined) }));
vi.mock("@/lib/students/lifecycleServer", () => ({ lifecycleCache: async () => ({ timings: new Map(), catalogs: new Map() }) }));
import { GET, POST } from "./route";

const C = "colleges/c1";
const d = (iso: string) => new Date(`${iso}T00:00:00Z`);
const sem = (semester: number, start: string, end: string) => ({ semester, startDate: d(start), classWorkStart: d(start), classWorkEnd: d(end), endDate: d(end) });
const stu = (over: Record<string, unknown>) => ({ department: "CSE", section: "A", year: 1, courseId: "btech", status: "REGULAR", name: "n", rollNumber: "r", ...over });

function seed(timing: unknown) {
  h.db = new FakeFirestore({
    [`${C}/sections/sec1`]: { name: "A", year: 1, department: "CSE", courseId: "btech", batch: "2026-2030" },
    [`${C}/courseYearTimings/btech_year1`]: { courseId: "btech", year: 1, ...(timing as object) },
    [`${C}/students/a`]: stu({ name: "Asha", rollNumber: "1" }),
    [`${C}/students/b`]: stu({ name: "Backlog", rollNumber: "2" }),
    [`${C}/students/done`]: stu({ name: "Already", rollNumber: "3", currentSemester: 2 }),
    [`${C}/students/det`]: stu({ name: "Detained", rollNumber: "4", section: "", status: "DETAINED", detainedFromSection: "A", detainedFromYear: 1, detainedFromDepartment: "CSE", detainedFromCourseId: "btech" }),
    [`${C}/students/disc`]: stu({ name: "Discontinued", rollNumber: "5", section: "", status: "DISCONTINUED", discontinuedFrom: { department: "CSE", section: "A", year: 1, courseId: "btech" } }),
  });
}
const req = (url: string, body?: unknown) => new Request(url, body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : undefined);
const get = async (p: string) => (await (h.db as FirebaseFirestore.Firestore).doc(p).get()).data();

// "Now" is after Semester 1's end and before Semester 2's start.
const between = { semesters: [sem(1, "2020-07-01", "2020-11-30"), sem(2, "2099-01-05", "2099-05-30")] };
const running = { semesters: [sem(1, "2020-07-01", "2099-11-30"), sem(2, "2099-12-05", "2100-05-30")] };

beforeEach(() => { h.role = "PRINCIPAL"; });

describe("semester promotion", () => {
  it("lists who can be promoted and who is held back", async () => {
    seed(between);
    const res = await GET(req("http://x/api/college/students/semester-promotion?sectionId=sec1"));
    const j = await res.json();
    expect(j.window).toMatchObject({ from: 1, to: 2 });
    const by = Object.fromEntries(j.students.map((s: { name: string; eligible: boolean }) => [s.name, s.eligible]));
    expect(by).toEqual({ Asha: true, Backlog: true, Already: false });
    expect(j.notPromoted.map((s: { name: string }) => s.name).sort()).toEqual(["Detained", "Discontinued"]);
    expect(j.notPromoted.every((s: { eligible: boolean }) => !s.eligible)).toBe(true);
  });

  it("promotes the ticked eligible students and leaves the rest alone", async () => {
    seed(between);
    const res = await POST(req("http://x", { sectionId: "sec1", studentIds: ["a", "done", "det"] }));
    const j = await res.json();
    expect(j).toMatchObject({ ok: true, promoted: 1, from: 1, to: 2 });
    expect((await get(`${C}/students/a`))?.currentSemester).toBe(2);
    expect((await get(`${C}/students/det`))).not.toHaveProperty("currentSemester");
    expect(j.skipped.map((s: { reason: string }) => s.reason).join("|")).toMatch(/Already in Semester I-II/);
  });

  it("refuses while the semester is still running, and writes nothing", async () => {
    seed(running);
    const res = await POST(req("http://x", { sectionId: "sec1", studentIds: ["a"] }));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/still running/);
    expect(await get(`${C}/students/a`)).not.toHaveProperty("currentSemester");
  });
});
