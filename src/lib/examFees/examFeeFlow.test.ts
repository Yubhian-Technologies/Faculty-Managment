// The exam fee module end to end through the real routes on the in-memory Firestore.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs, type FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const state = vi.hoisted(() => ({
  db: null as unknown,
  session: { uid: "cell", role: "EXAM_CELL", collegeId: "c1", email: "x@y.z" },
  notified: [] as string[],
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
vi.mock("@/lib/notify", () => ({
  notify: async (_db: unknown, _c: string, uid: string) => { state.notified.push(uid); },
  batchNotify: async (_db: unknown, _c: string, uids: string[]) => { state.notified.push(...uids); },
}));

import { PUT as saveSettings } from "@/app/api/admin/settings/exam-fee/[collegeId]/route";
import { POST as createRoute } from "@/app/api/college/exam-fees/notifications/route";
import { GET as readRoute, PATCH as patchRoute, DELETE as deleteRoute } from "@/app/api/college/exam-fees/notifications/[id]/route";
import { POST as studentsRoute } from "@/app/api/college/exam-fees/notifications/[id]/students/route";
import { POST as remindRoute } from "@/app/api/college/exam-fees/notifications/[id]/remind/route";
import { GET as myRoute } from "@/app/api/college/student/me/exam-fees/route";
import { POST as startRoute } from "@/app/api/college/payments/ccavenue/start/route";
import { POST as returnRoute } from "@/app/api/public/ccavenue_response/[collegeId]/exam/route";
import { POST as feesReturnRoute } from "@/app/api/public/ccavenue_response/[collegeId]/route";
import { POST as refundRoute } from "@/app/api/college/payments/[id]/refund/route";
import { ccavEncrypt } from "@/lib/payments/ccavenue";
import { forgetExamFeeEnabled } from "./enabled";

const C = "colleges/c1";
const KEY = "ABCDEF0123456789ABCDEF0123456789";
let db: FakeFirestore;

const as = (role: string, uid: string) => { state.session = { uid, role, collegeId: "c1", email: `${uid}@x.in` }; };
const req = (method: string, body?: unknown, url = "http://localhost/api/x") =>
  new Request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) });
const p = <T extends Record<string, string>>(v: T) => ({ params: Promise.resolve(v) });

const student = (uid: string, roll: string, extra: Record<string, unknown> = {}) => ({
  uid, name: `Student ${uid}`, rollNumber: roll, rollNumberUpper: roll, year: 2, status: "REGULAR",
  department: "CSE", courseId: "course1", course: "B.Tech", regulation: "R23", section: "A", ...extra,
});
const curriculum = (id: string, code: string, extra: Record<string, unknown> = {}) => ({
  departmentId: "d1", courseId: "course1", year: 2, semester: 3, subjectId: id, subjectCode: code, subjectName: `Subject ${code}`, regulation: "R23", ...extra,
});

beforeEach(() => {
  process.env.PAYMENT_CONFIG_SECRET = "p".repeat(40);
  forgetExamFeeEnabled("c1");
  state.notified = [];
  const fake = fakeFs({
    "colleges/c1": { name: "Vishnu Women's University", code: "VWU" },
    [`${C}/users/cell`]: { name: "Exam Cell" },
    [`${C}/courses/course1`]: { name: "B.Tech", departmentId: "d1", catalogId: "cat1", durationYears: 4 },
    [`${C}/departments/d1`]: { name: "CSE", isActive: true, courseIds: ["course1"] },
    [`${C}/students/st1`]: student("u1", "26A1"),
    [`${C}/students/st2`]: student("u2", "26A2"),
    [`${C}/students/st3`]: student("u3", "26A3", { status: "DETAINED" }),
    [`${C}/subjectSemesterAssignments/a1`]: curriculum("s1", "CS301"),
    [`${C}/subjectSemesterAssignments/a2`]: curriculum("s2", "CS302"),
    [`${C}/subjects/s1`]: { code: "CS301", category: "PCC", type: "PRACTICAL" },
    [`${C}/subjects/s2`]: { code: "CS302", category: "PCC" },
  });
  db = fake.db;
  state.db = fake.firestore;
});

