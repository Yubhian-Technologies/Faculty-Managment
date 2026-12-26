import { describe, expect, it } from "vitest";
import { MISSED_CHECKOUT_REMARK } from "./closeMissedCheckouts";
import {
  approverKindOf, canDecideForgot, canSeeForgot, cleanDecision, forgotAcceptedRemark, missedDaysOf, reasonsFor, recordUpdateFor,
  type ForgotCheckOutMark,
} from "./forgotCheckOut";

const rec = (date: string, over: Record<string, unknown> = {}) => ({ id: `u1_${date}`, status: "PRESENT", checkIn: "09:01", checkOut: null, ...over });

describe("missedDaysOf", () => {
  it("lists this month's days before today with a check-in and no check-out, oldest first", () => {
    const days = missedDaysOf([
      rec("2026-12-19"),
      rec("2026-12-05", { status: "ABSENT", remarks: MISSED_CHECKOUT_REMARK }),
      rec("2026-12-20", { checkOut: "17:00" }),
      rec("2026-12-23"), // today
      rec("2026-11-30"), // last month
      rec("2026-12-10", { status: "ABSENT", remarks: "Marked by HOD" }), // corrected by hand
      rec("2026-12-11", { forgotCheckOut: { status: "PENDING" } }), // already sent
      rec("2026-12-12", { checkIn: null, status: "ABSENT" }),
    ], "2026-12-23");
    expect(days.map((d) => d.date)).toEqual(["2026-12-05", "2026-12-19"]);
    expect(days[0]).toEqual({ date: "2026-12-05", checkIn: "09:01", recordId: "u1_2026-12-05" });
  });

  it("still asks after the 25th (the window is the whole month)", () => {
    expect(missedDaysOf([rec("2026-12-02")], "2026-12-28").map((d) => d.date)).toEqual(["2026-12-02"]);
  });
});

describe("reasonsFor", () => {
  const days = missedDaysOf([rec("2026-12-05"), rec("2026-12-19")], "2026-12-23");
  it("needs a reason of 3+ characters for every day", () => {
    const r = reasonsFor(days, { "2026-12-05": "Left for a meeting", "2026-12-19": " a " });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.missing.map((d) => d.date)).toEqual(["2026-12-19"]);
    expect(reasonsFor(days, undefined).ok).toBe(false);
  });
  it("trims and keeps only the asked days", () => {
    const r = reasonsFor(days, { "2026-12-05": "  Phone died ", "2026-12-19": "Forgot", "2026-12-01": "x" });
    expect(r).toEqual({ ok: true, reasons: { "2026-12-05": "Phone died", "2026-12-19": "Forgot" } });
  });
});

