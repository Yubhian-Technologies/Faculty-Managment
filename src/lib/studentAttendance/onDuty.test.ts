import { describe, expect, it } from "vitest";
import { applyOnDutyToEntries, coverOf, coversPeriod, eventSourceId, isLockSource, gatePassSourceId, isGatePassSource, liftStaleGatePassLocks, mergeMarkUpdates, presentCountOf, releaseEntry } from "./onDuty";
import type { StudentAttendanceEntry } from "@/types";

const e = (studentId: string, status: StudentAttendanceEntry["status"], extra: Partial<StudentAttendanceEntry> = {}): StudentAttendanceEntry =>
  ({ studentId, rollNumber: studentId.toUpperCase(), name: studentId, status, ...extra });

describe("coversPeriod", () => {
  it("is true for an ALL source or a listed period, false otherwise", () => {
    expect(coversPeriod({ s1: "ALL" }, 4)).toBe(true);
    expect(coversPeriod({ s1: [2, 3] }, 3)).toBe(true);
    expect(coversPeriod({ s1: [2, 3] }, 4)).toBe(false);
    expect(coversPeriod({}, 1)).toBe(false);
    expect(coversPeriod(undefined, 1)).toBe(false);
  });
  it("unions several sources, so one ending doesn't uncover what another covers", () => {
    expect(coversPeriod({ a: [1], b: [5] }, 5)).toBe(true);
  });
  it("a session with no period number is covered only by an ALL source", () => {
    expect(coversPeriod({ a: [1] }, undefined)).toBe(false);
    expect(coversPeriod({ a: "ALL" }, undefined)).toBe(true);
  });
});

describe("applyOnDutyToEntries", () => {
  const day = { byStudent: { a: { s1: "ALL" as const }, b: { s1: [2] }, c: {} } };
  it("marks covered students ON_DUTY and remembers what they held", () => {
    const out = applyOnDutyToEntries([e("a", null), e("b", "ABSENT"), e("c", "PRESENT"), e("d", "PRESENT")], day, 2);
    expect(out.map((x) => [x.studentId, x.status, x.previousStatus])).toEqual([
      ["a", "ON_DUTY", null], ["b", "ON_DUTY", "ABSENT"], ["c", "PRESENT", undefined], ["d", "PRESENT", undefined],
    ]);
  });
  it("leaves a student alone in a period their coverage doesn't include", () => {
    expect(applyOnDutyToEntries([e("b", "PRESENT")], day, 3)[0].status).toBe("PRESENT");
  });
  it("is idempotent and does not overwrite the remembered mark", () => {
    const once = applyOnDutyToEntries([e("b", "ABSENT")], day, 2);
    const twice = applyOnDutyToEntries(once, day, 2);
    expect(twice[0]).toEqual(once[0]);
    expect(twice[0].previousStatus).toBe("ABSENT");
  });
  it("returns the same array when nobody is on duty", () => {
    const list = [e("a", null)];
    expect(applyOnDutyToEntries(list, null, 1)).toBe(list);
  });
});

describe("releaseEntry", () => {
  it("restores the previous mark", () => {
    expect(releaseEntry(e("a", "ON_DUTY", { previousStatus: "PRESENT" }), true)).toMatchObject({ status: "PRESENT" });
    expect(releaseEntry(e("a", "ON_DUTY", { previousStatus: "ABSENT" }), false)).toMatchObject({ status: "ABSENT" });
  });
  it("an entry that was never marked goes back to unmarked in a draft, but to ABSENT once submitted", () => {
    expect(releaseEntry(e("a", "ON_DUTY", { previousStatus: null }), false).status).toBeNull();
    expect(releaseEntry(e("a", "ON_DUTY", { previousStatus: null }), true).status).toBe("ABSENT");
    expect(releaseEntry(e("a", "ON_DUTY"), true).status).toBe("ABSENT");
  });
  it("drops the bookkeeping field and ignores entries that aren't on duty", () => {
    expect("previousStatus" in releaseEntry(e("a", "ON_DUTY", { previousStatus: "PRESENT" }), true)).toBe(false);
    const plain = e("a", "PRESENT");
    expect(releaseEntry(plain, true)).toBe(plain);
  });
});

describe("presentCountOf", () => {
  it("counts only PRESENT (on-duty is not present)", () => {
    expect(presentCountOf([e("a", "PRESENT"), e("b", "ON_DUTY"), e("c", "ABSENT"), e("d", null)])).toBe(1);
  });
});

