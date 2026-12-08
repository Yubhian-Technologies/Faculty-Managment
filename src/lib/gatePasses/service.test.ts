import { beforeEach, describe, expect, it, vi } from "vitest";
import { GatePassError } from "./errors";
import { FixedClock, MemoryDirectory, MemoryGatePassStore, RecordingAudit, RecordingNotifier } from "./memoryStore";
import type { GatePassDeps } from "./ports";
import { canRaisePass, getPass, listForDepartment, listInbox, listMine, requestBlocker, requestState, toView } from "./queries";
import { isExpired, isValidNow } from "./rules";
import { createPass, decide } from "./service";
import type { ActingUser, StudentView } from "./types";

// 2026-12-07 at the given IST time. The class has eight periods (see DEFAULT_PERIODS): 09:00 09:50 10:40 11:30 | 13:00 13:50 14:40 15:30.
// The clock below is 10:30, so periods 1 and 2 have started and period 3 (10:40) has not.
const ist = (h: number, m: number) => new Date(Date.UTC(2026, 11, 7, h, m) - 330 * 60_000);
const C = "college1";

const student = (over: Partial<StudentView> = {}): StudentView => ({
  id: "s1", uid: "stu1", name: "A Student", rollNumber: "R1", department: "CSE", year: 2, section: "A", status: "REGULAR", mentorUid: "mentor1", ...over,
});
const user = (uid: string, roles: string[] = ["PANEL_MEMBER"]): ActingUser => ({ uid, name: `Name ${uid}`, collegeId: C, roles });
const body = { reason: "Family emergency", periods: [3, 4] }; // 10:40 - 12:20
const code = async (run: () => Promise<unknown>) => { try { await run(); return null; } catch (e) { return e instanceof GatePassError ? e.code : "OTHER"; } };

let store: MemoryGatePassStore, directory: MemoryDirectory, notifier: RecordingNotifier, audit: RecordingAudit, clock: FixedClock, deps: GatePassDeps;

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  store = new MemoryGatePassStore();
  directory = new MemoryDirectory({
    students: [student(), student({ id: "s2", uid: "stu2", name: "Hosteller", hosteller: true }), student({ id: "s3", uid: "stu3", status: "DETAINED" })],
    sections: { CSE: { department: "CSE", inchargeUid: "inch1" } },
    hods: { CSE: ["hod1"] },
  });
  notifier = new RecordingNotifier();
  audit = new RecordingAudit();
  clock = new FixedClock(ist(10, 30));
  deps = { store, directory, notifier, audit, clock };
});

const raise = (uid = "stu1") => createPass(deps, user(uid, ["STUDENT"]), body);

