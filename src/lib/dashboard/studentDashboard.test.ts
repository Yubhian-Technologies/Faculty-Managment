import { describe, expect, it } from "vitest";
import {
  collectStudentDailyCounts,
  computeStudentScheduleState,
  dailyStudentTrend,
  extractUpcomingMidExams,
  resolveStudentWeekCellStatus,
  summarizeLatestMidMarks,
  summarizeStudentAttendance,
  summarizeStudentResults,
  weekDatesFor,
  type StudentTodayPeriod,
} from "./studentDashboard";
import type { MidTimetable } from "@/types";
import type { StudentResultsView } from "@/lib/examResults/studentResults";

describe("collectStudentDailyCounts & dailyStudentTrend", () => {
  it("counts per-day held and attended counting ON_DUTY as attended, and excluding other students", () => {
    const sessions = [
      {
        date: "2026-09-02",
        entries: [
          { studentId: "s1", status: "PRESENT" },
          { studentId: "s2", status: "ABSENT" },
        ],
      },
      {
        date: "2026-09-01",
        entries: [
          { studentId: "s1", status: "PRESENT" },
        ],
      },
      {
        date: "2026-09-01",
        entries: [
          { studentId: "s1", status: "ABSENT" },
        ],
      },
      {
        date: "2026-09-01",
        entries: [
          { studentId: "s1", status: "ON_DUTY" },
        ],
      },
    ];

    const counts = collectStudentDailyCounts(sessions, "s1");
    expect(counts).toEqual([
      { date: "2026-09-01", held: 3, attended: 2 },
      { date: "2026-09-02", held: 1, attended: 1 },
    ]);

    expect(dailyStudentTrend(counts, 14, "2026-09-02")).toEqual([
      { date: "2026-09-01", pct: 66.7 },
      { date: "2026-09-02", pct: 100 },
    ]);
  });

  it("caps trend points at limit and filters future dates", () => {
    const days = [
      { date: "2026-09-01", held: 4, attended: 2 },
      { date: "2026-09-02", held: 4, attended: 3 },
      { date: "2026-09-03", held: 4, attended: 4 },
      { date: "2026-09-05", held: 4, attended: 1 },
    ];
    expect(dailyStudentTrend(days, 2, "2026-09-03")).toEqual([
      { date: "2026-09-02", pct: 75 },
      { date: "2026-09-03", pct: 100 },
    ]);
  });
});

describe("computeStudentScheduleState", () => {
  const periods: StudentTodayPeriod[] = [
    { id: "p2", periodNumber: 2, startTime: "10:00", endTime: "10:50", code: "OS", subjectName: "Operating Systems", faculty: "Dr. B", isSubstitute: false, room: "A-102", labBatch: "" },
    { id: "p1", periodNumber: 1, startTime: "09:00", endTime: "09:50", code: "DBMS", subjectName: "DBMS", faculty: "Dr. A", isSubstitute: false, room: "A-101", labBatch: "" },
    { id: "p3", periodNumber: 3, startTime: "11:00", endTime: "11:50", code: "CN", subjectName: "Networks", faculty: "Dr. C", isSubstitute: true, room: "A-103", labBatch: "" },
  ];

  it("identifies running period, next period, and completed count mid-day", () => {
    const state = computeStudentScheduleState(periods, "10:15");
    expect(state.current?.id).toBe("p2");
    expect(state.next?.id).toBe("p3");
    expect(state.completedCount).toBe(1);
    expect(state.upcomingCount).toBe(1);
    expect(state.totalCount).toBe(3);
    expect(state.stateById).toEqual({
      p1: "DONE",
      p2: "NOW",
      p3: "NEXT",
    });
  });

  it("handles break between p1 and p2 by marking p2 as NEXT", () => {
    const state = computeStudentScheduleState(periods, "09:55");
    expect(state.current).toBeNull();
    expect(state.next?.id).toBe("p2");
    expect(state.stateById).toEqual({
      p1: "DONE",
      p2: "NEXT",
      p3: "UPCOMING",
    });
  });
});

describe("summarizeStudentAttendance", () => {
  it("computes below 75% and below 65% counts sorted ascending", () => {
    const summary = summarizeStudentAttendance(
      [
        { subjectId: "1", code: "DBMS", held: 20, attended: 18, percent: 90 },
        { subjectId: "2", code: "OS", held: 20, attended: 14, percent: 70 },
        { subjectId: "3", code: "MATH", held: 20, attended: 12, percent: 60 },
        { subjectId: "4", code: "ZERO", held: 0, attended: 0, percent: null },
      ],
      { held: 60, attended: 44, percent: 73.3 }
    );
    expect(summary.overallPct).toBe(73.3);
    expect(summary.below75Count).toBe(2);
    expect(summary.below65Count).toBe(1);
    expect(summary.sortedAscending.map((s) => s.code)).toEqual(["MATH", "OS", "DBMS"]);
  });
});

