import { beforeEach, describe, expect, it, vi } from "vitest";

const expired: string[][] = [];
vi.mock("@/lib/cache/sharedCache", () => ({ expireSharedTags: (tags: string[]) => { expired.push(tags); } }));

import { indexSessions, tallyStudent } from "./counting";
import { attendanceHistoryTag, combineTally, expireAttendanceHistory, historyCacheKey, historyTallies } from "./overviewHistory";

// Mulberry32: a seeded generator so a failure can be reproduced.
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

const TODAY = "2026-12-15";
const dates = (from: string, to: string) => { const out: string[] = []; for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d = new Date(d.getTime() + 86_400_000)) out.push(d.toISOString().slice(0, 10)); return out; };

function makeData(seed: number, studentCount: number, sessionCount: number) {
  const r = rng(seed);
  const days = dates("2026-08-24", TODAY);
  const students = Array.from({ length: studentCount }, (_, i) => ({
    id: `s${i}`,
    // Some joined late (their earlier days must not count), some have no joining date at all.
    joinedOn: r() < 0.3 ? days[Math.floor(r() * days.length)] : undefined,
  }));
  const marks = ["PRESENT", "ABSENT", "ON_DUTY", null] as const;
  const sessions = Array.from({ length: sessionCount }, (_, i) => {
    // Several sessions on the same day / period are legal (labs, shared classes): nothing is collapsed.
    const date = days[Math.floor(r() * days.length)];
    // A random subset of the students is on this session's roster; students outside it are never counted.
    const entries = students.filter(() => r() < 0.85).map((s) => ({ studentId: s.id, status: marks[Math.floor(r() * marks.length)] as string | null }));
    return { subjectId: `sub${Math.floor(r() * 5)}`, date, status: "SUBMITTED", entries, id: `x${i}` };
  });
  return { students, sessions };
}

describe("history + today equals the single pass (exact parity)", () => {
  it("matches for every student, for randomised sessions, joining dates and marks", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const { students, sessions } = makeData(seed, 1 + (seed % 25), seed * 4);
      // The old code: one pass over everything up to and including today.
      const all = indexSessions(sessions);
      // The new code: history (before today, cached) + today (fresh).
      const history = historyTallies(sessions.filter((s) => s.date < TODAY), students);
      const todayIdx = indexSessions(sessions.filter((s) => s.date === TODAY));
      for (const st of students) {
        const old = tallyStudent(all, st.id, st.joinedOn);
        const now = combineTally(history, tallyStudent(todayIdx, st.id, st.joinedOn), st.id);
        expect(now, `seed ${seed} student ${st.id}`).toEqual(old);
      }
    }
  });

  it("matches at the today boundary: a session dated today is only in the fresh part, one dated yesterday only in history", () => {
    const sessions = [
      { subjectId: "a", date: "2026-12-14", entries: [{ studentId: "s", status: "PRESENT" }] },
      { subjectId: "a", date: TODAY, entries: [{ studentId: "s", status: "ABSENT" }] },
    ];
    const history = historyTallies(sessions.filter((s) => s.date < TODAY), [{ id: "s" }]);
    expect(history).toEqual({ s: [1, 1] });
    const todayOnly = tallyStudent(indexSessions(sessions.filter((s) => s.date === TODAY)), "s");
    expect(combineTally(history, todayOnly, "s")).toEqual({ held: 2, attended: 1 });
    expect(tallyStudent(indexSessions(sessions), "s")).toEqual({ held: 2, attended: 1 });
  });

  it("covers empty sections, students with no sessions, on-duty-only and joining-date-only students", () => {
    expect(historyTallies([], [{ id: "a" }, { id: "b" }])).toEqual({});
    expect(combineTally({}, { held: 0, attended: 0 }, "a")).toEqual({ held: 0, attended: 0 });
    const sessions = [{ subjectId: "x", date: "2026-09-01", entries: [{ studentId: "od", status: "ON_DUTY" }, { studentId: "late", status: "PRESENT" }] }];
    // On duty is held and attended; "late" joined after the session day, so it does not count for them.
    expect(historyTallies(sessions, [{ id: "od" }, { id: "late", joinedOn: "2026-09-10" }, { id: "none" }])).toEqual({ od: [1, 1] });
    expect(historyTallies(sessions, [{ id: "late" }])).toEqual({ late: [1, 1] });
  });
});

describe("history expiry", () => {
  beforeEach(() => { expired.length = 0; });
  const now = new Date("2026-12-15T05:00:00Z"); // 10:30 IST, 15/12/2026

  it("expires the college's history when a counted change is dated before today", () => {
    expireAttendanceHistory("c1", ["2026-12-14"], now);
    expect(expired).toEqual([[attendanceHistoryTag("c1")]]);
  });
  it("does nothing for a change dated today, in the future, or with no date (live marking never empties the cache)", () => {
    expireAttendanceHistory("c1", ["2026-12-15", "2026-12-16", undefined, null, ""], now);
    expect(expired).toEqual([]);
  });
  it("expires once when several dates are given", () => {
    expireAttendanceHistory("c1", ["2026-12-10", "2026-12-11", "2026-12-12"], now);
    expect(expired).toHaveLength(1);
  });
  it("uses the IST calendar day, not UTC (23:30 UTC on 14/12 is already 15/12 in India)", () => {
    expireAttendanceHistory("c1", ["2026-12-14"], new Date("2026-12-14T19:00:00Z"));
    expect(expired).toHaveLength(1);
    expired.length = 0;
    expireAttendanceHistory("c1", ["2026-12-15"], new Date("2026-12-14T19:00:00Z"));
    expect(expired).toEqual([]);
  });
});

describe("history cache key", () => {
  const base = { collegeId: "c1", sectionId: "sec", from: "2026-08-24", today: TODAY, semester: 1, academicYear: "2026-27", students: [{ id: "a", joinedOn: "2026-08-24" }, { id: "b" }] };
  it("is stable for the same inputs, whatever the student order", () => {
    expect(historyCacheKey(base)).toBe(historyCacheKey({ ...base, students: [...base.students].reverse() }));
  });
  it.each([
    ["another section", { sectionId: "other" }],
    ["another day (rolls over at midnight)", { today: "2026-12-16" }],
    ["another semester start", { from: "2026-09-01" }],
    ["another semester", { semester: 2 }],
    ["another academic year", { academicYear: "2027-28" }],
    ["a different roster", { students: [{ id: "a", joinedOn: "2026-08-24" }] }],
    ["a corrected joining date", { students: [{ id: "a", joinedOn: "2026-09-02" }, { id: "b" }] }],
    ["another college", { collegeId: "c2" }],
  ])("changes for %s", (_name, patch) => {
    expect(historyCacheKey({ ...base, ...patch })).not.toBe(historyCacheKey(base));
  });
});