describe("createPass", () => {
  it("saves a PENDING pass for today with the class in-charge and mentor as approvers, and tells all three kinds of approver", async () => {
    const p = await raise();
    expect(p).toMatchObject({ status: "PENDING", passDate: "2026-12-07", department: "CSE", approverUids: ["inch1", "mentor1"], version: 1 });
    expect(p).toMatchObject({ fromTime: "10:40", toTime: "12:20", periods: [{ period: 3, startTime: "10:40", endTime: "11:30" }, { period: 4, startTime: "11:30", endTime: "12:20" }] });
    expect(store.attendanceLocks.size).toBe(0); // nothing is locked until it is approved
    expect(await store.get(C, p.id)).not.toBeNull();
    expect(notifier.raised[0].recipients).toEqual([
      { uid: "hod1", capacity: "HOD" }, { uid: "inch1", capacity: "CLASS_INCHARGE" }, { uid: "mentor1", capacity: "MENTOR" },
    ]);
  });

  it("audits the request without the free-text reason", async () => {
    await raise();
    expect(audit.entries).toHaveLength(1);
    expect(audit.entries[0].action).toBe("GATE_PASS_REQUESTED");
    expect(JSON.stringify(audit.entries[0])).not.toContain("Family emergency");
  });

  it("refuses a hosteller, a detained student, and a login with no student record", async () => {
    expect(await code(() => raise("stu2"))).toBe("NOT_ELIGIBLE");
    expect(await code(() => raise("stu3"))).toBe("NOT_ELIGIBLE");
    expect(await code(() => raise("nobody"))).toBe("INVALID");
    expect(store.passes.size).toBe(0);
  });

  it("refuses a day that is not a class day and a bad pick", async () => {
    directory.data.classDay = false;
    expect(await code(raise)).toBe("INVALID");
    directory.data.classDay = true;
    const as = (b: unknown) => createPass(deps, user("stu1", ["STUDENT"]), b);
    expect(await code(() => as({ ...body, periods: [3, 5] }))).toBe("INVALID"); // not continuous
    expect(await code(() => as({ ...body, periods: [2, 3] }))).toBe("INVALID"); // period 2 started at 09:50
    expect(await code(() => as({ ...body, periods: [9] }))).toBe("INVALID"); // not a period of this class
    expect(await code(() => as({ ...body, periods: [] }))).toBe("INVALID");
    expect(await code(() => as({ reason: "x", periods: [3] }))).toBe("INVALID");
    expect(store.passes.size).toBe(0);
  });

  it("is refused when the class has no period timings", async () => {
    directory.data.periods = null;
    expect(await code(raise)).toBe("INVALID");
    expect(store.passes.size).toBe(0);
  });

  it("takes a later stretch across the break, and a single period", async () => {
    const p = await createPass(deps, user("stu1", ["STUDENT"]), { ...body, periods: [4, 5] });
    expect(p).toMatchObject({ fromTime: "11:30", toTime: "13:50" });
    await decide(deps, user("stu1", ["STUDENT"]), p.id, { action: "CANCEL" });
    expect(await createPass(deps, user("stu1", ["STUDENT"]), { ...body, periods: [8] })).toMatchObject({ fromTime: "15:30", toTime: "16:20" });
  });

  it("routes to the HOD only when there is no mentor and no class in-charge", async () => {
    directory.data.students = [student({ mentorUid: undefined })];
    directory.data.sections = {};
    const p = await raise();
    expect(p.approverUids).toEqual([]);
    expect(notifier.raised[0].recipients).toEqual([{ uid: "hod1", capacity: "HOD" }]);
  });

  it("is refused when nobody at all could decide it", async () => {
    directory.data.students = [student({ mentorUid: undefined })];
    directory.data.sections = {};
    directory.data.hods = {};
    expect(await code(raise)).toBe("NO_APPROVER");
    expect(store.passes.size).toBe(0);
  });

  it("allows one open pass a day, and another after a rejection", async () => {
    const first = await raise();
    expect(await code(raise)).toBe("CONFLICT");
    await decide(deps, user("mentor1"), first.id, { action: "REJECT", remark: "Exam today" });
    expect((await raise()).status).toBe("PENDING");
  });

  it("does not undo the pass when the notifier is down", async () => {
    notifier.fail = true;
    const p = await raise();
    expect(await store.get(C, p.id)).not.toBeNull();
  });
});

