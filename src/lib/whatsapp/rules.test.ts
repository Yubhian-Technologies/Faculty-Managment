import { describe, expect, it } from "vitest";
import { absentToday, buildVariables, cleanCollegeSettings, cleanTemplates, dmyOf, dueNow, readCollegeSettings, recipientNumbers, toE164 } from "./rules";

describe("whatsapp rules", () => {
  it("formats Indian mobiles as E.164 and refuses the rest", () => {
    expect(toE164("98765 43210")).toBe("+919876543210");
    expect(toE164("+91-9876543210")).toBe("+919876543210");
    expect(toE164("09876543210")).toBe("+919876543210");
    expect(toE164("1234567890")).toBeNull();
    expect(toE164("")).toBeNull();
  });

  it("picks father, else mother, else guardian; adds the student when asked", () => {
    expect(recipientNumbers({ fatherContactNo: "", motherContactNo: "9000000001", guardianContact: "9000000002", mobileNo: "9000000003" }, "PARENT")).toEqual(["+919000000001"]);
    expect(recipientNumbers({ fatherContactNo: "9000000000", mobileNo: "9000000003" }, "PARENT_AND_STUDENT")).toEqual(["+919000000000", "+919000000003"]);
    expect(recipientNumbers({ fatherContactNo: "9000000003", mobileNo: "9000000003" }, "PARENT_AND_STUDENT")).toEqual(["+919000000003"]);
    expect(recipientNumbers({}, "PARENT")).toEqual([]);
  });

  it("is due once a day after its time, and weekly only on its day", () => {
    const now = { date: "2026-11-30", time: "16:45", weekday: 1 };
    expect(dueNow("ABSENT_TODAY", { enabled: true, time: "16:30" }, now)).toBe(true);
    expect(dueNow("ABSENT_TODAY", { enabled: true, time: "17:00" }, now)).toBe(false);
    expect(dueNow("ABSENT_TODAY", { enabled: true, time: "16:30", lastRunDate: "2026-11-30" }, now)).toBe(false);
    expect(dueNow("ABSENT_TODAY", { enabled: false, time: "16:30" }, now)).toBe(false);
    expect(dueNow("LOW_ATTENDANCE", { enabled: true, time: "10:00", day: 1 }, now)).toBe(true);
    expect(dueNow("LOW_ATTENDANCE", { enabled: true, time: "10:00", day: 2 }, now)).toBe(false);
  });

  it("counts today's absences per student (on duty is neither absent nor held)", () => {
    const m = absentToday([
      { periodNumber: 1, subjectName: "Physics", entries: [{ studentId: "a", status: "ABSENT" }, { studentId: "b", status: "PRESENT" }, { studentId: "c", status: "ON_DUTY" }] },
      { periodNumber: 2, subjectName: "Maths", entries: [{ studentId: "a", status: "ABSENT" }, { studentId: "b", status: "ABSENT" }, { studentId: "c", status: "ABSENT" }] },
      { periodNumber: 3, subjectName: "Physics", entries: [{ studentId: "a", status: "ABSENT" }, { studentId: "b", status: "PRESENT" }, { studentId: "c", status: null }] },
    ], 1);
    expect(m.get("a")).toEqual({ held: 3, absent: 3, subjects: ["Physics", "Maths"] });
    expect(m.get("b")).toEqual({ held: 3, absent: 1, subjects: ["Maths"] });
    expect(m.get("c")).toEqual({ held: 1, absent: 1, subjects: ["Maths"] });
    expect([...absentToday([{ entries: [{ studentId: "b", status: "ABSENT" }, { studentId: "a", status: "ABSENT" }] }, { entries: [{ studentId: "a", status: "ABSENT" }] }], 2).keys()]).toEqual(["a"]);
  });

  it("fills variables in the configured order, '-' for an empty value", () => {
    expect(buildVariables(["regdNo", "studentName", "absentSubjects"], { studentName: "Anjali", regdNo: "26X", absentSubjects: "" })).toEqual(["26X", "Anjali", "-"]);
    expect(dmyOf("2026-11-29")).toBe("29/11/2026");
  });

  it("checks the Super Admin's templates", () => {
    expect(cleanTemplates({ ABSENT_TODAY: { template: "student_absent", languageCode: "en", variables: ["studentName", "date"] } })).toEqual({ ok: true, value: { ABSENT_TODAY: { template: "student_absent", languageCode: "en", variables: ["studentName", "date"] } } });
    expect(cleanTemplates({ ABSENT_TODAY: { template: "Student Absent", variables: [] } }).ok).toBe(false);
    expect(cleanTemplates({ LOW_ATTENDANCE: { template: "low_att", variables: ["absentPeriods"] } }).ok).toBe(false);
    expect(cleanTemplates({})).toEqual({ ok: true, value: {} });
  });

  it("checks the College Admin's settings and reads stored ones safely", () => {
    const good = { recipients: "PARENT", ABSENT_TODAY: { enabled: true, time: "16:30", minAbsentPeriods: 2 }, LOW_ATTENDANCE: { enabled: false, time: "10:00", day: 1, threshold: 75, lastRunDate: "x" } };
    const r = cleanCollegeSettings(good);
    expect(r.ok && r.value.LOW_ATTENDANCE).toEqual({ enabled: false, time: "10:00", day: 1, threshold: 75 });
    expect(cleanCollegeSettings({ ...good, ABSENT_TODAY: { ...good.ABSENT_TODAY, time: "25:00" } }).ok).toBe(false);
    expect(cleanCollegeSettings({ ...good, LOW_ATTENDANCE: { ...good.LOW_ATTENDANCE, threshold: 20 } }).ok).toBe(false);
    expect(readCollegeSettings(undefined).ABSENT_TODAY).toEqual({ enabled: false, time: "16:30", minAbsentPeriods: 1 });
    expect(readCollegeSettings({ LOW_ATTENDANCE: { enabled: true, time: "9", day: 9, lastRunDate: "2026-11-30" } }).LOW_ATTENDANCE).toEqual({ enabled: true, time: "10:00", day: 1, threshold: 75, lastRunDate: "2026-11-30" });
  });
});
