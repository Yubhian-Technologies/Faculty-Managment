import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

const expired: string[][] = [];
vi.mock("@/lib/cache/sharedCache", () => ({ expireSharedTags: (tags: string[]) => { expired.push(tags); } }));

import { applyOnDutyToExistingSessions, releaseOnDutyFromSessions } from "./onDuty";
import { attendanceHistoryTag } from "./overviewHistory";

// The Students overview keeps the days before today (overviewHistory.ts). Any on-duty change that rewrites a counted mark of
// an EARLIER day must expire that cache right after its transaction commits; a change to today must not.

const C = "c1";
const TODAY = "2026-12-15";
const PAST = "2026-12-10";
let fake: FakeFirestore;
const db = () => asFirestore(fake) as unknown as FirebaseFirestore.Firestore;
const target = { section: "A", year: 1, studentIds: ["s1"] };

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date("2026-12-15T05:00:00Z")); }); // 10:30 IST
afterAll(() => { vi.useRealTimers(); });
beforeEach(() => { fake = new FakeFirestore({ latencyMs: 0 }); expired.length = 0; });

async function session(id: string, date: string, status: "PRESENT" | "ON_DUTY") {
  await db().collection("colleges").doc(C).collection("studentAttendance").doc(id).set({
    date, sectionName: "A", year: 1, periodNumber: 1, status: "SUBMITTED", subjectId: "x",
    entries: [{ studentId: "s1", status }], presentCount: status === "PRESENT" ? 1 : 0,
  });
}

describe("on-duty changes expire the cached history after they commit", () => {
  it("releasing on duty on a past day expires it once, even with several sessions that day", async () => {
    await session("a", PAST, "ON_DUTY");
    await session("b", PAST, "ON_DUTY");
    const changed = await releaseOnDutyFromSessions(db(), C, { dates: [PAST], students: [target] });
    expect(changed).toBe(2);
    expect(expired).toEqual([[attendanceHistoryTag(C)]]);
    // The change really is committed by then.
    const after = await db().collection("colleges").doc(C).collection("studentAttendance").doc("a").get();
    expect((after.data() as { entries: { status: string | null }[] }).entries[0].status).not.toBe("ON_DUTY");
  });

  it("releasing on duty for today does not expire it (today is not part of the cached history)", async () => {
    await session("a", TODAY, "ON_DUTY");
    expect(await releaseOnDutyFromSessions(db(), C, { dates: [TODAY], students: [target] })).toBe(1);
    expect(expired).toEqual([]);
  });

  it("a release that changes nothing expires nothing", async () => {
    await session("a", PAST, "PRESENT");
    expect(await releaseOnDutyFromSessions(db(), C, { dates: [PAST], students: [target] })).toBe(0);
    expect(expired).toEqual([]);
  });

  it("applying on duty to a past session expires it", async () => {
    await session("a", PAST, "PRESENT");
    await db().collection("colleges").doc(C).collection("onDutyDays").doc(PAST).set({ date: PAST, byStudent: { s1: { src1: "ALL" } } });
    const changed = await applyOnDutyToExistingSessions(db(), C, { dates: [PAST], periods: "ALL", students: [target] });
    expect(changed).toBeGreaterThan(0);
    expect(expired).toEqual([[attendanceHistoryTag(C)]]);
  });
});