describe("decide", () => {
  it("approves in each of the three capacities and records which one", async () => {
    for (const [approver, roles, capacity] of [["mentor1", ["PANEL_MEMBER"], "MENTOR"], ["inch1", ["PANEL_MEMBER"], "CLASS_INCHARGE"], ["hod1", ["HOD"], "HOD"]] as const) {
      const p = await raise();
      const saved = await decide(deps, user(approver, [...roles]), p.id, { action: "APPROVE" });
      expect(saved.status).toBe("APPROVED");
      expect(saved.decidedBy).toMatchObject({ uid: approver, capacity });
      expect(saved.passNumber).toMatch(/^GP-20261207-\d{3}$/);
      await decide(deps, user("stu1", ["STUDENT"]), p.id, { action: "CANCEL" }); // free the day for the next round
    }
  });

  it("settles on the first decision: a second approver is refused and the others no longer see it waiting", async () => {
    const p = await raise();
    await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    expect(await code(() => decide(deps, user("inch1"), p.id, { action: "APPROVE" }))).toBe("CONFLICT");
    expect(await code(() => decide(deps, user("hod1", ["HOD"]), p.id, { action: "REJECT", remark: "Too late" }))).toBe("CONFLICT");
    expect(await listInbox({ store, directory }, user("inch1"), clock.now())).toEqual([]);
    expect(await listInbox({ store, directory }, user("hod1", ["HOD"]), clock.now())).toEqual([]);
  });

  it("shows a waiting pass in the inbox of the HOD, class in-charge and mentor, never the student", async () => {
    await raise();
    for (const [uid, roles] of [["hod1", ["HOD"]], ["inch1", ["PANEL_MEMBER"]], ["mentor1", ["PANEL_MEMBER"]]] as const) {
      expect((await listInbox({ store, directory }, user(uid, [...roles]), clock.now())).length, uid).toBe(1);
    }
    expect(await listInbox({ store, directory }, user("stu1", ["STUDENT"]), clock.now())).toEqual([]);
  });

  it("needs a remark to reject or revoke, and revoke only works on an approved pass", async () => {
    const p = await raise();
    expect(await code(() => decide(deps, user("mentor1"), p.id, { action: "REJECT" }))).toBe("INVALID");
    expect(await code(() => decide(deps, user("mentor1"), p.id, { action: "REVOKE", remark: "Changed plan" }))).toBe("CONFLICT");
    await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    const revoked = await decide(deps, user("inch1"), p.id, { action: "REVOKE", remark: "Changed plan" });
    expect(revoked).toMatchObject({ status: "REVOKED", remark: "Changed plan" });
    expect(await code(raise)).toBeNull(); // the day is free again
  });

  it("lets only the student cancel, and only an approver decide", async () => {
    const p = await raise();
    expect(await code(() => decide(deps, user("mentor1"), p.id, { action: "CANCEL" }))).toBe("FORBIDDEN");
    expect(await code(() => decide(deps, user("stu1", ["STUDENT"]), p.id, { action: "APPROVE" }))).toBe("FORBIDDEN");
    expect((await decide(deps, user("stu1", ["STUDENT"]), p.id, { action: "CANCEL" })).status).toBe("CANCELLED");
  });

  it("gives a stranger the same 404 as a missing pass", async () => {
    const p = await raise();
    expect(await code(() => decide(deps, user("stranger"), p.id, { action: "APPROVE" }))).toBe("NOT_FOUND");
    expect(await code(() => decide(deps, user("mentor1"), "missing", { action: "APPROVE" }))).toBe("NOT_FOUND");
    expect(await code(() => getPass({ store, directory }, user("stranger"), p.id))).toBe("NOT_FOUND");
  });

  it("refuses to approve or reject once the first period has started (a waiting request can still be cancelled)", async () => {
    const p = await raise();
    clock.at = ist(10, 40); // period 3 begins
    expect(await code(() => decide(deps, user("mentor1"), p.id, { action: "APPROVE" }))).toBe("EXPIRED");
    expect(await code(() => decide(deps, user("mentor1"), p.id, { action: "REJECT", remark: "Too late" }))).toBe("EXPIRED");
    expect(await listInbox({ store, directory }, user("mentor1"), clock.now())).toEqual([]); // no longer waiting for anyone
    expect(store.attendanceLocks.size).toBe(0);
    expect(await code(() => decide(deps, user("stu1", ["STUDENT"]), p.id, { action: "CANCEL" }))).toBeNull();
    expect(await code(() => createPass(deps, user("stu1", ["STUDENT"]), { ...body, periods: [5] }))).toBeNull(); // the day is free again (period 5 is still ahead)
  });

  it("can still approve one minute before the first period", async () => {
    const p = await raise();
    clock.at = ist(10, 39);
    expect((await decide(deps, user("mentor1"), p.id, { action: "APPROVE" })).status).toBe("APPROVED");
  });

  it("hands out pass numbers in order and writes one audit entry per action", async () => {
    const a = await raise();
    directory.data.students!.push(student({ id: "s4", uid: "stu4", name: "Another" }));
    const c = await raise("stu4");
    const savedA = await decide(deps, user("mentor1"), a.id, { action: "APPROVE" });
    const savedC = await decide(deps, user("mentor1"), c.id, { action: "APPROVE" });
    expect([savedA.passNumber, savedC.passNumber]).toEqual(["GP-20261207-001", "GP-20261207-002"]);
    expect(audit.entries.map((e) => e.action)).toEqual(["GATE_PASS_REQUESTED", "GATE_PASS_REQUESTED", "GATE_PASS_APPROVED", "GATE_PASS_APPROVED"]);
  });

  it("keeps the decision when the notifier fails afterwards", async () => {
    const p = await raise();
    notifier.fail = true;
    expect((await decide(deps, user("mentor1"), p.id, { action: "APPROVE" })).status).toBe("APPROVED");
  });
});