async function switchOn() {
  as("SUPER_ADMIN", "sa");
  const res = await saveSettings(req("PUT", { enabled: true, env: "TEST", merchantId: "123", accessCode: "ACCESS123", workingKey: KEY }), p({ collegeId: "c1" }));
  expect(res.status).toBe(200);
  expect(JSON.stringify(await res.json())).not.toContain(KEY);
  forgetExamFeeEnabled("c1");
}

describe("Super Admin exam account: API keys and the pay-online switch", () => {
  it("saves API keys for the static IPs, never returns a Working Key, and keeps the module switch apart from pay-online", async () => {
    as("SUPER_ADMIN", "sa");
    const keys = [{ label: "54.72.6.180", accessCode: "APIACCESS1", workingKey: "A".repeat(32) }];
    const res = await saveSettings(req("PUT", { enabled: true, payOnline: false, env: "LIVE", merchantId: "123", accessCode: "ACCESS123", workingKey: KEY, apiKeys: keys }), p({ collegeId: "c1" }));
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.clone().json());
    expect(text).not.toContain(KEY);
    expect(text).not.toContain("A".repeat(32));
    const body = await res.json();
    expect(body.enabled).toBe(true); // the module is on
    expect(body.settings.enabled).toBe(false); // students can't pay online yet
    expect(body.settings.env).toBe("LIVE");
    expect(body.settings.apiKeys).toEqual([{ label: "54.72.6.180", accessCode: "APIACCESS1", hasWorkingKey: true }]);
    // Saving again with a blank key keeps the saved one; payOnline left out keeps the old behaviour (on when complete).
    const again = await saveSettings(req("PUT", { enabled: true, env: "LIVE", merchantId: "123", accessCode: "ACCESS123", apiKeys: [{ label: "54.72.6.180", accessCode: "APIACCESS1", workingKey: "" }] }), p({ collegeId: "c1" }));
    const b2 = await again.json();
    expect(b2.settings.enabled).toBe(true);
    expect(b2.settings.apiKeys[0].hasWorkingKey).toBe(true);
  });
});

const notice = {
  title: "III Semester Regular", courseKey: "cat1", courseName: "B.Tech", courseIds: ["course1"], year: 2, semester: 3,
  regulation: "R23", examType: "REGULAR", examMonth: "2027-01", lastDate: "2099-01-10", slabs: [],
};

async function release(body: Record<string, unknown> = notice, fees: Record<string, number> = { s1: 300, s2: 250 }) {
  as("EXAM_CELL", "cell");
  const created = await (await createRoute(req("POST", body))).json();
  const id = created.notification.id as string;
  const subjects = Object.entries(fees).map(([subjectId, fee]) => ({ subjectId, fee }));
  const res = await patchRoute(req("PATCH", { action: "publish", subjects }), p({ id }));
  return { id, res, created: created.notification };
}

const mine = async (uid: string) => { as("STUDENT", uid); return (await myRoute()).json(); };
async function start(uid: string, notificationId: string, subjectIds: string[], agreed?: boolean) {
  as("STUDENT", uid);
  const res = await startRoute(req("POST", { purpose: { kind: "EXAM", notificationId, subjectIds, amount: 1, ...(agreed === undefined ? {} : { agreed }) } }, "https://fms.example.in/api/college/payments/ccavenue/start"));
  return { res, json: await res.json() };
}
async function comeBack(orderId: string, amount: number, route = returnRoute, key = KEY) {
  const plain = new URLSearchParams({
    order_id: orderId, tracking_id: "T1", bank_ref_no: "B1", order_status: "Success", amount: amount.toFixed(2),
    mer_amount: amount.toFixed(2), currency: "INR", merchant_param1: "c1",
  }).toString();
  const form = new FormData();
  form.set("encResp", ccavEncrypt(plain, key));
  return route(new Request("https://fms.example.in/r", { method: "POST", body: form }), p({ collegeId: "c1" }));
}

