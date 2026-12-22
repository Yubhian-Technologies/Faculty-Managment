import { beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

// The "already covered?" check reads other open requests through the Firestore store; only the on-duty days are under test here.
vi.mock("./queries", () => ({ openRequestsOfStudents: async () => [] }));

import { findClash } from "./create";
import { onDutyDayRef } from "@/lib/studentAttendance/onDuty";
import type { PermissionStudentRef } from "./types";

const C = "c1";
let fake: FakeFirestore;
const db = () => asFirestore(fake) as unknown as FirebaseFirestore.Firestore;
beforeEach(() => { fake = new FakeFirestore({ latencyMs: 0 }); });

const students = [{ id: "s1", name: "Asha" }] as unknown as PermissionStudentRef[];
const DATES = Array.from({ length: 300 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));

describe("findClash: a long request is checked in a few reads, not one per day", () => {
  it("one batched read for a request with the same periods every day", async () => {
    const spy = vi.spyOn(fake, "getAll");
    expect(await findClash(db(), C, "CSE", students, DATES, { periods: "ALL" })).toBeNull();
    expect(spy.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it("one read per distinct set of periods when the days differ", async () => {
    const spy = vi.spyOn(fake, "getAll");
    const periodsByDate: Record<string, "ALL" | number[]> = {};
    DATES.forEach((d, i) => { periodsByDate[d] = i % 2 === 0 ? [1, 2] : [3]; });
    expect(await findClash(db(), C, "CSE", students, DATES, { periods: "ALL", periodsByDate })).toBeNull();
    expect(spy.mock.calls.length).toBeLessThanOrEqual(4);
  });

  it("reports the earliest clashing day, judged against that day's own periods", async () => {
    const periodsByDate: Record<string, "ALL" | number[]> = {};
    DATES.forEach((d, i) => { periodsByDate[d] = i % 2 === 0 ? [1, 2] : [3]; });
    // Period 3 is taken on day 5 (a day this request wants period 3 for), period 1 on day 40 (wants 1, 2): the earlier day wins.
    await onDutyDayRef(db(), C, DATES[5]).set({ date: DATES[5], byStudent: { s1: { "permission:a": [3] } } });
    await onDutyDayRef(db(), C, DATES[40]).set({ date: DATES[40], byStudent: { s1: { "permission:b": [1] } } });
    // And a day where the other source covers a period this request does not want is no clash at all.
    await onDutyDayRef(db(), C, DATES[2]).set({ date: DATES[2], byStudent: { s1: { "permission:c": [5] } } });
    expect(await findClash(db(), C, "CSE", students, DATES, { periods: "ALL", periodsByDate })).toEqual({ name: "Asha", date: DATES[5] });
  });
});