describe("queries", () => {
  it("lists the student's own passes and turns a pass into a view with server-side validity", async () => {
    const p = await raise();
    const approved = await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    expect((await listMine(store, user("stu1", ["STUDENT"]))).length).toBe(1);
    const view = toView(approved, ist(11, 0));
    expect(view).toMatchObject({ isValidNow: true, isExpired: false, status: "APPROVED" });
    expect(view).not.toHaveProperty("approverUids");
    expect(toView(approved, ist(13, 1))).toMatchObject({ isValidNow: false, isExpired: true });
    expect(toView(approved, ist(10, 39))).toMatchObject({ canWithdraw: true });
    expect(toView(approved, ist(10, 40))).toMatchObject({ canWithdraw: true, isValidNow: true }); // part-way through
    expect(toView(approved, ist(12, 21))).toMatchObject({ canWithdraw: false, isExpired: true });
  });

  it("gives an HOD the department's recent passes of every status, and refuses anyone else", async () => {
    const p = await raise();
    await decide(deps, user("mentor1"), p.id, { action: "REJECT", remark: "Exam today" });
    expect((await listForDepartment({ store, directory }, user("hod1", ["HOD"]), clock.now())).length).toBe(1);
    expect(await code(() => listForDepartment({ store, directory }, user("mentor1"), clock.now()))).toBe("FORBIDDEN");
  });
});

