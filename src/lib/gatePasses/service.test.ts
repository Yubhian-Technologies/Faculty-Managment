import { beforeEach, describe, expect, it, vi } from "vitest";
import { GatePassError } from "./errors";
import { FixedClock, MemoryDirectory, MemoryGatePassStore, RecordingAudit, RecordingNotifier } from "./memoryStore";
import type { GatePassDeps } from "./ports";
import { canRaisePass, getPass, listForDepartment, listInbox, listMine, requestBlocker, toView } from "./queries";
import { createPass, decide } from "./service";
import type { ActingUser, StudentView } from "./types";

// 2026-12-07 at the given IST time
const ist = (h: number, m: number) => new Date(Date.UTC(2026, 11, 7, h, m) - 330 * 60_000);
const C = "college1";

const student = (over: Partial<StudentView> = {}): StudentView => ({
  id: "s1", uid: "stu1", name: "A Student", rollNumber: "R1", department: "CSE", year: 2, section: "A", status: "REGULAR", mentorUid: "mentor1", ...over,
});
const user = (uid: string, roles: string[] = ["PANEL_MEMBER"]): ActingUser => ({ uid, name: `Name ${uid}`, collegeId: C, roles });
const body = { reason: "Family emergency", fromTime: "10:30", toTime: "13:00" };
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

  it("refuses a day that is not a class day and a bad window", async () => {
    directory.data.classDay = false;
    expect(await code(raise)).toBe("INVALID");
    directory.data.classDay = true;
    expect(await code(() => createPass(deps, user("stu1", ["STUDENT"]), { ...body, fromTime: "13:00", toTime: "12:00" }))).toBe("INVALID");
    expect(await code(() => createPass(deps, user("stu1", ["STUDENT"]), { reason: "x", fromTime: "10:30", toTime: "13:00" }))).toBe("INVALID");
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

  it("refuses to approve or reject once the window has passed (cancel and revoke stay open)", async () => {
    const p = await raise();
    clock.at = ist(13, 1);
    expect(await code(() => decide(deps, user("mentor1"), p.id, { action: "APPROVE" }))).toBe("EXPIRED");
    expect(await code(() => decide(deps, user("mentor1"), p.id, { action: "REJECT", remark: "Too late" }))).toBe("EXPIRED");
    expect(await code(() => decide(deps, user("stu1", ["STUDENT"]), p.id, { action: "CANCEL" }))).toBeNull();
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
  });

  it("gives an HOD the department's recent passes of every status, and refuses anyone else", async () => {
    const p = await raise();
    await decide(deps, user("mentor1"), p.id, { action: "REJECT", remark: "Exam today" });
    expect((await listForDepartment({ store, directory }, user("hod1", ["HOD"]), clock.now())).length).toBe(1);
    expect(await code(() => listForDepartment({ store, directory }, user("mentor1"), clock.now()))).toBe("FORBIDDEN");
  });
});

describe("review fixes", () => {
  it("refuses a window that ends after the college end time", async () => {
    directory.data.endTime = "16:30";
    expect(await code(() => createPass(deps, user("stu1", ["STUDENT"]), { ...body, toTime: "16:31" }))).toBe("INVALID");
    expect((await createPass(deps, user("stu1", ["STUDENT"]), { ...body, toTime: "16:30" })).status).toBe("PENDING");
  });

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

  it("is null on a class day, inside college hours, with nothing open and an approver", async () => {
    directory.data.endTime = "16:30";
    expect(await blocker()).toBeNull();
  });

  it("says why, with a code, for each case - and the same case createPass refuses", async () => {
    directory.data.classDay = false;
    expect((await blocker())?.code).toBe("NO_CLASS_DAY");
    directory.data.classDay = true;

    directory.data.endTime = "10:30"; // closing time reached
    expect((await blocker())?.code).toBe("AFTER_HOURS");
    directory.data.endTime = "16:30";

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

