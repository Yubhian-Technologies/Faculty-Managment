import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";

let session: { uid: string; role: string; realRole: string; collegeId: string; email: string } = { uid: "ca1", role: "PRINCIPAL", realRole: "COLLEGE_ADMIN", collegeId: "c1", email: "a@x" };
let fs = fakeFs({});
const expired: string[][] = [];
const audits: { action: string; details?: unknown }[] = [];
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => session }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => fs.firestore }));
vi.mock("@/lib/cache/sharedCache", () => ({
  sharedCached: async (_k: string, _t: number, load: () => Promise<unknown>) => load(),
  expireSharedTags: (t: string[]) => { expired.push(t); },
}));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async (_db: unknown, _c: string, e: { action: string; details?: unknown }) => { audits.push(e); } }));

import { GET, PUT } from "./route";

const put = (body: unknown) => PUT(new Request("http://x/api/college/settings/counselling", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));
beforeEach(() => {
  vi.stubEnv("COUNSELLING_PERIOD_COLLEGES", "");
  session = { uid: "ca1", role: "PRINCIPAL", realRole: "COLLEGE_ADMIN", collegeId: "c1", email: "a@x" };
  fs = fakeFs({ "colleges/c1/users/ca1": { name: "Admin One" } });
  expired.length = 0; audits.length = 0;
});

describe("GET /api/college/settings/counselling", () => {
  it("reports the state and lets only the College Admin edit", async () => {
    expect(await (await GET()).json()).toEqual({ enabled: false, setting: false, byEnvironment: false, canEdit: true });
    session = { ...session, realRole: "PRINCIPAL" };
    expect(((await (await GET()).json()) as { canEdit: boolean }).canEdit).toBe(false);
  });
  it("says when the environment holds it on", async () => {
    vi.stubEnv("COUNSELLING_PERIOD_COLLEGES", "c1");
    expect(await (await GET()).json()).toMatchObject({ enabled: true, byEnvironment: true, canEdit: true });
  });
});

describe("PUT /api/college/settings/counselling", () => {
  it("saves for the College Admin's own college, expires the copy and writes an audit entry", async () => {
    const res = await put({ enabled: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ enabled: true, setting: true, byEnvironment: false });
    expect(fs.db.docs.get("colleges/c1/settings/counselling")).toMatchObject({ periodsEnabled: true, updatedBy: "ca1", updatedByName: "Admin One" });
    expect(expired).toEqual([["counsellingSwitch:c1"]]);
    expect(audits).toEqual([expect.objectContaining({ action: "COUNSELLING_PERIODS_SWITCHED", details: { from: false, to: true } })]);
    expect(await (await put({ enabled: false })).json()).toMatchObject({ enabled: false, setting: false });
    expect(audits[1]).toMatchObject({ details: { from: true, to: false } });
  });

  it("refuses anyone who is not the College Admin, and writes nothing", async () => {
    session = { ...session, realRole: "PRINCIPAL" };
    expect((await put({ enabled: true })).status).toBe(403);
    session = { ...session, role: "VICE_PRINCIPAL", realRole: "VICE_PRINCIPAL" };
    expect((await put({ enabled: true })).status).toBe(403);
    expect(fs.db.docs.has("colleges/c1/settings/counselling")).toBe(false);
    expect(expired).toEqual([]);
  });

  it("refuses a value that is not on or off", async () => {
    for (const enabled of ["true", 1, null, undefined]) expect((await put({ enabled })).status).toBe(400);
    expect(fs.db.docs.has("colleges/c1/settings/counselling")).toBe(false);
  });

  it("cannot switch off a college the environment holds on (the answer stays on)", async () => {
    vi.stubEnv("COUNSELLING_PERIOD_COLLEGES", "c1");
    expect(await (await put({ enabled: false })).json()).toEqual({ enabled: true, setting: false, byEnvironment: true });
  });

  it("writes only to the session's own college", async () => {
    session = { ...session, collegeId: "c2" };
    fs = fakeFs({ "colleges/c2/users/ca1": { name: "Admin Two" } });
    await put({ enabled: true });
    expect(fs.db.docs.has("colleges/c2/settings/counselling")).toBe(true);
    expect(fs.db.docs.has("colleges/c1/settings/counselling")).toBe(false);
  });
});
