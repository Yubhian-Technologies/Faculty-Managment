import { describe, expect, it } from "vitest";
import {
  absenceStreak, absentPeriodLine, classLabelOf, classSectionOf, classShortOf, degreeShort, DEFAULT_TEMPLATES, MESSAGE_KINDS, pctNumber, previousMonth, VARIABLE_KEYS,
  absentToday, buildVariables, cleanCollegeSettings, cleanTemplates, dmyOf, dueNow, readCollegeSettings, recipientNumbers, toE164 } from "./rules";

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

  it("counts today's absences per student (on duty counts as held, never as absent)", () => {
    const m = absentToday([
      { periodNumber: 1, subjectName: "Physics", entries: [{ studentId: "a", status: "ABSENT" }, { studentId: "b", status: "PRESENT" }, { studentId: "c", status: "ON_DUTY" }] },
      { periodNumber: 2, subjectName: "Maths", entries: [{ studentId: "a", status: "ABSENT" }, { studentId: "b", status: "ABSENT" }, { studentId: "c", status: "ABSENT" }] },
      { periodNumber: 3, subjectName: "Physics", entries: [{ studentId: "a", status: "ABSENT" }, { studentId: "b", status: "PRESENT" }, { studentId: "c", status: null }] },
    ], 1);
    expect(m.get("a")).toMatchObject({ held: 3, absent: 3, subjects: ["Physics", "Maths"] });
    expect(absentPeriodLine(m.get("a")!.periods)).toBe("P1 - Physics, P2 - Maths, P3 - Physics");
    expect(m.get("b")).toMatchObject({ held: 3, absent: 1, subjects: ["Maths"] });
    expect(m.get("c")).toMatchObject({ held: 2, absent: 1, subjects: ["Maths"] });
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
    expect(r.ok && r.value.LOW_ATTENDANCE).toEqual({ enabled: false, time: "10:00", day: 1, threshold: 75, audience: { courses: [], years: [], departments: [] } });
    expect(cleanCollegeSettings({ ...good, ABSENT_TODAY: { ...good.ABSENT_TODAY, time: "25:00" } }).ok).toBe(false);
    expect(cleanCollegeSettings({ ...good, LOW_ATTENDANCE: { ...good.LOW_ATTENDANCE, threshold: 20 } }).ok).toBe(false);
    expect(readCollegeSettings(undefined).ABSENT_TODAY).toEqual({ enabled: false, time: "16:30", minAbsentPeriods: 1, audience: { courses: [], years: [], departments: [] } });
    expect(readCollegeSettings({ LOW_ATTENDANCE: { enabled: true, time: "9", day: 9, lastRunDate: "2026-11-30" } }).LOW_ATTENDANCE).toEqual({ enabled: true, time: "10:00", day: 1, threshold: 75, audience: { courses: [], years: [], departments: [] }, lastRunDate: "2026-11-30" });
  });

  it("finds the run of whole days absent ending on the latest class day", () => {
    const d = (date: string, marked: boolean, present: boolean) => ({ date, marked, present });
    expect(absenceStreak([d("2026-12-01", true, true), d("2026-12-02", true, false), d("2026-12-03", true, false), d("2026-12-04", true, false)]))
      .toEqual({ count: 3, from: "2026-12-02", to: "2026-12-04" });
    // a day they weren't marked in is skipped, not a break
    expect(absenceStreak([d("2026-12-02", true, false), d("2026-12-03", false, false), d("2026-12-04", true, false)]).count).toBe(2);
    // present (or on duty) on the latest day = no run
    expect(absenceStreak([d("2026-12-03", true, false), d("2026-12-04", true, true)])).toEqual({ count: 0, from: null, to: null });
  });

  it("works out the previous month and the class label", () => {
    expect(previousMonth("2026-12-01")).toEqual({ from: "2026-11-01", to: "2026-11-30", label: "November 2026", key: "2026-11" });
    expect(previousMonth("2027-01-05")).toEqual({ from: "2026-12-01", to: "2026-12-31", label: "December 2026", key: "2026-12" });
    expect(previousMonth("2028-03-01").to).toBe("2028-02-29");
    expect(classLabelOf(1, "B.Tech", 2)).toBe("I Year B.Tech, Semester II");
    expect(classLabelOf(3, "", null)).toBe("III Year");
    // The college's short form for {{3}}: "I B.Tech-I Sem.- CSE-A".
    expect(degreeShort("BTECH", "Bachelor of Technology")).toBe("B.Tech");
    expect(degreeShort("", "Master of Business Administration")).toBe("MBA");
    expect(degreeShort("MTECH", "")).toBe("M.Tech");
    expect(degreeShort("XYZ", "Something")).toBe("XYZ");
    expect(classShortOf(1, "B.Tech", 1)).toBe("I B.Tech-I Sem.");
    expect(classShortOf(2, "MBA", 2)).toBe("II MBA-II Sem.");
    expect(classShortOf(3, "B.Tech", null)).toBe("III B.Tech");
    expect(classSectionOf("I B.Tech-I Sem.", "CSE-A")).toBe("I B.Tech-I Sem.- CSE-A");
    expect(classSectionOf("I B.Tech-I Sem.", "")).toBe("I B.Tech-I Sem.");
    expect(pctNumber(68.4237)).toBe("68.42");
    expect(pctNumber(null)).toBe("0.00");
  });

  it("is due monthly on or after its day, once that month", () => {
    const s = { enabled: true, time: "10:00", dayOfMonth: 3 };
    expect(dueNow("MONTHLY_STATEMENT", s, { date: "2026-12-02", time: "11:00", weekday: 3 })).toBe(false);
    expect(dueNow("MONTHLY_STATEMENT", s, { date: "2026-12-03", time: "09:59", weekday: 4 })).toBe(false);
    expect(dueNow("MONTHLY_STATEMENT", s, { date: "2026-12-03", time: "10:00", weekday: 4 })).toBe(true);
    expect(dueNow("MONTHLY_STATEMENT", s, { date: "2026-12-09", time: "10:00", weekday: 3 })).toBe(true); // missed day still runs
    expect(dueNow("MONTHLY_STATEMENT", { ...s, lastRunDate: "2026-12-03" }, { date: "2026-12-09", time: "10:00", weekday: 3 })).toBe(false);
    expect(dueNow("CONSECUTIVE_ABSENCE", { enabled: true, time: "17:00", days: 3 }, { date: "2026-12-04", time: "17:00", weekday: 5 })).toBe(true);
  });

  it("never puts a line break or tab in a value", () => {
    expect(buildVariables(["a", "b"], { a: "P1 - Physics\nP2 - Maths", b: "x\ty" })).toEqual(["P1 - Physics P2 - Maths", "x y"]);
  });

  it("starts each message from the approved template, every variable a value it can fill", () => {
    for (const k of MESSAGE_KINDS) {
      const keys = new Set(VARIABLE_KEYS[k].map((v) => v.key));
      for (const v of DEFAULT_TEMPLATES[k].variables) expect(keys.has(v), `${k}: ${v}`).toBe(true);
      expect(cleanTemplates({ [k]: DEFAULT_TEMPLATES[k] }).ok).toBe(true);
    }
    expect(DEFAULT_TEMPLATES.MONTHLY_STATEMENT.variables).toHaveLength(10);
    expect(DEFAULT_TEMPLATES.ABSENT_TODAY.template).toBe("period_wise_absence_alert");
  });

  it("checks the two new messages' settings", () => {
    const base = { recipients: "PARENT", ABSENT_TODAY: { time: "16:30", minAbsentPeriods: 1 }, LOW_ATTENDANCE: { time: "10:00", day: 1, threshold: 75 } };
    expect(cleanCollegeSettings({ ...base, CONSECUTIVE_ABSENCE: { time: "17:00", days: 1 } }).ok).toBe(false);
    expect(cleanCollegeSettings({ ...base, MONTHLY_STATEMENT: { time: "10:00", dayOfMonth: 31 } }).ok).toBe(false);
    const ok = cleanCollegeSettings({ ...base, CONSECUTIVE_ABSENCE: { enabled: true, time: "17:00", days: 4 }, MONTHLY_STATEMENT: { time: "09:00", dayOfMonth: 2 } });
    expect(ok.ok && ok.value.CONSECUTIVE_ABSENCE).toEqual({ enabled: true, time: "17:00", days: 4, audience: { courses: [], years: [], departments: [] } });
    expect(readCollegeSettings({}).MONTHLY_STATEMENT).toEqual({ enabled: false, time: "10:00", dayOfMonth: 1, audience: { courses: [], years: [], departments: [] } });
  });
});