describe("exam fees", () => {
  it("does nothing until the Super Admin switches the college on", async () => {
    as("EXAM_CELL", "cell");
    expect((await createRoute(req("POST", notice))).status).toBe(403);
    as("STUDENT", "u1");
    expect((await myRoute()).status).toBe(403);
    expect((await start("u1", "x", ["s1"])).res.status).toBe(403);
  });

  it("releases, takes a payment and records it with an exam receipt", async () => {
    await switchOn();
    const { id, res, created } = await release();
    expect(created.subjects.map((s: { subjectId: string }) => s.subjectId)).toEqual(["s1", "s2"]);
    expect(res.status).toBe(200);
    expect(state.notified.sort()).toEqual(["u1", "u2"]); // not the detained student

    const view = await mine("u1");
    expect(view.onlinePay).toBe(true);
    expect(view.notifications[0].subjects.map((s: { fee: number }) => s.fee)).toEqual([300, 250]);
    // The page heads the list with Theory / Practical, so each subject carries the type recorded on it.
    expect(view.notifications[0].subjects.map((s: { type: string | null }) => s.type)).toEqual(["PRACTICAL", null]);

    const { res: started, json } = await start("u1", id, ["s1", "s2"]);
    expect(started.status).toBe(200);
    const order = db.get(`${C}/payments/${json.orderId}`) as { amount: number; purpose: { kind: string } };
    expect(order.amount).toBe(550); // the browser's amount is ignored
    expect(order.purpose.kind).toBe("EXAM");

    await comeBack(json.orderId, 550);
    const paid = db.get(`${C}/examRegistrations/${id}__st1`) as { paid: Record<string, { receiptNo: string }> };
    expect(Object.keys(paid.paid)).toEqual(["s1", "s2"]);
    expect(paid.paid.s1.receiptNo).toMatch(/^VWU\/EX\/\d\d\/\d\d\/0001$/);
    expect((db.get(`${C}/examNotifications/${id}`) as { paidSubjectIds: string[] }).paidSubjectIds).toEqual(["s1", "s2"]);

    const after = await mine("u1");
    expect(after.notifications[0].subjects.every((s: { paid: boolean }) => s.paid)).toBe(true);
    expect((await start("u1", id, ["s1"])).res.status).toBe(409);

    // The fee of a paid subject is locked, and a released notification can't be deleted.
    as("EXAM_CELL", "cell");
    expect((await patchRoute(req("PATCH", { action: "save", subjects: [{ subjectId: "s1", fee: 999 }] }), p({ id }))).status).toBe(409);
    expect((await deleteRoute(req("DELETE"), p({ id }))).status).toBe(409);
    const report = await (await readRoute(req("GET"), p({ id }))).json();
    expect(report.report.totals).toEqual({ students: 1, amount: 550 });
    expect(report.report.unpaid.map((u: { rollNumber: string }) => u.rollNumber)).toEqual(["26A2"]);
  });

  it("asks for the Exam Cell's declaration before paying, and keeps the words the student agreed to", async () => {
    await switchOn();
    const words = "I declare that the subjects selected are correct.";
    const { id } = await release({ ...notice, declaration: `  ${words}  ` });
    expect((await mine("u1")).notifications[0].declaration).toBe(words);

    const refused = await start("u1", id, ["s1"]);
    expect(refused.res.status).toBe(400);
    expect(refused.json.error).toBe("Tick the declaration to pay.");
    expect((await start("u1", id, ["s1"], false)).res.status).toBe(400);

    const { res, json } = await start("u1", id, ["s1"], true);
    expect(res.status).toBe(200);
    const order = db.get(`${C}/payments/${json.orderId}`) as { purpose: { declaration?: { text: string; agreedAt: string } } };
    expect(order.purpose.declaration?.text).toBe(words);
    expect(order.purpose.declaration?.agreedAt).toMatch(/^\d{4}-\d\d-\d\dT/);

    // Released: the Exam Cell may still change the words (wording only); emptied = no tick needed.
    as("EXAM_CELL", "cell");
    await patchRoute(req("PATCH", { action: "save", notification: { declaration: "" } }), p({ id }));
    expect((await mine("u2")).notifications[0].declaration).toBeNull();
    expect((await start("u2", id, ["s1"])).res.status).toBe(200);
  });

  it("lets the exam month change after release only while nobody has paid, and tells the students", async () => {
    await switchOn();
    const { id } = await release({ ...notice, examMonth: "2026-12" });
    state.notified = [];
    as("EXAM_CELL", "cell");
    expect((await patchRoute(req("PATCH", { action: "save", notification: { examMonth: "2027-01" } }), p({ id }))).status).toBe(200);
    expect((db.get(`${C}/examNotifications/${id}`) as { examMonth: string }).examMonth).toBe("2027-01");
    expect(state.notified.sort()).toEqual(["u1", "u2"]);
    // The class can't change after release, month or not.
    await patchRoute(req("PATCH", { action: "save", notification: { year: 3 } }), p({ id }));
    expect((db.get(`${C}/examNotifications/${id}`) as { year: number }).year).toBe(2);

    const { json } = await start("u1", id, ["s1"]);
    await comeBack(json.orderId, 300);
    as("EXAM_CELL", "cell");
    const locked = await patchRoute(req("PATCH", { action: "save", notification: { examMonth: "2027-02" } }), p({ id }));
    expect(locked.status).toBe(409);
    expect((await locked.json()).error).toMatch(/exam month can't change/);
    // Saving with the same month still works.
    expect((await patchRoute(req("PATCH", { action: "save", notification: { examMonth: "2027-01", title: "Renamed" } }), p({ id }))).status).toBe(200);
  });

  it("gives the Exam Cell the exam's dashboard and a reminder to pending students, at most every 6 hours", async () => {
    await switchOn();
    const { id } = await release();
    const { json } = await start("u1", id, ["s1"]);
    await comeBack(json.orderId, 300);
    await start("u2", id, ["s1"]); // opened, never finished
    as("EXAM_CELL", "cell");
    const { report } = await (await readRoute(req("GET"), p({ id }))).json();
    expect(report.dashboard.totals).toMatchObject({ eligible: 2, applied: 1, pending: 1, notCompleted: 1, collected: 300 });
    expect(report.dashboard.pending.map((x: { rollNumber: string; status: string }) => [x.rollNumber, x.status])).toEqual([["26A2", "NOT_COMPLETED"]]);

    state.notified = [];
    const sent = await remindRoute(req("POST"), p({ id }));
    expect(sent.status).toBe(200);
    expect(await sent.json()).toEqual({ sent: 1 });
    expect(state.notified).toEqual(["u2"]);
    const again = await remindRoute(req("POST"), p({ id }));
    expect(again.status).toBe(409);
    expect((await again.json()).error).toMatch(/already sent/);
  });

  it("shows the attached circular to the notification's students", async () => {
    await switchOn();
    const { id } = await release();
    expect((await mine("u1")).notifications[0].circular).toBeNull();
    db._set(`${C}/examNotifications/${id}`, { circular: { url: "https://files.example/c.pdf", path: "p", name: "Notification.pdf", size: 10, uploadedAt: "2026-12-29T10:00:00.000Z", uploadedByName: "Exam Cell" } }, true);
    expect((await mine("u1")).notifications[0].circular).toEqual({ url: "https://files.example/c.pdf", name: "Notification.pdf" });
  });

  it("releases with the title and dates shown on screen, saved or not", async () => {
    await switchOn();
    const created = await (await (as("EXAM_CELL", "cell"), createRoute(req("POST", notice)))).json();
    const id = created.notification.id as string;
    await patchRoute(req("PATCH", { action: "publish", notification: { title: "Edited", lastDate: "2099-02-02" }, subjects: [{ subjectId: "s1", fee: 300 }] }), p({ id }));
    expect(db.get(`${C}/examNotifications/${id}`)).toMatchObject({ status: "PUBLISHED", title: "Edited", lastDate: "2099-02-02" });
  });

  it("flags a second payment for the same subject and never records it twice", async () => {
    await switchOn();
    const { id } = await release();
    const a = (await start("u1", id, ["s1"])).json;
    const b = (await start("u1", id, ["s1"])).json;
    await comeBack(a.orderId, 300);
    await comeBack(b.orderId, 300);
    expect((db.get(`${C}/payments/${b.orderId}`) as { needsRefund?: boolean }).needsRefund).toBe(true);
    const reg = db.get(`${C}/examRegistrations/${id}__st1`) as { paid: Record<string, { paymentId: string }>; payments: unknown[] };
    expect(reg.paid.s1.paymentId).toBe(a.orderId);
    expect(reg.payments).toHaveLength(1);
  });

  it("only lets the exam account's return address settle an exam payment", async () => {
    await switchOn();
    const { id } = await release();
    const { json } = await start("u1", id, ["s1"]);
    await comeBack(json.orderId, 300, feesReturnRoute);
    expect((db.get(`${C}/payments/${json.orderId}`) as { status: string }).status).toBe("INITIATED");
    await comeBack(json.orderId, 300, returnRoute, "Z".repeat(32));
    expect((db.get(`${C}/payments/${json.orderId}`) as { status: string }).status).toBe("INITIATED");
  });

  it("releases the subjects on a full refund", async () => {
    await switchOn();
    const { id } = await release();
    const { json } = await start("u1", id, ["s1"]);
    await comeBack(json.orderId, 300);
    as("SUPER_ADMIN", "sa");
    const res = await refundRoute(req("POST", { via: "RECORDED", amount: 300, reference: "R1", reason: "wrong" }, "http://localhost/r?collegeId=c1"), p({ id: json.orderId }));
    expect(res.status).toBe(200);
    expect(Object.keys((db.get(`${C}/examRegistrations/${id}__st1`) as { paid: object }).paid)).toEqual([]);
  });

  it("blocks a student, and refuses subjects outside their list", async () => {
    await switchOn();
    const { id } = await release();
    expect((await start("u1", id, ["nope"])).res.status).toBe(409);
    expect((await start("u3", id, ["s1"])).res.status).toBe(409); // detained: no regular exam
    as("EXAM_CELL", "cell");
    await studentsRoute(req("POST", { rollNumber: "26a1", action: "BLOCK", reason: "Malpractice" }), p({ id }));
    const blocked = await start("u1", id, ["s1"]);
    expect(blocked.res.status).toBe(409);
    expect(blocked.json.error).toContain("Malpractice");
    expect((await mine("u1")).notifications[0].open).toBe(false);
  });

  it("charges the late fee and closes after the last slab", async () => {
    await switchOn();
    const { id } = await release({ ...notice, lastDate: "2000-01-01", slabs: [{ lastDate: "2099-01-01", fine: 100 }] });
    const { json } = await start("u1", id, ["s1"]);
    expect((db.get(`${C}/payments/${json.orderId}`) as { amount: number }).amount).toBe(400);
    await comeBack(json.orderId, 400);
    const second = (await start("u1", id, ["s2"])).json;
    expect((db.get(`${C}/payments/${second.orderId}`) as { amount: number }).amount).toBe(250); // fine already paid
    as("EXAM_CELL", "cell");
    const old = await release({ ...notice, lastDate: "2000-01-01" });
    expect(old.res.status).toBe(400); // can't release after the last date
  });

  it("offers only failed subjects for a supplementary, and the sat ones for revaluation", async () => {
    await switchOn();
    const sub = (subjectId: string, isPass: boolean) => ({ subjectId, subjectCode: subjectId === "s1" ? "CS301" : "CS302", subjectName: subjectId, credits: 3, grade: isPass ? "A" : "F", points: isPass ? 9 : 0, isPass });
    db.docs.set(`${C}/semesterResultBatches/b1`, { status: "PUBLISHED", courseKey: "cat1", semester: 3, examType: "REGULAR", examHeld: "2026-01" });
    db.docs.set(`${C}/semesterResults/b1_st3`, {
      status: "PUBLISHED", courseKey: "cat1", semester: 3, year: 2, batchId: "b1", studentId: "st3", examType: "REGULAR", examHeld: "2026-01",
      academicYear: "2025-26", department: "CSE", regulation: "R23", subjects: [sub("s1", false), sub("s2", true)],
    });
    const supply = await release({ ...notice, examType: "SUPPLEMENTARY" }, { s1: 400 });
    expect(supply.created.subjects.map((s: { subjectId: string }) => s.subjectId)).toEqual(["s1"]);
    expect((await mine("u3")).notifications[0].subjects.map((s: { subjectId: string }) => s.subjectId)).toEqual(["s1"]);
    expect((await start("u1", supply.id, ["s1"])).res.status).toBe(409); // never failed it

    const reval = await release({ ...notice, examType: "REVALUATION", target: { examType: "REGULAR", examHeld: "2026-01" } }, { s1: 500, s2: 500 });
    const view = await mine("u3");
    const card = view.notifications.find((n: { id: string }) => n.id === reval.id);
    expect(card.subjects.map((s: { subjectId: string }) => s.subjectId)).toEqual(["s1", "s2"]);
  });
});