describe("summarizeLatestMidMarks & extractUpcomingMidExams & summarizeStudentResults", () => {
  it("picks latest mid per subject and excludes absent scores from average", () => {
    const res = summarizeLatestMidMarks([
      {
        subjectId: "s1",
        code: "DBMS",
        name: "Database Systems",
        mids: [
          { midNumber: 1, outOf: 30, total: 21, absent: false },
          { midNumber: 2, outOf: 30, total: 27, absent: false },
        ],
      },
      {
        subjectId: "s2",
        code: "OS",
        name: "Operating Systems",
        mids: [{ midNumber: 1, outOf: 30, total: null, absent: true }],
      },
    ]);
    expect(res.highestMidNumber).toBe(2);
    expect(res.avgPct).toBe(90);
    expect(res.rows.find((r) => r.code === "DBMS")?.pct).toBe(90);
    expect(res.rows.find((r) => r.code === "OS")?.absent).toBe(true);
  });

  it("extracts upcoming mid exams filtered by today and sorted chronologically", () => {
    const timetables = [
      {
        planId: "p1",
        courseId: "c1",
        courseName: "B.Tech",
        year: 2,
        semester: 1,
        midNumber: 1,
        branch: "CSE",
        sessions: [{ id: "fn", name: "FN", from: "09:30", to: "11:00" }],
        slots: [
          { date: "2026-09-10", sessionId: "fn", subjectId: "x", subjectCode: "OLD", subjectName: "Old Subject" },
          { date: "2026-09-20", sessionId: "fn", subjectId: "y", subjectCode: "DBMS", subjectName: "Database Management Systems" },
          { date: "2026-09-18", sessionId: "fn", subjectId: "z", subjectCode: "OS", subjectName: "Operating Systems" },
        ],
      },
    ] as unknown as MidTimetable[];

    expect(extractUpcomingMidExams(timetables, "2026-09-15", 5)).toEqual([
      { date: "2026-09-18", subject: "Operating Systems", subjectCode: "OS", time: "09:30–11:00", midNumber: 1 },
      { date: "2026-09-20", subject: "Database Management Systems", subjectCode: "DBMS", time: "09:30–11:00", midNumber: 1 },
    ]);
  });

  it("summarizes student semester results cleanly", () => {
    const view: StudentResultsView = {
      semesters: [
        {
          semester: 1,
          year: 1,
          sgpa: 8.6,
          sgpaWithheld: false,
          cgpa: 8.6,
          cgpaWithheld: false,
          credits: 20,
          subjects: [
            { subjectCode: "M1", subjectName: "Maths", credits: 4, grade: "A+", isPass: true, attempts: [] },
            { subjectCode: "PHY", subjectName: "Physics", credits: 4, grade: "F", isPass: false, attempts: [] },
          ],
          backlogs: ["PHY"],
        },
      ],
      cgpa: 8.6,
      cgpaWithheld: false,
      creditsEarned: 16,
      backlogs: [{ semester: 1, subjectCode: "PHY", subjectName: "Physics" }],
      decimals: 2,
    };

    const summary = summarizeStudentResults(view);
    expect(summary?.latestSemester).toBe(1);
    expect(summary?.sgpa).toBe(8.6);
    expect(summary?.passedCount).toBe(1);
    expect(summary?.subjectCount).toBe(2);
    expect(summary?.backlogCount).toBe(1);
  });
});

describe("weekDatesFor & resolveStudentWeekCellStatus", () => {
  it("computes Mon-Sat dates for a weekday and rolls back to ended week on Sunday", () => {
    const tue = weekDatesFor("2026-12-15");
    expect(tue.days.map((d) => d.date)).toEqual([
      "2026-12-14",
      "2026-12-15",
      "2026-12-16",
      "2026-12-17",
      "2026-12-18",
      "2026-12-19",
    ]);
    expect(tue.weekLabel).toBe("14 Dec – 19 Dec");

    const sun = weekDatesFor("2026-12-20");
    expect(sun.days[0].date).toBe("2026-12-14");
    expect(sun.days[5].date).toBe("2026-12-19");
  });

  it("prioritizes submitted mark over time state and detects now/not posted/upcoming", () => {
    expect(resolveStudentWeekCellStatus({ date: "2026-12-15", today: "2026-12-15", startTime: "09:00", endTime: "09:50", nowHM: "10:00", marks: ["PRESENT"] })).toBe("PRESENT");
    expect(resolveStudentWeekCellStatus({ date: "2026-12-15", today: "2026-12-15", startTime: "09:00", endTime: "09:50", nowHM: "10:00", marks: ["ABSENT"] })).toBe("ABSENT");
    expect(resolveStudentWeekCellStatus({ date: "2026-12-15", today: "2026-12-15", startTime: "09:00", endTime: "09:50", nowHM: "10:00", marks: ["ON_DUTY"] })).toBe("ON_DUTY");
    expect(resolveStudentWeekCellStatus({ date: "2026-12-15", today: "2026-12-15", startTime: "10:00", endTime: "10:50", nowHM: "10:20" })).toBe("NOW");
    expect(resolveStudentWeekCellStatus({ date: "2026-12-15", today: "2026-12-15", startTime: "09:00", endTime: "09:50", nowHM: "10:20" })).toBe("NOT_POSTED");
    expect(resolveStudentWeekCellStatus({ date: "2026-12-16", today: "2026-12-15", startTime: "09:00", endTime: "09:50", nowHM: "10:20" })).toBe("UPCOMING");
  });
});

