import { describe, expect, it } from "vitest";
import { countSessions } from "../../../scripts/lib/tallyCount.mjs";
import { sessionContribution, type TallySession } from "./dayTally";

// `attendance-tally.mjs check` must count a session exactly as the tally does, or it reports differences that are not there.
describe("tally check counting", () => {
  it("matches the tally for every mark, On Duty included", () => {
    const sessions: TallySession[] = ["PRESENT", "ON_DUTY", "ABSENT", null].map((status) => ({
      status: "SUBMITTED", date: "2026-12-14", subjectId: "m1", entries: [{ studentId: "s1", status }],
    }));
    const tally = sessions.reduce((t, s) => { const [h, a] = sessionContribution(s).get("s1")!; return { h: t.h + h, a: t.a + a }; }, { h: 0, a: 0 });
    expect(countSessions(sessions, "s1").get("m1")).toEqual(tally);
    expect(tally).toEqual({ h: 4, a: 2 });
  });
});
