import { describe, expect, it } from "vitest";
import {
  buildSportsReminderVariables,
  getIstClock,
  isSessionDueForReminder,
  resolveStudentReminderPhone,
} from "@/lib/sports/reminders";

describe("sports 20-minute pre-session WhatsApp reminders", () => {
  it("computes IST clock accurately (UTC + 05:30)", () => {
    // 00:40 UTC == 06:10 IST (Monday, weekday 1)
    const utc = new Date("2026-12-14T00:40:00.000Z");
    const clock = getIstClock(utc);
    expect(clock.dateKey).toBe("2026-12-14");
    expect(clock.weekday).toBe(1);
    expect(clock.minutesOfDay).toBe(6 * 60 + 10);
  });

  it("matches sessions starting 15 to 25 minutes from now on active weekdays", () => {
    const clock = { dateKey: "2026-12-14", weekday: 1, minutesOfDay: 6 * 60 + 10 }; // 06:10 Mon

    // 06:30 -> 20 mins ahead -> due
    expect(
      isSessionDueForReminder({ isActive: true, daysOfWeek: [1, 3, 5], startTime: "06:30" }, clock)
    ).toBe(true);

    // 06:25 -> 15 mins ahead -> boundary due
    expect(
      isSessionDueForReminder({ isActive: true, daysOfWeek: [1], startTime: "06:25" }, clock)
    ).toBe(true);

    // 06:35 -> 25 mins ahead -> boundary due
    expect(
      isSessionDueForReminder({ isActive: true, daysOfWeek: [1], startTime: "06:35" }, clock)
    ).toBe(true);

    // 06:50 -> 40 mins ahead -> too early
    expect(
      isSessionDueForReminder({ isActive: true, daysOfWeek: [1], startTime: "06:50" }, clock)
    ).toBe(false);

    // 06:15 -> only 5 mins ahead -> outside default 15..25 window
    expect(
      isSessionDueForReminder({ isActive: true, daysOfWeek: [1], startTime: "06:15" }, clock)
    ).toBe(false);

    // Inactive session -> never due
    expect(
      isSessionDueForReminder({ isActive: false, daysOfWeek: [1], startTime: "06:30" }, clock)
    ).toBe(false);

    // Wrong weekday -> never due
    expect(
      isSessionDueForReminder({ isActive: true, daysOfWeek: [2, 4, 6], startTime: "06:30" }, clock)
    ).toBe(false);
  });

  it("formats single-line WhatsApp variables in requested order and normalizes student mobile", () => {
    const vars = buildSportsReminderVariables(
      { studentName: "K.\nAnjali", rollNumber: "24PA1A0501", collegeName: "Vishnu Institute" },
      { gameName: "Basketball", name: "Morning", startTime: "06:30", endTime: "08:00" },
      "2026-12-14",
      ["studentName", "gameName", "sessionName", "startTime", "endTime", "collegeName"]
    );
    expect(vars).toEqual([
      "K. Anjali",
      "Basketball",
      "Morning",
      "06:30",
      "08:00",
      "Vishnu Institute",
    ]);

    expect(resolveStudentReminderPhone({ mobileNo: "+91 98765 43210" })).toBe("+919876543210");
    expect(resolveStudentReminderPhone({ mobileNo: "12345" })).toBeNull();
  });
});

