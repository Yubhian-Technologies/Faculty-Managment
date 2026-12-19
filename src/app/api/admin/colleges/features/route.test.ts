// Super Admin college features: the compare grid / setup checklist data, and the two switches.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs, type FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const state = vi.hoisted(() => ({ db: null as unknown, role: "SUPER_ADMIN", expired: [] as string[][] }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => state.db }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireSuperAdmin: async () => {
    if (state.role !== "SUPER_ADMIN") throw new Error("UNAUTHORIZED");
    return { uid: "sa", role: "SUPER_ADMIN", email: "sa@x.in" };
  },
}));
vi.mock("@/lib/cache/sharedCache", () => ({
  sharedCached: async (_k: string, _t: number, load: () => Promise<unknown>) => load(),
  expireSharedTags: (tags: string[]) => { state.expired.push(tags); },
}));

import { GET, PUT } from "./route";
import { facultySingleSourceOn } from "@/lib/faculty/singleSourceSwitch";
import { counsellingPeriodsEnabled } from "@/lib/counselling/enabled";

let db: FakeFirestore;
const req = (method: string, body?: unknown, url = "http://localhost/api/admin/colleges/features") =>
  new Request(url, { method, ...(body ? { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } } : {}) });

beforeEach(() => {
  vi.stubEnv("FACULTY_SINGLE_SOURCE_COLLEGES", "");
  vi.stubEnv("COUNSELLING_PERIOD_COLLEGES", "");
  state.role = "SUPER_ADMIN"; state.expired = [];
  const fake = fakeFs({
    "colleges/c1": { name: "College One", isActive: true, campusLocation: { shape: "circle", latitude: 1, longitude: 2, radiusMeters: 100 } },
    "colleges/c2": { name: "College Two", isActive: true },
    "colleges/c1/users/p1": { role: "PRINCIPAL", isActive: true },
    "colleges/c1/settings/general": { regulatoryBody: "UGC" },
    "colleges/c1/settings/examFee": { enabled: true },
    "colleges/c1/paymentSettings/ccavenue": { enabled: true, env: "LIVE", merchantId: "1", accessCode: "ACCESS1", workingKeyEnc: "x" },
    "colleges/c1/paymentSettings/examCcavenue": { enabled: false, env: "TEST", merchantId: "2", accessCode: "ACCESS2", workingKeyEnc: "y" },
    "colleges/c1/settings/whatsappTemplates": { ABSENT_TODAY: { template: "t", templateId: "tid", channelId: "cid" }, LOW_ATTENDANCE: { template: "t" } },
    "colleges/c1/settings/whatsappVisitorPass": { enabled: true, templateId: "a", channelId: "b", templateName: "n", body: "x" },
  });
  db = fake.db; state.db = fake.firestore;
});

type Cell = { on: boolean; detail?: string };
type Row = { id: string; features: Record<string, Cell>; checklist: { key: string; done: boolean }[] };
const rows = async () => ((await (await GET()).json()) as { colleges: Row[] }).colleges;

describe("GET college features", () => {
  it("reads each college's features and setup checklist", async () => {
    const [c1, c2] = await rows();
    expect(c1.id).toBe("c1");
    expect(c1.features.feesPayment).toMatchObject({ on: true, detail: "Live" });
    expect(c1.features.examFees.on).toBe(false); // the module is on but its account isn't switched on yet
    expect(c1.features.visitorWhatsapp.on).toBe(true);
    expect(c1.features.autoWhatsapp).toMatchObject({ on: true, detail: "1 of 4" });
    const done = (r: Row) => Object.fromEntries(r.checklist.map((i) => [i.key, i.done]));
    expect(done(c1)).toMatchObject({ principal: true, campus: true, norms: true, feesAccount: true, whatsapp: true });
    expect(done(c2)).toMatchObject({ principal: false, campus: false, norms: false, feesAccount: false, whatsapp: false });
    expect(c2.features.feesPayment.on).toBe(false);
  });

  it("never returns a Working Key", async () => {
    expect(JSON.stringify(await rows())).not.toMatch(/workingKey|"x"|"y"/);
  });

  it("is for the Super Admin only", async () => {
    state.role = "PRINCIPAL";
    expect((await GET()).status).toBe(401);
    expect((await PUT(req("PUT", { collegeId: "c1", counsellingPeriods: true }))).status).toBe(401);
  });
});

describe("PUT college features", () => {
  it("switches Faculty Single Source on and off for one college and clears its cache", async () => {
    const res = await PUT(req("PUT", { collegeId: "c1", facultySingleSource: true }));
    expect(res.status).toBe(200);
    expect((await res.json()).features.singleSource).toMatchObject({ on: true, detail: "Switched on here" });
    expect(await facultySingleSourceOn(state.db as never, "c1")).toBe(true);
    expect(await facultySingleSourceOn(state.db as never, "c2")).toBe(false);
    expect(state.expired).toContainEqual(["singleSourceSwitch:c1"]);
    await PUT(req("PUT", { collegeId: "c1", facultySingleSource: false }));
    expect(await facultySingleSourceOn(state.db as never, "c1")).toBe(false);
  });

  it("switches Counselling Periods the same way the College Admin's toggle does", async () => {
    await PUT(req("PUT", { collegeId: "c2", counsellingPeriods: true }));
    expect(await counsellingPeriodsEnabled(state.db as never, "c2")).toBe(true);
    expect(db.get("colleges/c2/settings/counselling")?.periodsEnabled).toBe(true);
    expect(state.expired).toContainEqual(["counsellingSwitch:c2"]);
  });

  it("can't turn off what the server setting turns on, and says so", async () => {
    vi.stubEnv("FACULTY_SINGLE_SOURCE_COLLEGES", "c1");
    const res = await PUT(req("PUT", { collegeId: "c1", facultySingleSource: false }));
    expect((await res.json()).features.singleSource).toMatchObject({ on: true, detail: "On by the server setting" });
    expect(await facultySingleSourceOn(state.db as never, "c1")).toBe(true);
  });

  it("refuses an unknown college, a non-boolean and an empty request, changing nothing", async () => {
    expect((await PUT(req("PUT", { collegeId: "nope", facultySingleSource: true }))).status).toBe(404);
    expect((await PUT(req("PUT", { collegeId: "c1", facultySingleSource: "yes" }))).status).toBe(400);
    expect((await PUT(req("PUT", { collegeId: "c1" }))).status).toBe(400);
    expect(db.get("colleges/c1/settings/features")).toBeUndefined();
  });

  it("writes an audit entry for each change", async () => {
    await PUT(req("PUT", { collegeId: "c1", facultySingleSource: true, counsellingPeriods: true }));
    const actions = [...db.docs.entries()].filter(([path]) => path.startsWith("colleges/c1/auditLogs/")).map(([, d]) => d.action);
    expect(actions).toEqual(expect.arrayContaining(["FACULTY_SINGLE_SOURCE_SWITCHED", "COUNSELLING_PERIODS_SWITCHED"]));
  });
});
