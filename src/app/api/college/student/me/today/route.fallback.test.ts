import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { seedStudentWorld, WEDNESDAY } from "@/test-support/studentSectionWorld";

// The safety net of GET student/me/today: should anything built from CACHED data throw (a shape the element checks did not foresee),
// the answer is built again from Firestore - the student never sees an error. A real Firestore failure is still an error.

let fake: FakeFirestore;
const sources = vi.hoisted(() => ({ next: { today: null, core: null } as { today: unknown; core: unknown }, failTiming: false }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => ({ uid: "u1", role: "STUDENT", collegeId: "c1" }) }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));
vi.mock("@/lib/students/sectionSources", () => ({ peekTodaySources: async () => sources.next }));
vi.mock("@/lib/college/semester", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/college/semester")>();
  return { ...actual, loadEffectiveTiming: async (...args: Parameters<typeof actual.loadEffectiveTiming>) => { if (sources.failTiming) throw new Error("firestore down"); return actual.loadEffectiveTiming(...args); } };
});

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); });
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { vi.setSystemTime(WEDNESDAY); fake = new FakeFirestore({ latencyMs: 0 }); seedStudentWorld(fake, { labSettings: "split" }); vi.restoreAllMocks(); sources.failTiming = false; });

async function get() {
  vi.resetModules();
  const { GET } = await import("./route");
  const before = fake.readCount;
  const res = await GET();
  return { status: res.status, body: (await res.json()) as Record<string, unknown>, reads: fake.readCount - before };
}

describe("student/me/today safety net", () => {
  it("cached data that breaks the build is replaced by a build from Firestore, never an error", async () => {
    sources.next = { today: null, core: null };
    const baseline = await get();
    expect(baseline.status).toBe(200);
    const errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
    // passes any shape check you could write quickly, but a null slot breaks the filter that follows
    sources.next = { today: { slots: [null], course: null, timing: baseline.body.hasTiming ? { numberOfPeriods: 7, periods: [], semesters: [] } : null, academicYear: "2026-27", labModes: [], labChecked: [], shortCodes: {} }, core: null };
    const r = await get();
    expect(r.status).toBe(200);
    expect(r.body).toEqual(baseline.body);
    expect(errors).toHaveBeenCalledTimes(1);
    expect(String(errors.mock.calls[0][0])).toContain("cached section data unusable");
    // the same for a broken core entry
    sources.next = { today: null, core: { slots: [null], subjects: [], labSettings: [], course: null, timing: { numberOfPeriods: 7, periods: [], semesters: [] }, academicYear: "2026-27" } };
    const c = await get();
    expect(c.status).toBe(200);
    expect(c.body).toEqual(baseline.body);
  });

  it("with no cached source a real failure is still an error (500), not hidden", async () => {
    sources.next = { today: null, core: null };
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    sources.failTiming = true;
    const r = await get();
    expect(r.status).toBe(500);
    expect(JSON.stringify(r.body)).not.toContain("firestore down"); // nothing internal leaks
  });
});
