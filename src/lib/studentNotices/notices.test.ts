import { beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { emptyRecipients } from "@/lib/officialDocuments/rules";
import { transition } from "@/lib/officialDocuments/server";
import { examCircularsFor, markNoticesRead, studentNotices } from "./server";
import { examMatches } from "./rules";

// A student's bell: who a notice is for, read state, and that publishing writes nothing per student.

const C = "colleges/c1";
let fake: FakeFirestore;
const db = () => asFirestore(fake);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const students = (f: Record<string, unknown> = {}) => ({ ...emptyRecipients(), students: { ...emptyRecipients().students, enabled: true, ...f } });
const doc = (id: string, to: unknown, extra: Record<string, unknown> = {}) => fake.seed(`${C}/officialDocuments/${id}`, {
  kind: "CIRCULAR", status: "PUBLISHED", title: id, refNo: `R-${id}`, date: "2026-12-01", blocks: [], signatory: { name: "A", designation: "Principal" },
  to, copyTo: emptyRecipients(), version: 1, history: [], createdBy: "o", senderRole: "PRINCIPAL", createdAt: daysAgo(1), publishedAt: daysAgo(1), ...extra,
});
const exam = (id: string, extra: Record<string, unknown>) => fake.seed(`${C}/examCirculars/${id}`, { kind: "FILE", title: id, forStudents: true, createdAt: daysAgo(2), ...extra });

beforeEach(() => {
  fake = new FakeFirestore({ latencyMs: 0 });
  fake.seed(`${C}/students/s1`, { uid: "u1", status: "REGULAR", year: 2, department: "CSE", course: "B.Tech" });
  fake.seed(`${C}/students/s2`, { uid: "u2", status: "REGULAR", year: 1, department: "ECE", course: "B.Tech" });
  fake.seed(`${C}/users/h1`, { role: "HOD", isActive: true, department: "CSE" });
});
const keys = async (uid: string) => (await studentNotices(db(), "c1", uid)).map((n) => n.key);

describe("student notices", () => {
  it("lists only what is addressed to the student, newest first, once each", async () => {
    doc("all", students(), { publishedAt: daysAgo(3) });
    doc("cse", students({ departments: ["CSE"] }), { copyTo: students() }); // To and Copy to both reach u1
    doc("staff", { ...emptyRecipients(), roles: ["HOD"] });
    doc("withdrawn", students(), { status: "WITHDRAWN" });
    doc("old", students(), { publishedAt: daysAgo(40) });
    exam("file", {});
    exam("y2", { kind: "NOTICE", courseName: "B.Tech", semester: 4, createdAt: daysAgo(2.5) });
    exam("before", { forStudents: undefined });
    expect(await keys("u1")).toEqual(["doc:cse", "exam:file", "exam:y2", "doc:all"]);
    expect(await keys("u2")).toEqual(["doc:cse", "exam:file", "doc:all"]);
    expect((await examCircularsFor(db(), "c1", { uid: "u2" })).map((c) => c.id)).toEqual(["file"]);
  });

  it("an exam notice goes to its course and the semester's year only", () => {
    const n = { kind: "NOTICE", courseName: "B.Tech", semester: 3 };
    expect(examMatches(n, { year: 2, course: "B Tech" })).toBe(true);
    expect(examMatches(n, { year: 1, course: "B.Tech" })).toBe(false);
    expect(examMatches(n, { year: 2, course: "MBA" })).toBe(false);
    expect(examMatches({ ...n, courseName: "" }, { year: 2 })).toBe(false);
  });

  it("remembers what was opened, for that student only; an unknown key writes nothing", async () => {
    doc("a", students()); doc("b", students());
    expect(await markNoticesRead(db(), "c1", "u1", ["doc:a", "doc:a", "doc:nope"])).toBe(1);
    expect(await markNoticesRead(db(), "c1", "u1", ["doc:nope"])).toBe(0);
    const read = async (uid: string) => Object.fromEntries((await studentNotices(db(), "c1", uid)).map((n) => [n.key, n.read]));
    expect(await read("u1")).toEqual({ "doc:a": true, "doc:b": false });
    expect(await read("u2")).toEqual({ "doc:a": false, "doc:b": false });
    await markNoticesRead(db(), "c1", "u1", ["doc:b"]);
    expect(await read("u1")).toEqual({ "doc:a": true, "doc:b": true });
  });

  it("reads nothing about the student when nothing was published lately", async () => {
    doc("old", students(), { publishedAt: daysAgo(40) });
    const before = fake.readCount;
    expect(await keys("u1")).toEqual([]);
    expect(fake.readCount - before).toBe(0);
  });

  it("publishing stores a bell notification for staff, none per student, and still counts every recipient", async () => {
    doc("p", { ...students(), roles: ["HOD"] }, { status: "APPROVED", publishedAt: null });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await transition(db(), "c1", "p", "PUBLISH", { uid: "o", name: "Office", held: ["COLLEGE_OFFICE"] });
    const snap = await db().collection(`${C}/notifications`).get();
    expect(snap.docs.map((d) => d.get("toUid"))).toEqual(["h1"]);
    expect((await db().doc(`${C}/officialDocuments/p`).get()).get("recipientCount")).toBe(3);
    expect(await keys("u1")).toEqual(["doc:p"]);
  });
});
