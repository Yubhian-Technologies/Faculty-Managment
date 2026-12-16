import { describe, expect, it } from "vitest";
import {
  buildSportsEventBudget,
  expandEventDates,
  getSportsSessionAttendanceWindow,
  nextBudgetStatus,
  nextParticipantStatus,
  pickDefaultSportsSessionId,
  validateExactRegdNoQuery,
  validateSessionInput,
} from "@/lib/sports/logic";

describe("sports privacy lookup, sessions, two-row budget, and VP -> Class Teacher approvals", () => {
  it("enforces exact registration number lookup and rejects browsing/wildcards", () => {
    expect(validateExactRegdNoQuery("")).toEqual({
      ok: false,
      error: "Enter the full student registration number (at least 3 characters).",
    });
    expect(validateExactRegdNoQuery("24")).toEqual({
      ok: false,
      error: "Enter the full student registration number (at least 3 characters).",
    });
    expect(validateExactRegdNoQuery("24PA*")).toEqual({
      ok: false,
      error: "Wildcards are not allowed; enter the exact registration number.",
    });
    expect(validateExactRegdNoQuery(" 24pa1a0501 ")).toEqual({
      ok: true,
      regdNo: "24PA1A0501",
    });
  });

  it("validates Morning/Evening practice session schedules", () => {
    expect(
      validateSessionInput({ name: "Evening", startTime: "16:30", endTime: "18:00", daysOfWeek: [1, 3, 5] })
    ).toEqual({
      ok: true,
      name: "Evening",
      startTime: "16:30",
      endTime: "18:00",
      daysOfWeek: [1, 3, 5],
    });

    const badOrder = validateSessionInput({ name: "Morning", startTime: "08:00", endTime: "07:00", daysOfWeek: [1] });
    expect(badOrder.ok).toBe(false);
  });

  it("builds 2-row budget (studentsAffording + collegeAffording) and rejects negative amounts", () => {
    const built = buildSportsEventBudget({
      studentsAffording: { amount: 1500.5, remarks: "Travel contribution" },
      collegeAffording: { amount: 4500, remarks: "Uniform & registration" },
    });
    expect(built).toEqual({
      ok: true,
      budget: {
        studentsAffording: { amount: 1500.5, remarks: "Travel contribution" },
        collegeAffording: { amount: 4500, remarks: "Uniform & registration" },
        totalAmount: 6000.5,
      },
    });

    const negative = buildSportsEventBudget({
      studentsAffording: { amount: -10 },
      collegeAffording: { amount: 500 },
    });
    expect(negative.ok).toBe(false);
  });

  it("enforces VP-only budget transitions and VP -> Class Teacher participant sequence", () => {
    expect(nextBudgetStatus({ currentStatus: "PENDING_VP", decision: "APPROVED" })).toEqual({
      ok: true,
      nextStatus: "APPROVED",
    });
    expect(nextBudgetStatus({ currentStatus: "APPROVED", decision: "REJECTED" }).ok).toBe(false);

    // Class teacher cannot act before VP approves
    expect(
      nextParticipantStatus({ currentStatus: "PENDING_VP", actor: "CLASS_TEACHER", decision: "APPROVED" }).ok
    ).toBe(false);

    // VP approves -> moves to PENDING_CLASS_TEACHER
    expect(
      nextParticipantStatus({ currentStatus: "PENDING_VP", actor: "VP", decision: "APPROVED" })
    ).toEqual({ ok: true, nextStatus: "PENDING_CLASS_TEACHER" });

    // Class teacher approves -> moves to APPROVED (triggers On-Duty)
    expect(
      nextParticipantStatus({ currentStatus: "PENDING_CLASS_TEACHER", actor: "CLASS_TEACHER", decision: "APPROVED" })
    ).toEqual({ ok: true, nextStatus: "APPROVED" });
  });

  it("expands inclusive event dates for automatic On-Duty", () => {
    expect(expandEventDates("2026-12-15", "2026-12-17")).toEqual({
      ok: true,
      dates: ["2026-12-15", "2026-12-16", "2026-12-17"],
    });
    expect(expandEventDates("2026-12-17", "2026-12-15").ok).toBe(false);
  });

  it("closes morning attendance in the evening and defaults to the active evening session", () => {
    // Saturday 2026-12-12 16:55 IST == 11:25 UTC
    const fivePmIst = new Date("2026-12-12T11:25:00.000Z");
    const morning = {
      id: "sess_morning",
      name: "Morning",
      startTime: "06:30",
      endTime: "08:00",
      daysOfWeek: [1, 2, 3, 4, 5, 6],
      isActive: true,
    };
    const evening = {
      id: "sess_evening",
      name: "Evening",
      startTime: "17:00",
      endTime: "18:30",
      daysOfWeek: [1, 2, 3, 4, 5, 6],
      isActive: true,
    };

    expect(getSportsSessionAttendanceWindow(morning, "2026-12-12", fivePmIst).isOpen).toBe(false);
    expect(getSportsSessionAttendanceWindow(evening, "2026-12-12", fivePmIst).isOpen).toBe(true);
    expect(pickDefaultSportsSessionId([morning, evening], fivePmIst)).toBe("sess_evening");
  });
});

