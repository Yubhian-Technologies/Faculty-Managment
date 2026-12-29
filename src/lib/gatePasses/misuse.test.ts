import { beforeEach, describe, expect, it, vi } from "vitest";
import { GatePassError } from "./errors";
import { FixedClock, MemoryDirectory, MemoryGatePassStore, RecordingAudit, RecordingNotifier } from "./memoryStore";
import type { GatePassDeps } from "./ports";
import { toView } from "./queries";
import { blocksNewPass, isInUse, minutesOf, nowMinutes, wasUsed } from "./rules";
import { createPass, decide } from "./service";
import { sweepCollege } from "./sweep";
import type { ActingUser, GatePass, StudentView } from "./types";

// Plays random days - a student asking, withdrawing and asking again, approvers deciding, the Office changing the record,
// the clean-up running, time passing - and checks after every step what must hold whatever the order. Seeded, so a failure repeats.

const C = "college1", DAYS = 150, STEPS = 40;
const ist = (minutes: number) => new Date(Date.UTC(2026, 11, 7, 0, minutes) - 330 * 60_000);
const student: StudentView = { id: "s1", uid: "stu1", name: "A Student", rollNumber: "R1", department: "CSE", year: 2, section: "A", status: "REGULAR", hosteller: false, mentorUid: "mentor1" };
const user = (uid: string, roles: string[]): ActingUser => ({ uid, name: uid, collegeId: C, roles });
const PEOPLE = [user("stu1", ["STUDENT"]), user("stu2", ["STUDENT"]), user("mentor1", ["PANEL_MEMBER"]), user("inch1", ["PANEL_MEMBER"]), user("hod1", ["HOD"]), user("stranger", ["PANEL_MEMBER"])];
const ACTIONS = ["APPROVE", "REJECT", "CANCEL", "REVOKE"] as const;
const random = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 0x100000000; };

beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => {}); });

describe("whatever order things happen in", () => {
  it("a student can never give themselves a pass, hold two, end up unlocked for a period they were out, or rewrite a used pass", async () => {
    let approvals = 0, midway = 0;
    for (let day = 0; day < DAYS; day++) {
      const next = random(day + 1), pick = <T>(list: readonly T[]) => list[Math.floor(next() * list.length)];
      const store = new MemoryGatePassStore();
      const directory = new MemoryDirectory({ students: [student, { ...student, id: "s2", uid: "stu2" }], sections: { CSE: { department: "CSE", inchargeUid: "inch1" } }, hods: { CSE: ["hod1"] } });
      let minutes = 8 * 60;
      const clock = new FixedClock(ist(minutes));
      const deps: GatePassDeps = { store, directory, notifier: new RecordingNotifier(), audit: new RecordingAudit(), clock };
      const usedOnce = new Set<string>();
      for (let step = 0; step < STEPS; step++) {
        minutes += Math.floor(next() * 25);
        clock.at = ist(minutes);
        const before = new Map([...store.passes.values()].map((p) => [p.id, structuredClone(p)]));
        const who = pick(PEOPLE);
        const target = pick([...store.passes.values()]);
        const action = pick(ACTIONS);
        let acted: GatePass | null = null;
        try {
          const move = next();
          if (move < 0.35 || !target) {
            const first = 1 + Math.floor(next() * 8);
            await createPass(deps, pick(PEOPLE), { reason: "Going home", periods: Array.from({ length: 1 + Math.floor(next() * 4) }, (_, i) => first + i), graceMinutes: pick([0, 0, 15, 60]) });
          } else if (move < 0.9) acted = await decide(deps, who, target.id, { action, remark: "Any reason", ...(next() < 0.3 ? { graceMinutes: 10 } : {}) });
          else if (move < 0.95) await sweepCollege(deps, C);
          else { directory.data.students![0] = { ...student, hosteller: next() < 0.3 }; await sweepCollege(deps, C); }
        } catch (err) {
          expect(err, String(err)).toBeInstanceOf(GatePassError); // refused in words, never a crash
        }

        if (acted && action !== "CANCEL") expect(["mentor1", "inch1", "hod1"]).toContain(who.uid);
        if (acted && action === "CANCEL") expect(who.uid).toBe(target.studentUid);
        if (acted && action === "APPROVE") approvals += 1;
        const now = clock.at;
        const open = [...store.passes.values()].filter((p) => blocksNewPass(p, now));
        for (const uid of ["stu1", "stu2"]) expect(open.filter((p) => p.studentUid === uid).length).toBeLessThanOrEqual(1);
        for (const p of store.passes.values()) {
          const was = before.get(p.id);
          const lock = store.attendanceLocks.get(p.id) ?? [];
          const all = p.periods!.map((x) => x.period);
          if (toView(p, now).isValidNow) expect(p.status).toBe("APPROVED");
          if (p.passNumber) expect(p.history.some((h) => h.action === "APPROVE" && h.actorUid !== p.studentUid)).toBe(true);
          // Every period of an approved pass is locked; once ended, exactly the ones that had started stay locked.
          if (p.status === "APPROVED") expect(lock).toEqual(all);
          else if (was?.status === "APPROVED") {
            expect(lock).toEqual(p.periods!.filter((x) => minutesOf(x.startTime) <= nowMinutes(now)).map((x) => x.period));
            if (lock.length) midway += 1;
          }
          if (!p.passNumber) expect(lock).toEqual([]);
          // A finished pass never changes again.
          if (was && !["PENDING", "APPROVED"].includes(was.status)) expect(p).toEqual(was);
          if (was?.status === "APPROVED" && toView(was, now).isExpired) expect(p.status).toBe("APPROVED");
          // Once it could have been used it always counts as used.
          if (isInUse(p, now)) usedOnce.add(p.id);
          if (usedOnce.has(p.id)) expect(wasUsed(p)).toBe(true);
        }
      }
    }
    expect(approvals).toBeGreaterThan(50); // the random days really exercised it
    expect(midway).toBeGreaterThan(5);
  });

  it("only the student's own login can ask, whatever extra the request carries", async () => {
    const store = new MemoryGatePassStore();
    const directory = new MemoryDirectory({ students: [student, { ...student, id: "s2", uid: "stu2" }], hods: { CSE: ["hod1"] } });
    const deps: GatePassDeps = { store, directory, notifier: new RecordingNotifier(), audit: new RecordingAudit(), clock: new FixedClock(ist(500)) };
    const forged = { reason: "Going home", periods: [3], status: "APPROVED", passNumber: "GP-1", studentUid: "stu2", studentId: "s2", studentName: "Else", photoUrl: "https://x", passDate: "2026-12-08", approverUids: ["stu1"], usedThisMonth: 0 };
    const p = await createPass(deps, PEOPLE[0], forged);
    expect(p).toMatchObject({ status: "PENDING", studentUid: "stu1", studentId: "s1", studentName: "A Student", passDate: "2026-12-07" });
    expect(p).not.toHaveProperty("passNumber");
    expect(p).not.toHaveProperty("photoUrl");
    expect(p.approverUids).toEqual(["mentor1"]);
  });
});