describe("templates per college: Template ID, Channel ID, approved text", async () => {
  const { cleanTemplates, renderTemplateBody, VWU_TEMPLATE_TEXT, VIT_TEMPLATE_TEXT, DEFAULT_TEMPLATES } = await import("./rules");
  const { effectiveTemplates } = await import("./server");
  const ID = "0c484536-7390-401e-855a-cfe2ccfe24ec";
  const CH = "618e486b-7d85-442c-8b26-d654e9fc2564";
  const vwu = { ...DEFAULT_TEMPLATES.ABSENT_TODAY, ...VWU_TEMPLATE_TEXT.ABSENT_TODAY! };

  it("keeps IDs and text; the approved VWU text passes the {{n}} check", () => {
    const r = cleanTemplates({ ABSENT_TODAY: { ...vwu, templateId: ID.toUpperCase(), channelId: CH } });
    expect(r.ok && r.value.ABSENT_TODAY).toMatchObject({ template: "period_wise_absence_alert_v1", templateId: ID, channelId: CH, header: "Daily Attendance Alert" });
  });
  it("the approved VIT absence alert passes the same checks, keeping its own Template ID", () => {
    const vit = { ...DEFAULT_TEMPLATES.ABSENT_TODAY, ...VIT_TEMPLATE_TEXT.ABSENT_TODAY!, channelId: CH };
    const r = cleanTemplates({ ABSENT_TODAY: vit });
    expect(r.ok && r.value.ABSENT_TODAY).toMatchObject({ template: "period_wise_absence_alert_vit", templateId: "207f1366-b101-4680-903c-22e905000496", channelId: CH });
  });
  it("refuses a bad UUID, and text that doesn't match the values", () => {
    expect(cleanTemplates({ ABSENT_TODAY: { ...vwu, templateId: "abc" } }).ok).toBe(false);
    expect(cleanTemplates({ ABSENT_TODAY: { ...vwu, body: "Hi {{1}} {{9}}" } }).ok).toBe(false);
    expect(cleanTemplates({ ABSENT_TODAY: { ...vwu, body: "Hi {{1}}" } }).ok).toBe(false);
  });
  it("preview fills the values in order", () => {
    expect(renderTemplateBody("{{1}} was absent on {{2}}", ["Anjali", "04/12/2026"])).toBe("Anjali was absent on 04/12/2026");
  });
  it("a college's own template wins; otherwise the group default", () => {
    const group = { ABSENT_TODAY: { template: "g", languageCode: "en", variables: [] }, LOW_ATTENDANCE: { template: "g2", languageCode: "en", variables: [] } };
    const own = { ABSENT_TODAY: { template: "own", languageCode: "en", variables: [], templateId: ID } };
    const e = effectiveTemplates(own, group);
    expect(e.ABSENT_TODAY?.template).toBe("own");
    expect(e.LOW_ATTENDANCE?.template).toBe("g2");
    expect(e.MONTHLY_STATEMENT).toBeUndefined();
  });
});

