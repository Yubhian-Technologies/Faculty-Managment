import { describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { approvedLeaveForDay, sessionsOfDay } from "./dashboardReads";

const C = "colleges/c1";
const day = (d: string) => new Date(`${d}T00:00:00+05:30`);
const seed = () => fakeFs({
  [`${C}/studentAttendance/s1`]: { date: "2026-12-12", status: "SUBMITTED", sectionId: "secA" },
  [`${C}/studentAttendance/s2`]: { date: "2026-12-12", status: "SUBMITTED", sectionId: "secB" },
  [`${C}/studentAttendance/s3`]: { date: "2026-12-12", status: "DRAFT", sectionId: "secA" },
  [`${C}/studentAttendance/s4`]: { date: "2026-12-11", status: "SUBMITTED", sectionId: "secA" },
  [`${C}/leaveRequests/l1`]: { status: "APPROVED", department: "CSE", fromDate: day("2026-12-11"), toDate: day("2026-12-13") },
  [`${C}/leaveRequests/l2`]: { status: "APPROVED", department: "ECE", fromDate: day("2026-12-12"), toDate: day("2026-12-12") },
  [`${C}/leaveRequests/l3`]: { status: "APPROVED", department: "CSE", fromDate: day("2026-09-01"), toDate: day("2026-09-03") },
  [`${C}/leaveRequests/l4`]: { status: "PENDING_HOD", department: "CSE", fromDate: day("2026-12-12"), toDate: day("2026-12-12") },
});

describe("dashboard reads", () => {
  it("an HOD reads only their own sections' sessions of the day; the college reads all", async () => {
    const { firestore } = seed();
    expect((await sessionsOfDay(firestore, "c1", "2026-12-12", ["secA"])).docs.map((d) => d.id)).toEqual(["s1"]);
    expect((await sessionsOfDay(firestore, "c1", "2026-12-12", null)).docs.map((d) => d.id).sort()).toEqual(["s1", "s2"]);
    expect((await sessionsOfDay(firestore, "c1", "2026-12-12", [])).docs).toEqual([]);
  });

  it("an HOD reads only their departments' approved leave; the college reads leave that has not ended", async () => {
    const { firestore } = seed();
    expect((await approvedLeaveForDay(firestore, "c1", "2026-12-12", ["CSE"])).docs.map((d) => d.id).sort()).toEqual(["l1", "l3"]);
    expect((await approvedLeaveForDay(firestore, "c1", "2026-12-12", null)).docs.map((d) => d.id).sort()).toEqual(["l1", "l2"]);
    expect((await approvedLeaveForDay(firestore, "c1", "2026-12-12", [])).docs).toEqual([]);
  });

  it("falls back to the wide read when the index is not deployed yet", async () => {
    const { firestore } = seed();
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const real = firestore.collection("colleges").doc("c1").collection("leaveRequests");
    // The narrower (toDate) query is refused the way Firestore refuses a query that has no index.
    const refused = {
      where: (f: string, op: string, v: unknown) => {
        const q = real.where(f, op as never, v);
        return { get: () => q.get(), where: () => { throw Object.assign(new Error("9 FAILED_PRECONDITION: The query requires an index"), { code: 9 }); } };
      },
    };
    const db = { collection: () => ({ doc: () => ({ collection: () => refused }) }) } as unknown as typeof firestore;
    const out = await approvedLeaveForDay(db, "c1", "2026-12-12", null);
    expect(out.docs.map((d) => d.id).sort()).toEqual(["l1", "l2", "l3"]); // every approved leave, as before
    expect(err).toHaveBeenCalled();
  });
});