describe("who decides", () => {
  const faculty = { uid: "f1", role: "PANEL_MEMBER", department: "CSE" };
  const hod = { uid: "h1", role: "HOD", departments: ["CSE", "CSE [AI]"] };
  it("the HOD decides their own department's faculty, not others, not office-only, not unit members, not HODs", () => {
    expect(canDecideForgot(hod, faculty)).toBe(true);
    expect(canDecideForgot(hod, { ...faculty, department: "ECE" })).toBe(false);
    expect(canDecideForgot(hod, { ...faculty, officeOnly: true })).toBe(false);
    expect(canDecideForgot(hod, { ...faculty, unitRouted: true })).toBe(false);
    expect(canDecideForgot(hod, { uid: "h2", role: "HOD", department: "CSE" })).toBe(false);
    expect(canDecideForgot(hod, { uid: "h1", role: "PANEL_MEMBER", department: "CSE" })).toBe(false); // own
  });
  it("the HOD still sees a unit member's request (view only)", () => {
    expect(canSeeForgot(hod, { ...faculty, unitRouted: true })).toBe(true);
    expect(canSeeForgot(hod, { ...faculty, department: "ECE" })).toBe(false);
  });
  it("the Principal decides anyone else; the VP anyone but the Principal", () => {
    expect(canDecideForgot({ uid: "p", role: "PRINCIPAL" }, { uid: "h2", role: "HOD", department: "CSE" })).toBe(true);
    expect(canDecideForgot({ uid: "p", role: "PRINCIPAL" }, { ...faculty, unitRouted: true })).toBe(true);
    expect(canDecideForgot({ uid: "p", role: "PRINCIPAL" }, { uid: "p", role: "PRINCIPAL", department: "" })).toBe(false);
    expect(canDecideForgot({ uid: "v", role: "VICE_PRINCIPAL" }, { uid: "p", role: "PRINCIPAL", department: "" })).toBe(false);
    expect(canDecideForgot({ uid: "v", role: "VICE_PRINCIPAL" }, faculty)).toBe(true);
  });
  it("the College Office decides office-only faculty and college staff only", () => {
    const office = { uid: "o", role: "COLLEGE_OFFICE" };
    expect(canDecideForgot(office, { ...faculty, officeOnly: true })).toBe(true);
    expect(canDecideForgot(office, { uid: "s", role: "COLLEGE_STAFF", department: "College Office" })).toBe(true);
    expect(canDecideForgot(office, faculty)).toBe(false);
  });
  it("names the approver for notifications", () => {
    expect(approverKindOf(faculty)).toBe("HOD");
    expect(approverKindOf({ ...faculty, unitRouted: true })).toBe("UNIT_HEAD");
    expect(approverKindOf({ ...faculty, officeOnly: true })).toBe("OFFICE");
    expect(approverKindOf({ uid: "h", role: "HOD", department: "CSE" })).toBe("PRINCIPAL");
  });
});

describe("decision", () => {
  it("reject needs a remark", () => {
    expect(cleanDecision({ action: "REJECT" }).ok).toBe(false);
    expect(cleanDecision({ action: "REJECT", remark: "No proof" })).toEqual({ ok: true, accept: false, remark: "No proof" });
    expect(cleanDecision({ action: "ACCEPT" })).toEqual({ ok: true, accept: true, remark: "" });
    expect(cleanDecision({ action: "MAYBE" }).ok).toBe(false);
  });

  const mark: ForgotCheckOutMark = { status: "PENDING", reason: "Forgot", submittedAt: new Date("2026-12-20T04:00:00Z") };
  const now = new Date("2026-12-21T06:00:00Z");
  it("accept turns the Absent day Present with the remark", () => {
    const u = recordUpdateFor({ status: "ABSENT", checkOut: null }, true, "Dr. A (HOD)", "", mark, now);
    expect(u.status).toBe("PRESENT");
    expect(u.remarks).toBe(forgotAcceptedRemark("Dr. A (HOD)"));
    expect(u.forgotCheckOut).toMatchObject({ status: "ACCEPTED", decidedByName: "Dr. A (HOD)", reason: "Forgot" });
  });
  it("reject keeps it Absent with the remark", () => {
    const u = recordUpdateFor({ status: "ABSENT", checkOut: null }, false, "Dr. A (HOD)", "No proof", mark, now);
    expect(u.status).toBeUndefined();
    expect(String(u.remarks)).toContain("No proof");
    expect(u.forgotCheckOut).toMatchObject({ status: "REJECTED", remark: "No proof" });
  });
  it("leaves a day corrected meanwhile (check-out added) as it is", () => {
    const u = recordUpdateFor({ status: "PRESENT", checkOut: "17:00" }, true, "Dr. A", "", mark, now);
    expect(u.status).toBeUndefined();
    expect(u.remarks).toBeUndefined();
  });
});

describe("holiday work", () => {
  it("a holiday-work day with no check-out is never asked for a Forgot Check-Out reason", () => {
    const today = "2026-12-24";
    const rec = { id: "u_2026-12-20", dateKey: "2026-12-20", status: "PRESENT", checkIn: "10:00", checkOut: null };
    expect(missedDaysOf([rec], today)).toHaveLength(1);
    expect(missedDaysOf([{ ...rec, holidayWork: { reason: "Lab", kind: "SUNDAY", name: "Sunday" } }], today)).toHaveLength(0);
  });
});