// A Day Scholar gate pass is one more source, "gatepass:{id}". It does not make a student ON_DUTY (which would leave the
// period out of their percentage): it locks the entry ABSENT, so it counts as a missed class but can't be marked present.
describe("gate pass lock", () => {
  const gp = gatePassSourceId("p1");
  const day = { byStudent: { a: { [gp]: [3, 4] }, b: { [gp]: [3], "permission:x": [3] }, c: { "permission:y": "ALL" as const } } };
  const locked = (status: StudentAttendanceEntry["status"], previousStatus: StudentAttendanceEntry["previousStatus"]) => ({ status, locked: "GATE_PASS", previousStatus });

  describe("liftStaleGatePassLocks (the pass was revoked after the sheet was opened)", () => {
    const entry = (studentId: string, status: StudentAttendanceEntry["status"], extra: Partial<StudentAttendanceEntry> = {}): StudentAttendanceEntry =>
      ({ studentId, rollNumber: studentId, name: studentId, status, ...extra });
    // revoked during period 3: the pass now covers only period 3
    const afterRevoke = { byStudent: { a: { [gp]: [3] } } };

    it("frees the period no pass covers any more, back to unmarked in a draft", () => {
      const out = liftStaleGatePassLocks([entry("a", "ABSENT", { locked: "GATE_PASS", previousStatus: null })], afterRevoke, 4, false);
      expect(out).toEqual([entry("a", null)]);
    });

    it("restores the mark it held before the lock, and leaves ABSENT in a submitted sheet that never had one", () => {
      expect(liftStaleGatePassLocks([entry("a", "ABSENT", { locked: "GATE_PASS", previousStatus: "PRESENT" })], afterRevoke, 4, true)?.[0].status).toBe("PRESENT");
      expect(liftStaleGatePassLocks([entry("a", "ABSENT", { locked: "GATE_PASS", previousStatus: null })], afterRevoke, 4, true)?.[0]).toEqual(entry("a", "ABSENT"));
    });

    it("keeps the period the pass still covers locked, and says nothing changed", () => {
      expect(liftStaleGatePassLocks([entry("a", "ABSENT", { locked: "GATE_PASS" })], afterRevoke, 3, false)).toBeNull();
    });

    it("never touches an ordinary mark, and an official duty keeps its period", () => {
      expect(liftStaleGatePassLocks([entry("a", "ABSENT")], afterRevoke, 4, false)).toBeNull();
      const withDuty = { byStudent: { a: { "permission:x": [4] } } };
      expect(liftStaleGatePassLocks([entry("a", "ABSENT", { locked: "GATE_PASS" })], withDuty, 4, false)).toBeNull();
    });

    it("limits itself to one student when asked", () => {
      const out = liftStaleGatePassLocks([entry("a", "ABSENT", { locked: "GATE_PASS" }), entry("b", "ABSENT", { locked: "GATE_PASS" })], null, 4, false, "a");
      expect(out?.[0].locked).toBeUndefined();
      expect(out?.[1].locked).toBe("GATE_PASS");
    });
  });

  it("recognises its own sources", () => {
    expect(isGatePassSource(gp)).toBe(true);
    expect(isGatePassSource("permission:x")).toBe(false);
  });

  it("says what covers a period: an official duty outranks a gate pass, a gate pass alone is its own answer", () => {
    expect(coverOf({ [gp]: [3] }, 3)).toBe("GATE_PASS");
    expect(coverOf({ [gp]: [3] }, 5)).toBeNull();
    expect(coverOf({ [gp]: [3], "permission:x": [3] }, 3)).toBe("ON_DUTY");
    expect(coverOf({ "permission:x": "ALL" }, 3)).toBe("ON_DUTY");
    expect(coverOf(undefined, 3)).toBeNull();
  });

  it("locks the entry ABSENT in a covered period, remembering what it held, and leaves other periods alone", () => {
    const out = applyOnDutyToEntries([e("a", null), e("x", "PRESENT")], day, 3);
    expect(out[0]).toMatchObject(locked("ABSENT", null));
    expect(out[1]).toEqual(e("x", "PRESENT"));
    expect(applyOnDutyToEntries([e("a", "PRESENT")], day, 5)[0].status).toBe("PRESENT"); // period 5 isn't on the pass
    expect(applyOnDutyToEntries([e("a", "PRESENT")], day, 4)[0]).toMatchObject(locked("ABSENT", "PRESENT"));
  });

  it("is idempotent and keeps the first remembered mark", () => {
    const once = applyOnDutyToEntries([e("a", "PRESENT")], day, 3);
    const twice = applyOnDutyToEntries(once, day, 3);
    expect(twice[0]).toEqual(once[0]);
    expect(twice[0].previousStatus).toBe("PRESENT");
    // A draft reconcile rebuilds the entry from the stored status but keeps previousStatus: the lock must come back with it.
    const rebuilt = applyOnDutyToEntries([e("a", "ABSENT", { previousStatus: "PRESENT" })], day, 3);
    expect(rebuilt[0]).toMatchObject(locked("ABSENT", "PRESENT"));
  });

  it("makes a student who also has an approved permission ON_DUTY, not ABSENT (and keeps what the lock remembered)", () => {
    expect(applyOnDutyToEntries([e("b", null)], day, 3)[0]).toMatchObject({ status: "ON_DUTY", previousStatus: null });
    const lockedFirst = applyOnDutyToEntries([e("b", "PRESENT")], { byStudent: { b: { [gp]: [3] } } }, 3);
    const then = applyOnDutyToEntries(lockedFirst, day, 3);
    expect(then[0]).toMatchObject({ status: "ON_DUTY", previousStatus: "PRESENT" });
    expect("locked" in then[0]).toBe(false);
  });

  it("counts as absent: it is not present, and not on duty", () => {
    const out = applyOnDutyToEntries([e("a", null)], day, 3);
    expect(presentCountOf(out)).toBe(0);
    expect(out[0].status).toBe("ABSENT");
  });

  it("is refused a change by faculty and by the Office, either way, with the bookkeeping intact", () => {
    const [l] = applyOnDutyToEntries([e("a", "PRESENT")], day, 3);
    for (const status of ["PRESENT", "ABSENT", null] as const) {
      const [after] = mergeMarkUpdates([l, e("z", null)], new Map([["a", status]]));
      expect(after).toBe(l);
    }
    expect(mergeMarkUpdates([l, e("z", null)], new Map([["z", "PRESENT" as const]]))[1].status).toBe("PRESENT"); // everyone else still markable
  });

  it("a permission ending while a gate pass still covers the period leaves a locked ABSENT, not a released mark", () => {
    // covered by the gate pass only now (the permission source is gone from the day document)
    expect(coverOf({ [gp]: [3] }, 3)).toBe("GATE_PASS");
    expect(coverOf({ "permission:x": [3] }, 3)).toBe("ON_DUTY");
  });
});

