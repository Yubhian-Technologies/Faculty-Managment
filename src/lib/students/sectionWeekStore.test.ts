import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";
import { loadManySectionSlots, loadSectionSlots, markTimetableChanged, SECTION_WEEK_MAX_AGE_MS } from "@/lib/students/sectionWeekStore";
import { expireFacultySlots } from "@/lib/timetable/facultySlots";

let fake: FakeFirestore;
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));

const db = () => asFirestore(fake);
const slot = (id: string) => db().collection("colleges").doc("c1").collection("timetableSlots").doc(id);
const names = async () => (await loadSectionSlots(db(), "c1", "secA")).map((s) => s.subjectName).sort();
const reads = async (fn: () => Promise<unknown>) => { const before = fake.readCount; await fn(); return fake.readCount - before; };
const settle = () => new Promise((r) => setTimeout(r, 10));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-23T09:00:00Z"));
  fake = new FakeFirestore({ latencyMs: 0 });
  for (let i = 0; i < 40; i++) fake.seed(`colleges/c1/timetableSlots/a${i}`, { sectionId: "secA", subjectName: `S${i}`, createdAt: Timestamp.fromMillis(1000) });
  fake.seed("colleges/c1/timetableSlots/b0", { sectionId: "secB", subjectName: "Other" });
});
afterEach(() => vi.useRealTimers());

describe("loadManySectionSlots", () => {
  const load = () => loadManySectionSlots(db(), "c1", ["secA", "secB", "secEmpty"]);

  it("gives every section its own slots, then reads one document per section plus the version", async () => {
    const first = await load();
    expect([...first].map(([id, s]) => [id, s.length]).sort()).toEqual([["secA", 40], ["secB", 1], ["secEmpty", 0]]);
    let again = first;
    expect(await reads(async () => { again = await load(); })).toBe(4);
    expect(new Map([...again].sort())).toEqual(new Map([...first].sort()));
  });

  it("shares copies with loadSectionSlots and shows a change", async () => {
    await load();
    expect(await reads(() => loadSectionSlots(db(), "c1", "secA"))).toBe(2);
    await slot("a0").delete();
    markTimetableChanged("c1");
    await settle();
    expect((await load()).get("secA")).toHaveLength(39);
  });

  it("reads the slots when the stored copies can't be read", async () => {
    fake.getAll = async () => { throw new Error("unavailable"); };
    expect((await load()).get("secA")).toHaveLength(40);
  });
});

describe("loadSectionSlots", () => {
  it("builds the copy once, then reads 2 documents, with the same slots", async () => {
    const live = await loadSectionSlots(db(), "c1", "secA");
    expect(live).toHaveLength(40);
    let copy: typeof live = [];
    expect(await reads(async () => { copy = await loadSectionSlots(db(), "c1", "secA"); })).toBe(2);
    expect(copy).toEqual(live);
    expect((copy[0] as unknown as { createdAt: Timestamp }).createdAt.toMillis()).toBe(1000);
  });

  it("shows a change as soon as the timetable is marked changed", async () => {
    await loadSectionSlots(db(), "c1", "secA");
    await slot("a0").update({ subjectName: "Changed" });
    expect(await names()).not.toContain("Changed"); // nothing said it changed yet
    markTimetableChanged("c1");
    await settle();
    expect(await names()).toContain("Changed");
    expect(await reads(names)).toBe(2); // and the new copy is stored
  });

  it("the hook every slot writer calls marks the timetable changed", async () => {
    await loadSectionSlots(db(), "c1", "secA");
    await slot("a1").delete();
    expireFacultySlots("c1");
    await settle();
    expect(await loadSectionSlots(db(), "c1", "secA")).toHaveLength(39);
  });

  it("does not save a copy as current when the timetable changes while it is built", async () => {
    const real = fake.getAll.bind(fake);
    fake.getAll = async (...refs) => { const out = await real(...refs); markTimetableChanged("c1"); await settle(); return out; };
    await loadSectionSlots(db(), "c1", "secA"); // version read, then a change
    fake.getAll = real;
    expect(await reads(names)).toBeGreaterThan(2); // built again, not served from that copy
  });

  it("rebuilds after the maximum age, for changes made outside the app", async () => {
    await loadSectionSlots(db(), "c1", "secA");
    await slot("a0").update({ subjectName: "By script" });
    vi.setSystemTime(new Date(Date.now() + SECTION_WEEK_MAX_AGE_MS + 1));
    expect(await names()).toContain("By script");
  });

  it("reads the slots when the stored copy can't be read", async () => {
    fake.getAll = async () => { throw new Error("unavailable"); };
    expect(await loadSectionSlots(db(), "c1", "secA")).toHaveLength(40);
  });
});