describe("attendance lock", () => {
  const student1 = user("stu1", ["STUDENT"]);

  it("locks exactly the picked periods when a pass is approved, whoever approves it", async () => {
    const p = await raise();
    await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    expect(store.attendanceLocks.get(p.id)).toEqual([3, 4]);
  });

  it("locks nothing for a rejection, and nothing while a request is only waiting", async () => {
    const p = await raise();
    expect(store.attendanceLocks.size).toBe(0);
    await decide(deps, user("mentor1"), p.id, { action: "REJECT", remark: "Exam today" });
    expect(store.attendanceLocks.size).toBe(0);
  });

  it("unlocks when the student withdraws an approved pass before the first period starts", async () => {
    const p = await raise();
    await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    clock.at = ist(10, 39);
    expect((await decide(deps, student1, p.id, { action: "CANCEL" })).status).toBe("CANCELLED");
    expect(store.attendanceLocks.has(p.id)).toBe(false);
    expect(await code(raise)).toBeNull(); // and the day is free for a new pass
  });

  it("a withdrawal in period 2 of a 4-period pass keeps periods 1-2 locked Absent and frees periods 3-4 (student withdraws)", async () => {
    const p = await createPass(deps, student1, { ...body, periods: [3, 4, 5, 6] }); // 10:40, 11:30, 13:00, 13:50
    await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    expect(store.attendanceLocks.get(p.id)).toEqual([3, 4, 5, 6]);
    clock.at = ist(11, 40); // the pass's 2nd period (period 4) is under way
    expect((await decide(deps, student1, p.id, { action: "CANCEL" })).status).toBe("CANCELLED");
    expect(store.attendanceLocks.get(p.id)).toEqual([3, 4]);
    expect(await code(() => createPass(deps, student1, { ...body, periods: [5] }))).toBeNull(); // the day is free for a new pass
  });

  it("a 3-period pass withdrawn during its first period keeps only that period locked and frees the other two", async () => {
    const p = await createPass(deps, student1, { ...body, periods: [3, 4, 5] }); // 10:40, 11:30, 13:00
    await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    expect(store.attendanceLocks.get(p.id)).toEqual([3, 4, 5]);
    clock.at = ist(10, 50); // period 3 is under way
    await decide(deps, student1, p.id, { action: "CANCEL" });
    expect(store.attendanceLocks.get(p.id)).toEqual([3]);
  });

  describe("grace minutes", () => {
    it("is asked by the student, kept when the approver accepts it, and lets the student out that many minutes BEFORE the first period", async () => {
      const p = await createPass(deps, student1, { ...body, graceMinutes: 20 }); // periods 3-4: 10:40 to 12:20
      expect(p).toMatchObject({ graceMinutes: 20, requestedGraceMinutes: 20, fromTime: "10:40", toTime: "12:20" });
      const approved = await decide(deps, user("hod1", ["HOD"]), p.id, { action: "APPROVE" });
      expect(approved.graceMinutes).toBe(20);
      clock.at = ist(10, 19);
      expect(isValidNow(approved, clock.now())).toBe(false); // earlier than the grace allows
      clock.at = ist(10, 20); // 20 minutes before period 3
      expect(isValidNow(approved, clock.now())).toBe(true);
      clock.at = ist(12, 20);
      expect(isValidNow(approved, clock.now())).toBe(true);
      clock.at = ist(12, 21); // the end does not move
      expect(isValidNow(approved, clock.now())).toBe(false);
      expect(isExpired(approved, clock.now())).toBe(true);
    });

    it("without grace the pass is valid only from the first period", async () => {
      const p = await createPass(deps, student1, body);
      const approved = await decide(deps, user("hod1", ["HOD"]), p.id, { action: "APPROVE" });
      clock.at = ist(10, 39);
      expect(isValidNow(approved, clock.now())).toBe(false);
      clock.at = ist(10, 40);
      expect(isValidNow(approved, clock.now())).toBe(true);
    });

    it("lets the approver change it before approving; the student's own request is kept on the pass", async () => {
      const p = await createPass(deps, student1, { ...body, graceMinutes: 45 });
      const approved = await decide(deps, user("hod1", ["HOD"]), p.id, { action: "APPROVE", graceMinutes: 10 });
      expect(approved).toMatchObject({ graceMinutes: 10, requestedGraceMinutes: 45 });
      expect(approved.history.at(-1)?.remark).toBe("Grace changed from 45 to 10 min");
    });

    it("approving with 0 removes the grace, and a pass with none is unchanged", async () => {
      const p = await createPass(deps, student1, { ...body, graceMinutes: 20 });
      const approved = await decide(deps, user("hod1", ["HOD"]), p.id, { action: "APPROVE", graceMinutes: 0 });
      expect("graceMinutes" in approved).toBe(false);
      expect(approved.requestedGraceMinutes).toBe(20);
    });

    it("a pass raised without grace carries none", async () => {
      const p = await createPass(deps, student1, body);
      expect("graceMinutes" in p).toBe(false);
    });

    it("refuses a grace over the limit or a fractional one", async () => {
      expect(await code(() => createPass(deps, student1, { ...body, graceMinutes: 61 }))).toBe("INVALID");
      expect(await code(() => createPass(deps, student1, { ...body, graceMinutes: 5.5 }))).toBe("INVALID");
      expect(await code(() => createPass(deps, student1, { ...body, graceMinutes: -1 }))).toBe("INVALID");
    });
  });

  it("the same when the HOD, in-charge or mentor revokes in period 2", async () => {
    for (const [approver, roles] of [["hod1", ["HOD"]], ["inch1", ["PANEL_MEMBER"]], ["mentor1", ["PANEL_MEMBER"]]] as const) {
      clock.at = ist(10, 30);
      const p = await createPass(deps, student1, { ...body, periods: [3, 4, 5, 6] });
      await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
      clock.at = ist(11, 40);
      await decide(deps, user(approver, [...roles]), p.id, { action: "REVOKE", remark: "Called back" });
      expect(store.attendanceLocks.get(p.id), approver).toEqual([3, 4]);
    }
  });

  it("closing a pass after it is over changes nothing: every period stays locked", async () => {
    const p = await raise();
    await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    clock.at = ist(12, 21); // periods 3-4 ended at 12:20
    expect(await code(() => decide(deps, student1, p.id, { action: "CANCEL" }))).toBeNull(); // closing a finished pass for the record is allowed (old rule)
    expect(store.attendanceLocks.get(p.id)).toEqual([3, 4]); // and both periods stay locked
  });

  it("lets an approver revoke before the first period: every period is released", async () => {
    const p = await raise();
    await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    clock.at = ist(10, 35);
    await decide(deps, user("inch1"), p.id, { action: "REVOKE", remark: "Changed plan" });
    expect(store.attendanceLocks.has(p.id)).toBe(false);
  });

  it("on a later revoke, keeps the periods that have started locked and releases the rest", async () => {
    const p = await createPass(deps, student1, { ...body, periods: [3, 4, 5] }); // 10:40, 11:30, 13:00
    await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    expect(store.attendanceLocks.get(p.id)).toEqual([3, 4, 5]);
    clock.at = ist(11, 35); // periods 3 and 4 are under way or done; 5 has not started
    expect((await decide(deps, user("inch1"), p.id, { action: "REVOKE", remark: "Parent called" })).status).toBe("REVOKED");
    expect(store.attendanceLocks.get(p.id)).toEqual([3, 4]);
  });

  it("never touches attendance for an older time-only pass", async () => {
    await store.create(C, {
      id: "legacy", collegeId: C, studentId: "s1", studentUid: "stu1", studentName: "A Student", rollNumber: "R1", department: "CSE", year: 2, section: "A",
      reason: "Old pass", passDate: "2026-12-07", fromTime: "10:30", toTime: "13:00", status: "PENDING", approverUids: ["mentor1"], mentorUid: "mentor1",
      history: [], version: 1, createdAt: clock.now().toISOString(), updatedAt: clock.now().toISOString(),
    });
    expect((await decide(deps, user("mentor1"), "legacy", { action: "APPROVE" })).status).toBe("APPROVED");
    expect(store.attendanceLocks.size).toBe(0);
    expect((await decide(deps, student1, "legacy", { action: "CANCEL" })).status).toBe("CANCELLED"); // the old withdraw rule
  });

  it("puts the periods in the audit entry, still without the reason", async () => {
    const p = await raise();
    await decide(deps, user("mentor1"), p.id, { action: "APPROVE" });
    expect(audit.entries.at(-1)?.details).toMatchObject({ periods: [3, 4], fromTime: "10:40", toTime: "12:20" });
    expect(JSON.stringify(audit.entries)).not.toContain("Family emergency");
  });
});

