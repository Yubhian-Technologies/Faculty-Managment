import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeAuth, FakeBatch, FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

// H6: a large promotion is written in groups that are each all or nothing, and the answer names what did not move.

const h = vi.hoisted(() => ({
  db: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeFirestore,
  auth: null as unknown as import("@/lib/testing/fakeFirestore.testutil").FakeAuth,
}));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ collegeId: "c1", uid: "p1", role: "PRINCIPAL" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db, getAdminAuth: async () => h.auth }));
vi.mock("@/lib/college/semester", () => ({ loadEffectiveTiming: async () => null }));
vi.mock("@/lib/students/semesterPromotion", () => ({ firstSemesterOf: () => null }));
vi.mock("@/lib/students/promotionRules", () => ({ invalidPromotion: () => null, notInFinalYear: () => null, notInSourceSection: (s: { year: number }) => (s.year === 1 ? null : "not in the section being promoted") }));

import { POST } from "./route";

const C = "colleges/c1";
const ids = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);
const post = (body: unknown) => POST(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }));
const promote = (studentIds: string[]) => post({ studentIds, action: "PROMOTE", targetSectionId: "t", sourceSectionId: "src" });
const history = () => [...h.db.docs.keys()].filter((p) => p.includes("/departmentHistory/")).length;
const audits = () => [...h.db.docs.entries()].filter(([p]) => p.startsWith(`${C}/auditLogs/`)).map(([, d]) => d);
const yearOf = (id: string) => h.db.get(`${C}/students/${id}`)!.year;

/** Makes the nth batch commit of the run fail (1-based). */
function failCommit(n: number) {
  let count = 0;
  const real = FakeBatch.prototype.commit;
  vi.spyOn(FakeBatch.prototype, "commit").mockImplementation(async function (this: FakeBatch) {
    if (++count === n) throw new Error("network");
    return real.call(this);
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  h.auth = new FakeAuth();
  h.db = new FakeFirestore({
    [`${C}/sections/t`]: { name: "A", department: "CSE", year: 2, courseId: "k", batch: "old" },
    [`${C}/sections/src`]: { name: "A", department: "CSE", year: 1, courseId: "k", batch: "2026-2030" },
  });
  for (const id of ids(450)) h.db.docs.set(`${C}/students/${id}`, { name: id, year: 1, status: "REGULAR" });
});

describe("H6: promotion groups", () => {
  it("rejects more than 400 ids", async () => {
    expect((await promote(ids(401))).status).toBe(400);
  });

  it("reports the group that failed and keeps the others whole", async () => {
    failCommit(2);
    const res = await promote(ids(400));
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(body.updatedCount).toBe(200);
    expect(body.failed).toHaveLength(200);
    expect(body.failed[0]).toMatchObject({ id: "s200", name: "s200" });
    expect(yearOf("s0")).toBe(2);
    expect(yearOf("s200")).toBe(1);
    expect(history()).toBe(200);
    expect(audits()[0]).toMatchObject({ details: { count: 200, failed: 200 } });
  });

  it("a retry completes the run without double history", async () => {
    failCommit(2);
    await promote(ids(400));
    const body = await (await promote(ids(400))).json();
    expect(body.updatedCount).toBe(200);
    expect(body.skipped).toHaveLength(200);
    expect(history()).toBe(400);
  });

  it("carries the batch with the first group that commits", async () => {
    failCommit(1);
    await promote(ids(400));
    expect(h.db.get(`${C}/sections/t`)!.batch).toBe("2026-2030");
  });

  it("answers 409 when nothing could be written", async () => {
    failCommit(1);
    const res = await promote(ids(30));
    expect(res.status).toBe(409);
    expect((await res.json()).failed).toHaveLength(30);
    expect(audits()).toHaveLength(0);
  });

  it("counts a repeated id once", async () => {
    const body = await (await promote(["s0", "s0"])).json();
    expect(body.updatedCount).toBe(1);
    expect(history()).toBe(1);
  });
});
