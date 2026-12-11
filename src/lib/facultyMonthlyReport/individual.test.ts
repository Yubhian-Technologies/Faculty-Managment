import { describe, expect, it } from "vitest";
import { buildDays, classTags, classText, weekdayOf } from "./individual";

describe("individual report days", () => {
  it("lists every date of the month with what each source holds", () => {
    const days = buildDays(
      2026, 11,
      new Map([
        ["2026-11-02", { status: "PRESENT", checkIn: "09:20", checkOut: "16:30", late: true }],
        ["2026-11-03", { status: "ON_LEAVE", leaveId: "L1", late: false }],
        ["2026-11-01", { status: "HOLIDAY", late: false }],
      ]),
      (id) => (id === "L1" ? "Casual Leave" : "Leave"),
      new Map([["2026-11-02", [{ from: "16:00", to: "16:30", minutes: 30, reason: "Bank" }]]]),
      new Map([["2026-11-02", [{ period: 3, subject: "DBMS", section: "CSE-A", tags: [] }, { period: 1, subject: "OS", section: "CSE-B", tags: ["Substitute"] }]]])
    );
    expect(days).toHaveLength(30);
    expect(days[0]).toMatchObject({ weekday: "Sun", status: "Holiday" });
    expect(days[1]).toMatchObject({ status: "Present", late: true, checkIn: "09:20" });
    expect(days[1].classes.map((c) => c.period)).toEqual([1, 3]);
    expect(days[2]).toMatchObject({ status: "On Leave", leave: "Casual Leave" });
    expect(days[3].status).toBe("");
    expect(weekdayOf("2026-11-02")).toBe("Mon");
  });
  it("names the class and its tags", () => {
    expect(classTags({ substituteForFacultyId: "x", lateMark: {} })).toEqual(["Substitute", "Marked Late"]);
    expect(classText({ period: 2, subject: "Maths", section: "CE-A", tags: ["Adjusted"] })).toBe("P2 Maths (CE-A) [Adjusted]");
  });
});