describe("Send To: course / year / department per message", async () => {
  const { inAudience, cleanAudience, audienceLabel, cleanCollegeSettings, DEFAULT_COLLEGE_SETTINGS } = await import("./rules");
  it("empty = everyone; each list set must match", () => {
    const who = { course: "B.Tech", year: 1, departments: ["CSE", "BASIC SCIENCE - ENGLISH"] };
    expect(inAudience(undefined, who)).toBe(true);
    expect(inAudience({ courses: [], years: [], departments: [] }, who)).toBe(true);
    expect(inAudience({ courses: ["b.tech"], years: [1], departments: [] }, who)).toBe(true);
    expect(inAudience({ courses: ["B.Tech"], years: [2], departments: [] }, who)).toBe(false);
    expect(inAudience({ courses: [], years: [], departments: ["ECE"] }, who)).toBe(false);
    // The secondary department counts (a 1st year under Basic Science).
    expect(inAudience({ courses: [], years: [], departments: ["BASIC SCIENCE - ENGLISH"] }, who)).toBe(true);
    expect(inAudience({ courses: ["MBA"], years: [], departments: [] }, who)).toBe(false);
  });
  it("cleans the browser's lists and labels them", () => {
    expect(cleanAudience({ courses: [" B.Tech ", "B.Tech", ""], years: [1, "2", 9, 1.5], departments: "CSE" })).toEqual({ courses: ["B.Tech"], years: [1, 2], departments: [] });
    expect(audienceLabel({ courses: ["B.Tech"], years: [1, 2], departments: ["CSE"] })).toBe("B.Tech · Year 1, 2 · CSE");
    expect(audienceLabel(undefined)).toBe("All students");
  });
  it("the College Admin's save keeps each message's audience", () => {
    const r = cleanCollegeSettings({ ...DEFAULT_COLLEGE_SETTINGS, ABSENT_TODAY: { ...DEFAULT_COLLEGE_SETTINGS.ABSENT_TODAY, audience: { courses: ["B.Tech"], years: [1], departments: [] } } });
    expect(r.ok && r.value.ABSENT_TODAY.audience).toEqual({ courses: ["B.Tech"], years: [1], departments: [] });
    expect(r.ok && r.value.LOW_ATTENDANCE.audience).toEqual({ courses: [], years: [], departments: [] });
  });
});
