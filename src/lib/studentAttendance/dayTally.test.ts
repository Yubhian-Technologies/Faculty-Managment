import { describe, expect, it } from "vitest";
import { indexSessions, tallyStudentBySubject } from "./counting";
import { sessionContribution, sessionTallyDelta, tallySectionKey, tallyStartFor, type TallySession } from "./dayTally";
import { FakeFirestore } from "@/lib/testing/fakeFirestore.testutil";

const session = (over: Partial<TallySession>, marks: Record<string, string | null>): TallySession => ({
  status: "SUBMITTED",
  date: "2026-10-05",
  sectionId: "sec1",
  subjectId: "maths",
  entries: Object.entries(marks).map(([studentId, status]) => ({ studentId, status })),
  ...over,
});

describe("sessionContribution", () => {
  it("counts only SUBMITTED sessions", () => {
    expect(sessionContribution(session({ status: "DRAFT" }, { s1: "PRESENT" })).size).toBe(0);
    expect(sessionContribution(null).size).toBe(0);
  });

  it("matches counting.ts for every student (parity with the live report)", () => {
    const sessions = [
      session({ subjectId: "maths" }, { s1: "PRESENT", s2: "ABSENT", s3: "ON_DUTY", s4: null }),
      session({ subjectId: "maths" }, { s1: "ABSENT", s2: "ABSENT" }),
      session({ subjectId: "phy" }, { s1: "PRESENT", s3: "PRESENT" }),
    ];
    const idx = indexSessions(sessions);
    for (const id of ["s1", "s2", "s3", "s4", "s9"]) {
      const live = tallyStudentBySubject(idx, id);
      const viaTally = new Map<string, [number, number]>();
      for (const s of sessions) {
        const c = sessionContribution(s).get(id);
        if (!c) continue;
        const cur = viaTally.get(s.subjectId) ?? [0, 0];
        viaTally.set(s.subjectId, [cur[0] + c[0], cur[1] + c[1]]);
      }
      expect(new Map([...viaTally].map(([k, [h, a]]) => [k, { held: h, attended: a }]))).toEqual(live);
    }
  });
});

describe("sessionTallyDelta", () => {
  it("a draft that is submitted adds the whole session", () => {
    const after = session({}, { s1: "PRESENT", s2: "ABSENT", s3: "ON_DUTY" });
    const d = sessionTallyDelta({ ...after, status: "DRAFT" }, after);
    expect(d.get("s1")).toEqual([1, 1]);
    expect(d.get("s2")).toEqual([1, 0]);
    expect(d.get("s3")).toEqual([1, 1]); // on duty is held and attended
  });

  it("a correction only moves the changed student", () => {
    const before = session({}, { s1: "ABSENT", s2: "PRESENT" });
    const after = session({}, { s1: "PRESENT", s2: "PRESENT" });
    const d = sessionTallyDelta(before, after);
    expect([...d.keys()]).toEqual(["s1"]);
    expect(d.get("s1")).toEqual([0, 1]);
  });

  it("releasing an on-duty student on a submitted session takes back the attended mark if now absent", () => {
    const before = session({}, { s1: "ON_DUTY" });
    expect(sessionTallyDelta(before, session({}, { s1: "ABSENT" })).get("s1")).toEqual([0, -1]);
    expect(sessionTallyDelta(before, session({}, { s1: "PRESENT" })).has("s1")).toBe(false); // Present = On Duty for counting
  });

  it("applying on-duty to a submitted session changes nothing for a Present, and adds the attended mark for an Absent", () => {
    expect(sessionTallyDelta(session({}, { s1: "PRESENT" }), session({}, { s1: "ON_DUTY" })).has("s1")).toBe(false);
    expect(sessionTallyDelta(session({}, { s1: "ABSENT" }), session({}, { s1: "ON_DUTY" })).get("s1")).toEqual([0, 1]);
  });

  it("no change, no delta", () => {
    const s = session({}, { s1: "PRESENT" });
    expect(sessionTallyDelta(s, s).size).toBe(0);
  });
});

describe("tallySectionKey", () => {
  it("prefers the section id, falls back to name + year for legacy sessions", () => {
    expect(tallySectionKey({ sectionId: "abc", sectionName: "A", year: 2 })).toBe("abc");
    expect(tallySectionKey({ sectionName: "A", year: 2 })).toBe("n_A_2");
  });
});

describe("tallyStartFor (a range that starts before the backfilled date)", () => {
  const ready = { "colleges/c1/settings/attendanceTally": { readyFrom: "2026-08-24" } };
  const asDb = (f: FakeFirestore) => f as unknown as Parameters<typeof tallyStartFor>[0];

  it("a range starting on or after readyFrom is used as it is", async () => {
    const db = new FakeFirestore({ ...ready });
    expect(await tallyStartFor(asDb(db), "c1", "2026-09-01")).toBe("2026-09-01");
  });

  it("an earlier start moves up to readyFrom when no session exists before it (the dashboard's whole-year range)", async () => {
    const db = new FakeFirestore({ ...ready, "colleges/c2/settings/attendanceTally": { readyFrom: "2026-08-24" }, "colleges/c2/studentAttendance/a": { date: "2026-08-24" } });
    expect(await tallyStartFor(asDb(db), "c2", "2026-04-01")).toBe("2026-08-24");
  });

  it("an earlier start is NOT answered from the tally when a session exists before readyFrom", async () => {
    const db = new FakeFirestore({ "colleges/c3/settings/attendanceTally": { readyFrom: "2026-08-24" }, "colleges/c3/studentAttendance/old": { date: "2026-06-10" } });
    expect(await tallyStartFor(asDb(db), "c3", "2026-04-01")).toBeNull();
  });

  it("no readyFrom at all = the tally can't answer", async () => {
    const db = new FakeFirestore({});
    expect(await tallyStartFor(asDb(db), "c4", "2026-09-01")).toBeNull();
  });
});