describe("review fixes", () => {
  it("lets an approver revoke or cancel a pass after its window, but not decide one", async () => {
    const a = await raise();
    await decide(deps, user("mentor1"), a.id, { action: "APPROVE" });
    const later = new FixedClock(new Date(clock.now().getTime() + 24 * 3_600_000));
    const afterDeps = { ...deps, clock: later };
    expect((await decide(afterDeps, user("inch1"), a.id, { action: "REVOKE", remark: "Closed" })).status).toBe("REVOKED");
    const b = await createPass(deps, user("stu1", ["STUDENT"]), body);
    expect(await code(() => decide(afterDeps, user("mentor1"), b.id, { action: "APPROVE" }))).toBe("EXPIRED");
    expect((await decide(afterDeps, user("stu1", ["STUDENT"]), b.id, { action: "CANCEL" })).status).toBe("CANCELLED");
  });

  it("follows a mentor change: the old mentor can't decide, the new one can", async () => {
    const p = await raise();
    directory.data.students = [student({ mentorUid: "mentor2" })];
    expect(await code(() => decide(deps, user("mentor1"), p.id, { action: "APPROVE" }))).toBe("NOT_FOUND");
    expect(await listInbox({ store, directory }, user("mentor1"), clock.now())).toEqual([]);
    expect((await decide(deps, user("mentor2"), p.id, { action: "APPROVE" })).status).toBe("APPROVED");
    expect((await getPass({ store, directory }, user("mentor2"), p.id)).id).toBe(p.id);
  });

  it("canRaisePass is true only for a Day Scholar", async () => {
    expect(await canRaisePass(directory, user("stu1", ["STUDENT"]))).toBe(true);
    expect(await canRaisePass(directory, user("stu2", ["STUDENT"]))).toBe(false); // hosteller
    expect(await canRaisePass(directory, user("stu3", ["STUDENT"]))).toBe(false); // detained
    expect(await canRaisePass(directory, user("hod1", ["HOD"]))).toBe(false);
  });
});

