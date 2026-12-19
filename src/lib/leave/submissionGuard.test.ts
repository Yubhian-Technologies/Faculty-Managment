import { describe, expect, it } from "vitest";
import { DuplicateLeaveSubmissionError, createLeaveRequestOnce, isPendingStatus } from "./submissionGuard";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";
import type { LeaveRequest } from "@/types/leave";

const REQS = "colleges/c1/leaveRequests";
const DAY = { fromDate: "2099-01-10", toDate: "2099-01-10" };
const req = (over: Partial<LeaveRequest> = {}) =>
  ({ collegeId: "c1", uid: "u1", status: "PENDING_HOD", totalDays: 1, ...DAY, ...over }) as unknown as Omit<LeaveRequest, "id">;

describe("createLeaveRequestOnce", () => {
  it("control: a plain check-then-add double-submits under concurrency (this is the bug being fixed)", async () => {
    let doubled = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const fake = new FakeFirestore({ latencyMs: 4, seed });
      const db = asFirestore(fake);
      const naive = async () => {
        const snap = await db.collection(REQS).where("uid", "==", "u1").get();
        if (snap.docs.some((d) => isPendingStatus(d.data().status))) return;
        await db.collection(REQS).add(req());
      };
      await Promise.all([naive(), naive()]);
      if (fake.list(REQS).length === 2) doubled++;
    }
    expect(doubled).toBeGreaterThan(0);
  });

  it("two simultaneous submissions for the same day create exactly one request, the other is refused", async () => {
    for (let seed = 1; seed <= 20; seed++) {
      const fake = new FakeFirestore({ latencyMs: 4, seed });
      const db = asFirestore(fake);
      const results = await Promise.allSettled([
        createLeaveRequestOnce(db, "c1", "u1", req()),
        createLeaveRequestOnce(db, "c1", "u1", req()),
      ]);
      expect(fake.list(REQS), `seed ${seed}`).toHaveLength(1);
      expect(results.filter((r) => r.status === "fulfilled"), `seed ${seed}`).toHaveLength(1);
      const rejected = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(rejected.reason).toBeInstanceOf(DuplicateLeaveSubmissionError);
    }
  });

  it("a burst of five submissions for the same day still creates one", async () => {
    const fake = new FakeFirestore({ latencyMs: 5, seed: 3 });
    const db = asFirestore(fake);
    await Promise.allSettled(Array.from({ length: 5 }, () => createLeaveRequestOnce(db, "c1", "u1", req())));
    expect(fake.list(REQS)).toHaveLength(1);
  });

  it("simultaneous submissions for different days are all kept", async () => {
    const fake = new FakeFirestore({ latencyMs: 4, seed: 9 });
    const db = asFirestore(fake);
    await Promise.all([
      createLeaveRequestOnce(db, "c1", "u1", req({ fromDate: "2099-01-10", toDate: "2099-01-10" } as never)),
      createLeaveRequestOnce(db, "c1", "u1", req({ fromDate: "2099-01-11", toDate: "2099-01-12" } as never)),
    ]);
    expect(fake.list(REQS)).toHaveLength(2);
  });

  it("different employees do not block each other", async () => {
    const fake = new FakeFirestore({ latencyMs: 4, seed: 5 });
    const db = asFirestore(fake);
    await Promise.all([
      createLeaveRequestOnce(db, "c1", "u1", req()),
      createLeaveRequestOnce(db, "c1", "u2", req({ uid: "u2" })),
    ]);
    expect(fake.list(REQS)).toHaveLength(2);
  });

  it("an earlier request that did not go through never blocks the same day", async () => {
    for (const status of ["REJECTED", "CANCELLED", "EXPIRED"]) {
      const fake = new FakeFirestore();
      fake.seed(`${REQS}/old`, { uid: "u1", status, ...DAY });
      await createLeaveRequestOnce(asFirestore(fake), "c1", "u1", req());
      expect(fake.list(REQS)).toHaveLength(2);
    }
  });

  it("an approved or waiting request blocks the same day, in every in-flight status", async () => {
    for (const status of ["APPROVED", "PENDING_ACCEPTANCE", "PENDING_HOD", "PENDING_PRINCIPAL", "PENDING_VICE_PRINCIPAL", "PENDING_MANAGEMENT"]) {
      const fake = new FakeFirestore();
      fake.seed(`${REQS}/old`, { uid: "u1", status, ...DAY });
      await expect(createLeaveRequestOnce(asFirestore(fake), "c1", "u1", req())).rejects.toBeInstanceOf(DuplicateLeaveSubmissionError);
      expect(fake.list(REQS)).toHaveLength(1);
    }
  });

  it("a waiting request does not block other days - apply tomorrow, then again for the day after", async () => {
    for (const status of ["APPROVED", "PENDING_HOD"]) {
      const fake = new FakeFirestore();
      fake.seed(`${REQS}/old`, { uid: "u1", status, ...DAY });
      await createLeaveRequestOnce(asFirestore(fake), "c1", "u1", req({ fromDate: "2099-01-11", toDate: "2099-01-11" } as never));
      expect(fake.list(REQS)).toHaveLength(2);
    }
  });

  it("applying for tomorrow AND the day after together is refused while tomorrow is still live", async () => {
    const fake = new FakeFirestore();
    fake.seed(`${REQS}/old`, { uid: "u1", status: "PENDING_HOD", ...DAY });
    await expect(
      createLeaveRequestOnce(asFirestore(fake), "c1", "u1", req({ fromDate: "2099-01-10", toDate: "2099-01-11" } as never)),
    ).rejects.toBeInstanceOf(DuplicateLeaveSubmissionError);
    expect(fake.list(REQS)).toHaveLength(1);
  });

  it("a forenoon leave and an afternoon leave on one day do not clash; two forenoons do", async () => {
    const fake = new FakeFirestore();
    fake.seed(`${REQS}/old`, { uid: "u1", status: "APPROVED", ...DAY, isHalfDay: true, halfDaySession: "FN" });
    await createLeaveRequestOnce(asFirestore(fake), "c1", "u1", req({ isHalfDay: true, halfDaySession: "AN" } as never));
    expect(fake.list(REQS)).toHaveLength(2);
    await expect(
      createLeaveRequestOnce(asFirestore(fake), "c1", "u1", req({ isHalfDay: true, halfDaySession: "FN" } as never)),
    ).rejects.toBeInstanceOf(DuplicateLeaveSubmissionError);
  });

  it("an undecided request whose start date has passed is expired and no longer blocks", async () => {
    const fake = new FakeFirestore();
    fake.seed(`${REQS}/old`, { uid: "u1", status: "PENDING_HOD", fromDate: "2020-01-10", toDate: "2099-01-20" });
    await createLeaveRequestOnce(asFirestore(fake), "c1", "u1", req());
    expect(fake.list(REQS)).toHaveLength(2);
  });

  it("a failed create leaves no request behind and does not block a retry", async () => {
    const fake = new FakeFirestore({ latencyMs: 2 });
    const db = asFirestore(fake);
    fake.failWhen = () => true;
    await expect(createLeaveRequestOnce(db, "c1", "u1", req())).rejects.toThrow();
    fake.failWhen = null;
    expect(fake.list(REQS)).toHaveLength(0);
    await createLeaveRequestOnce(db, "c1", "u1", req());
    expect(fake.list(REQS)).toHaveLength(1);
  });
});
