import { describe, expect, it } from "vitest";
import { diffPayload } from "./audit";
import { editInputSchema, mergeEdit, touchesCoverage, touchesText, withDocuments } from "./editRules";
import { pastAttendanceNeedsChoice } from "./revokeCutoff";
import type { PermissionPayload } from "./types";

const base = {
  categoryId: "external-participation.hackathons", groupId: "external-participation", categoryLabel: "Hackathon", title: "SIH", description: "Finals",
  fromDate: "2026-11-10", toDate: "2026-11-12", periods: "ALL", coverageDates: ["2026-11-10", "2026-11-11", "2026-11-12"],
  students: [], studentUids: [], proof: [], late: false, noticeHours: 48,
} as unknown as PermissionPayload;

describe("editing a request", () => {
  it("tells coverage edits (dates / periods) from text edits", () => {
    expect(touchesCoverage(editInputSchema.parse({ periods: [1, 2] }))).toBe(true);
    expect(touchesCoverage(editInputSchema.parse({ title: "New" }))).toBe(false);
    expect(touchesText(editInputSchema.parse({ title: "New" }))).toBe(true);
    expect(touchesText(editInputSchema.parse({ remark: "typo" }))).toBe(false);
  });

  it("rejects a malformed date or period", () => {
    expect(() => editInputSchema.parse({ fromDate: "10/11/2026" })).toThrow();
    expect(() => editInputSchema.parse({ periods: [0] })).toThrow();
  });

  it("changes text without touching coverage", () => {
    const m = mergeEdit(base, editInputSchema.parse({ title: "SIH 2026", venue: "IIT" }), null);
    if ("error" in m) throw new Error(m.error);
    expect(m.payload).toMatchObject({ title: "SIH 2026", venue: "IIT", coverageDates: base.coverageDates, periods: "ALL" });
  });

  it("recomputes coverage for new dates and periods, per day", () => {
    const m = mergeEdit(base, editInputSchema.parse({ toDate: "2026-11-11", periods: [3, 4] }), ["2026-11-10", "2026-11-11"]);
    if ("error" in m) throw new Error(m.error);
    expect(m.payload).toMatchObject({ toDate: "2026-11-11", coverageDates: ["2026-11-10", "2026-11-11"], periods: [3, 4] });
    const day = mergeEdit(base, editInputSchema.parse({ periodsByDate: { "2026-11-10": [1], "2026-11-11": "ALL", "2026-11-12": [2] } }), base.coverageDates);
    if ("error" in day) throw new Error(day.error);
    expect(day.payload.periods).toBe("ALL");
    expect(day.payload.periodsByDate).toEqual({ "2026-11-10": [1], "2026-11-11": "ALL", "2026-11-12": [2] });
  });

  it("refuses an inverted range and a range with no class day", () => {
    expect(mergeEdit(base, editInputSchema.parse({ fromDate: "2026-11-20" }), ["2026-11-20"])).toEqual({ error: "The end date can't be before the start date" });
    expect(mergeEdit(base, editInputSchema.parse({ toDate: "2026-11-14" }), [])).toEqual({ error: "There are no class days between those dates" });
  });

  it("adds documents tagged with who added them, never twice, never removing the old", () => {
    const first = withDocuments([], [{ url: "https://x/a", name: "A" }], { uid: "stu", name: "S", onBehalf: false }, "t1");
    const next = withDocuments(first, [{ url: "https://x/a", name: "A again" }, { url: "https://x/b", name: "B" }], { uid: "hod", name: "H", onBehalf: true }, "t2");
    expect(next.map((f) => f.name)).toEqual(["A", "B"]);
    expect(next[1].uploadedBy).toEqual({ uid: "hod", name: "H", onBehalf: true });
  });
});

describe("audit diff", () => {
  it("lists only the fields that changed, with before and after", () => {
    const after = { ...base, title: "SIH 2026", periods: [1, 2] } as PermissionPayload;
    expect(diffPayload(base, after)).toEqual({ title: { from: "SIH", to: "SIH 2026" }, periods: { from: "ALL", to: [1, 2] } });
    expect(diffPayload(base, base)).toEqual({});
  });
});

describe("revoke needs the keep / remove choice only when days have passed", () => {
  it("is required once any covered day is today or earlier", () => {
    expect(pastAttendanceNeedsChoice({ coverageDates: ["2026-11-10", "2026-11-11"] }, "2026-11-10")).toBe(true);
    expect(pastAttendanceNeedsChoice({ coverageDates: ["2026-11-10", "2026-11-11"] }, "2026-11-09")).toBe(false);
  });
});
