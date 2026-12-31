import { beforeEach, describe, expect, it, vi } from "vitest";
import { Timestamp } from "firebase-admin/firestore";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

// Working out who is covering which period needs the covered sections' timetables. Display callers take them from the stored
// section week (lib/students/sectionWeekStore.ts, 2 reads) instead of every period of the section; `fresh` (the write gates)
// keeps reading the slots themselves. Both must give the same answer.

const C = "colleges/c1";
const DATE = "2026-12-16"; // Wednesday
const PERIODS = 60;
let fake: FakeFirestore;

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-16T05:00:00Z"));
  fake = new FakeFirestore({ latencyMs: 0 });
  const day = (iso: string) => Timestamp.fromDate(new Date(`${iso}T00:00:00Z`));
  fake.seed(`${C}/leaveRequests/l1`, {
    uid: "u1", employeeName: "Away", status: "APPROVED", fromDate: day(DATE), toDate: day(DATE),
    periodSubstitutions: [{ date: DATE, day: "WED", periodNumber: 1, sectionId: "secA", subjectId: "sub1", timetableSlotId: "s1", substituteFacultyId: "F9", substituteFacultyName: "Cover" }],
  });
  for (let p = 1; p <= PERIODS; p++) {
    fake.seed(`${C}/timetableSlots/s${p}`, { sectionId: "secA", day: "WED", periodNumber: p, subjectId: `sub${p}`, courseId: "co1", year: 1 });
  }
});

async function ask(fresh = false) {
  vi.resetModules(); // a new server instance: nothing remembered
  const { getActiveSubstitutionsForDates } = await import("@/lib/leave/periodCoverage");
  const before = fake.readCount;
  const out = await getActiveSubstitutionsForDates(asFirestore(fake), "c1", [DATE], { sectionIds: ["secA"], fresh });
  return { out, reads: fake.readCount - before };
}

describe("substitutions: the covered sections' timetables", () => {
  it("answers as the direct read does, without reading every period again", async () => {
    const live = await ask(true);
    await ask(); // the first view stores the section's week
    const next = await ask();
    expect(next.out).toEqual(live.out);
    expect(next.out.map((s) => s.timetableSlotId)).toEqual(["s1"]);
    expect(next.reads).toBeLessThan(live.reads - PERIODS / 2);
  });

  it("follows a timetable change at once", async () => {
    await ask();
    // The period is re-created under a new id, and the writer bumps the version (expireFacultySlots does).
    await asFirestore(fake).doc(`${C}/timetableSlots/s1`).delete();
    fake.seed(`${C}/timetableSlots/moved`, { sectionId: "secA", day: "WED", periodNumber: 1, subjectId: "sub1", courseId: "co1", year: 1 });
    fake.seed(`${C}/readModels/timetableVersion`, { version: 1 });
    expect((await ask()).out.map((s) => s.timetableSlotId)).toEqual(["moved"]);
  });

  it("the write gates' fresh read never uses the stored week", async () => {
    await ask();
    await asFirestore(fake).doc(`${C}/timetableSlots/s1`).delete();
    fake.seed(`${C}/timetableSlots/moved`, { sectionId: "secA", day: "WED", periodNumber: 1, subjectId: "sub1", courseId: "co1", year: 1 });
    expect((await ask(true)).out.map((s) => s.timetableSlotId)).toEqual(["moved"]); // no version bump
  });
});