describe("requestBlocker (why the form isn't shown)", () => {
  const blocker = (u = "stu1") => requestBlocker({ store, directory }, user(u, ["STUDENT"]), clock.now());

  const state = (u = "stu1") => requestState({ store, directory }, user(u, ["STUDENT"]), clock.now());

  it("is null on a class day, with a period still ahead, nothing open and an approver", async () => {
    expect(await blocker()).toBeNull();
  });

  it("lists every period of the class, flagging the ones that have already started", async () => {
    const { blocker: b, periods } = await state();
    expect(b).toBeNull();
    expect(periods).toHaveLength(8);
    expect(periods.map((p) => p.started)).toEqual([true, true, false, false, false, false, false, false]); // now = 10:30
    expect(periods[2]).toMatchObject({ period: 3, startTime: "10:40", endTime: "11:30", started: false });
    clock.at = ist(10, 40);
    expect((await state()).periods.map((p) => p.started)).toEqual([true, true, true, false, false, false, false, false]); // 10:40 = started
  });

  it("offers no periods while blocked", async () => {
    directory.data.classDay = false;
    expect((await state()).periods).toEqual([]);
  });

  it("says why, with a code, for each case - and the same case createPass refuses", async () => {
    directory.data.classDay = false;
    expect((await blocker())?.code).toBe("NO_CLASS_DAY");
    directory.data.classDay = true;

    clock.at = ist(15, 30); // the last period (15:30) has started: nothing is left to take a pass for
    expect((await blocker())?.code).toBe("AFTER_HOURS");
    clock.at = ist(10, 30);

    directory.data.periods = null;
    expect((await blocker())?.code).toBe("NO_TIMING");
    expect(await code(raise)).toBe("INVALID");
    directory.data.periods = undefined;

    expect((await blocker("nobody"))?.code).toBe("NOT_LINKED");

    const p = await raise();
    expect(await blocker()).toMatchObject({ code: "ALREADY_REQUESTED", passId: p.id });
    expect(await code(raise)).toBe("CONFLICT");
    await decide(deps, user("stu1", ["STUDENT"]), p.id, { action: "CANCEL" });
    expect(await blocker()).toBeNull(); // a cancelled pass frees the day
  });

  it("reports no approver when nobody can decide", async () => {
    directory.data.students = [student({ mentorUid: undefined })];
    directory.data.sections = {};
    directory.data.hods = {};
    expect((await blocker())?.code).toBe("NO_APPROVER");
  });
});