describe("mergeMarkUpdates (ON_DUTY is locked)", () => {
  const entries = [e("a", "ON_DUTY", { previousStatus: "ABSENT" }), e("b", null), e("c", "PRESENT"), e("d", "ABSENT")];
  it("changes the students it is told to, except anyone on duty", () => {
    const out = mergeMarkUpdates(entries, new Map([["a", "PRESENT" as const], ["b", "PRESENT" as const], ["c", null]]));
    expect(out.map((x) => x.status)).toEqual(["ON_DUTY", "PRESENT", null, "ABSENT"]);
    expect(out[0]).toBe(entries[0]); // the locked entry is returned untouched, bookkeeping intact
  });
  it("cannot clear or flip an on-duty mark either way", () => {
    for (const status of ["PRESENT", "ABSENT", null] as const) {
      expect(mergeMarkUpdates(entries, new Map([["a", status]]))[0].status).toBe("ON_DUTY");
    }
  });
  it("leaves unmentioned students alone", () => {
    expect(mergeMarkUpdates(entries, new Map()).map((x) => x.status)).toEqual(["ON_DUTY", null, "PRESENT", "ABSENT"]);
  });
});

describe("present: coverage (proof-after-event)", () => {
  const day = { byStudent: { a: { "present:permission:p1": [2] } } };

  it("marks covered periods PRESENT and updates presentCount, while ON_DUTY still outranks it", () => {
    expect(coverOf(day.byStudent.a, 2)).toBe("PRESENT");
    expect(coverOf({ "present:permission:p1": [2], "permission:p2": [2] }, 2)).toBe("ON_DUTY");
    const out = applyOnDutyToEntries([e("a", "ABSENT"), e("b", "ABSENT")], day, 2);
    expect(out[0]).toMatchObject({ status: "PRESENT", previousStatus: "ABSENT" });
    expect(out[1].status).toBe("ABSENT");
    expect(presentCountOf(out)).toBe(1);
  });

  it("lifts a gate pass lock when present: covers the period", () => {
    const locked = applyOnDutyToEntries([e("a", "ABSENT")], { byStudent: { a: { "gatepass:g1": [2] } } }, 2);
    expect(locked[0].locked).toBe("GATE_PASS");
    const out = applyOnDutyToEntries(locked, day, 2);
    expect(out[0].status).toBe("PRESENT");
    expect("locked" in out[0]).toBe(false);
  });
});

describe("event permission (a registered college-event student)", () => {
  const day = { byStudent: { s1: { [eventSourceId("e1", false)]: [2, 3] }, s2: { [eventSourceId("e1", true)]: [2] } }, labels: { e1: "Abhinava" } };
  const entry = (studentId: string) => ({ studentId, rollNumber: "", name: "", status: "PRESENT" as const });
  it("holds the covered periods absent until the event marks the student present", () => {
    const held = applyOnDutyToEntries([entry("s1")], day, 2)[0];
    expect(held).toMatchObject({ status: "ABSENT", locked: "EVENT", lockLabel: "Abhinava", previousStatus: "PRESENT" });
    expect(applyOnDutyToEntries([entry("s1")], day, 1)[0].locked).toBeUndefined();
  });
  it("counts the period as attended once the event attendance says present", () => {
    expect(coverOf(day.byStudent.s2, 2)).toBe("EVENT_PRESENT");
    expect(applyOnDutyToEntries([entry("s2")], day, 2)[0]).toMatchObject({ status: "PRESENT", locked: "EVENT" });
  });
  it("is a lock only, never an official On Duty reason", () => {
    expect(isLockSource(eventSourceId("e1", false))).toBe(true);
  });
});
