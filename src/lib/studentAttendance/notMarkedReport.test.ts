import { describe, expect, it } from "vitest";
import type { CourseYearTiming } from "@/types";
import { buildDateList, buildNotMarkedMatrix, buildSubjectNotMarkedMatrix, type NotMarkedSlotInput } from "./notMarkedReport";

function makeTiming(): CourseYearTiming {
  return {
    id: "btech_year2",
    collegeId: "c1",
    departmentId: "d1",
    courseId: "btech",
    year: 2,
    collegeStartTime: "09:00",
    collegeEndTime: "16:00",
    numberOfPeriods: 6,
    periodDurationMinutes: 50,
    lunchBreak: { afterPeriod: 4, durationMinutes: 50 },
    shortBreaks: [{ afterPeriod: 2, durationMinutes: 10 }],
    periods: [
      { period: 1, startTime: "09:00", endTime: "09:50" },
      { period: 2, startTime: "09:50", endTime: "10:40" },
      { period: 3, startTime: "10:50", endTime: "11:40" },
      { period: 4, startTime: "11:40", endTime: "12:30" },
      { period: 5, startTime: "13:20", endTime: "14:10" },
      { period: 6, startTime: "14:10", endTime: "15:00" },
    ],
  } as CourseYearTiming;
}

describe("buildDateList", () => {
  it("lists dates newest-first and clips future 'to' to today", () => {
    expect(buildDateList("2026-12-16", "2026-12-25", "2026-12-18")).toEqual([
      "2026-12-18",
      "2026-12-17",
      "2026-12-16",
    ]);
  });

  it("returns empty list when from > today", () => {
    expect(buildDateList("2026-12-22", "2026-12-25", "2026-12-18")).toEqual([]);
  });
});

describe("buildNotMarkedMatrix", () => {
  const sections = [
    {
      id: "sec-cse-a",
      name: "A",
      label: "II B.Tech CSE-A",
      department: "CSE",
      year: 2,
      courseId: "btech",
    },
  ];
  const timing = makeTiming();

  it("marks past unsubmitted slots NOT_MARKED, submitted slots POSTED, and excludes holidays & Sundays", async () => {
    // 2026-12-14 = MON, 2026-12-13 = SUN, 2026-12-15 = TUE (holiday), 2026-12-16 = WED (today 10:15)
    const slots: NotMarkedSlotInput[] = [
      {
        assignmentId: "a1",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "MON",
        periodNumber: 1,
        subjectName: "OS",
        facultyName: "Dr. A",
        academicYear: "2026-27",
      },
      {
        assignmentId: "a2",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "MON",
        periodNumber: 2,
        subjectName: "DBMS",
        facultyName: "Dr. B",
        academicYear: "2026-27",
      },
      {
        assignmentId: "a1",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "TUE",
        periodNumber: 1,
        subjectName: "OS",
        facultyName: "Dr. A",
        academicYear: "2026-27",
      },
      {
        assignmentId: "a1",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "WED",
        periodNumber: 1,
        subjectName: "OS",
        facultyName: "Dr. A",
        academicYear: "2026-27",
      },
      {
        assignmentId: "a2",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "WED",
        periodNumber: 2,
        subjectName: "DBMS",
        facultyName: "Dr. B",
        academicYear: "2026-27",
      },
      {
        assignmentId: "a3",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "WED",
        periodNumber: 4,
        subjectName: "CN",
        facultyName: "Dr. C",
        academicYear: "2026-27",
      },
    ];

    const res = await buildNotMarkedMatrix({
      today: "2026-12-16",
      nowHHMM: "10:15",
      from: "2026-12-13",
      to: "2026-12-16",
      sections,
      slots,
      submitted: [
        { sectionId: "sec-cse-a", date: "2026-12-14", periodNumber: 1, assignmentId: "a1" },
      ],
      calendar: {
        workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
        holidays: [{ dateKey: "2026-12-15", name: "College Day" }],
        summerBreaks: [],
      },
      academicYear: "2026-27",
      timingOf: () => timing,
    });

    // Sunday 2026-12-13 skipped because no compensatory and no submissions
    expect(res.dates).toEqual(["2026-12-16", "2026-12-15", "2026-12-14"]);

    const row = res.rows[0];
    // Monday: P1 posted, P2 not marked
    expect(row.byDate["2026-12-14"].posted).toBe(1);
    expect(row.byDate["2026-12-14"].notMarked).toBe(1);
    expect(row.byDate["2026-12-14"].periods.map((p) => p.status)).toEqual(["POSTED", "NOT_MARKED"]);

    // Tuesday: Holiday
    expect(row.byDate["2026-12-15"].holiday).toBe("Holiday: College Day");
    expect(row.byDate["2026-12-15"].total).toBe(0);

    // Wednesday at 10:15: P1 (09:00-09:50) -> NOT_MARKED, P2 (09:50-10:40) -> RUNNING, P4 (11:40-12:30) -> UPCOMING
    expect(row.byDate["2026-12-16"].periods.map((p) => p.status)).toEqual(["NOT_MARKED", "RUNNING", "UPCOMING"]);
    expect(row.totalNotMarked).toBe(2);
    expect(row.totalPosted).toBe(1);
  });

  it("defers contiguous block end-time when no break separates periods, and tracks lab batches independently", async () => {
    // 2026-12-16 is WED; test at 14:30 (during P6 14:10-15:00)
    // P4 (11:40-12:30) and P5 (13:20-14:10) have lunch in between -> P4 is NOT_MARKED, P5+P6 contiguous -> both RUNNING
    const slots: NotMarkedSlotInput[] = [
      {
        assignmentId: "lab1",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "WED",
        periodNumber: 4,
        subjectName: "OS",
        facultyName: "Dr. A",
        academicYear: "2026-27",
      },
      {
        assignmentId: "lab1",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "WED",
        periodNumber: 5,
        subjectName: "OS Lab",
        facultyName: "Dr. A",
        labBatch: "Batch 1",
        academicYear: "2026-27",
      },
      {
        assignmentId: "lab1",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "WED",
        periodNumber: 6,
        subjectName: "OS Lab",
        facultyName: "Dr. A",
        labBatch: "Batch 1",
        academicYear: "2026-27",
      },
      {
        assignmentId: "lab2",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "MON",
        periodNumber: 1,
        subjectName: "DBMS Lab",
        facultyName: "Dr. B",
        labBatch: "Batch 2",
        academicYear: "2026-27",
      },
    ];

    const res = await buildNotMarkedMatrix({
      today: "2026-12-16",
      nowHHMM: "14:30",
      from: "2026-12-14",
      to: "2026-12-16",
      sections,
      slots,
      submitted: [
        // Batch 1 submitted on MON P1, Batch 2 did NOT submit
        { sectionId: "sec-cse-a", date: "2026-12-14", periodNumber: 1, assignmentId: "lab-other" },
      ],
      calendar: {
        workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
        holidays: [],
        summerBreaks: [],
      },
      academicYear: "2026-27",
      timingOf: () => timing,
    });

    const wed = res.rows[0].byDate["2026-12-16"].periods;
    // P4 ended before lunch -> NOT_MARKED; P5+P6 contiguous lab running until 15:00 -> P5 status should be NOT_MARKED? Wait: startTime of P5 (13:20) <= 14:30 < effEnd (15:00) -> RUNNING!
    expect(wed.map((p) => [p.periodNumber, p.status])).toEqual([
      [4, "NOT_MARKED"],
      [5, "RUNNING"],
      [6, "RUNNING"],
    ]);

    // Lab Batch 2 on MON P1 is NOT marked posted by another assignment's submission in the same section+period
    const mon = res.rows[0].byDate["2026-12-14"].periods;
    expect(mon[0].status).toBe("NOT_MARKED");
  });
});

describe("buildSubjectNotMarkedMatrix", () => {
  const sections = [
    {
      id: "sec-cse-a",
      name: "A",
      label: "II-A",
      department: "CSE",
      year: 2,
      courseId: "btech",
    },
    {
      id: "sec-cse-b",
      name: "B",
      label: "II-B",
      department: "CSE",
      year: 2,
      courseId: "btech",
    },
  ];
  const timing = makeTiming();

  it("groups rows per (section, subject, labBatch) for normal faculty and tracks day-wise missed counts", async () => {
    const slots: NotMarkedSlotInput[] = [
      {
        assignmentId: "a-os-a",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "MON",
        periodNumber: 1,
        subjectId: "sub-os",
        subjectName: "Operating Systems",
        facultyName: "Dr. A",
        academicYear: "2026-27",
      },
      {
        assignmentId: "a-os-b",
        sectionId: "sec-cse-b",
        courseId: "btech",
        year: 2,
        day: "MON",
        periodNumber: 2,
        subjectId: "sub-os",
        subjectName: "Operating Systems",
        facultyName: "Dr. A",
        academicYear: "2026-27",
      },
      {
        assignmentId: "a-os-lab-b1",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "TUE",
        periodNumber: 1,
        subjectId: "sub-oslab",
        subjectName: "OS Lab",
        facultyName: "Dr. A",
        labBatch: "1",
        academicYear: "2026-27",
      },
    ];

    const res = await buildSubjectNotMarkedMatrix(
      {
        today: "2026-12-16",
        nowHHMM: "12:00",
        from: "2026-12-14",
        to: "2026-12-16",
        sections,
        slots,
        submitted: [
          { sectionId: "sec-cse-a", date: "2026-12-14", periodNumber: 1, assignmentId: "a-os-a" },
        ],
        calendar: {
          workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
          holidays: [],
          summerBreaks: [],
        },
        academicYear: "2026-27",
        timingOf: () => timing,
      },
      "faculty",
    );

    expect(res.mode).toBe("faculty");
    expect(res.rows.map((r) => `${r.sectionLabel}:${r.subjectName}${r.labBatch ? `#${r.labBatch}` : ""}`)).toEqual([
      "II-A:Operating Systems",
      "II-A:OS Lab#1",
      "II-B:Operating Systems",
    ]);

    const osA = res.rows[0];
    expect(osA.totalPosted).toBe(1);
    expect(osA.totalNotMarked).toBe(0);
    expect(osA.byDate["2026-12-14"].periods[0].status).toBe("POSTED");

    const osLab = res.rows[1];
    expect(osLab.totalNotMarked).toBe(1);
    expect(osLab.byDate["2026-12-15"].periods[0].status).toBe("NOT_MARKED");

    const osB = res.rows[2];
    expect(osB.totalNotMarked).toBe(1);
  });

  it("shows all subjects and faculty of a section for class teacher (incharge) mode", async () => {
    const slots: NotMarkedSlotInput[] = [
      {
        assignmentId: "a1",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "MON",
        periodNumber: 1,
        subjectId: "sub-os",
        subjectName: "Operating Systems",
        facultyName: "Dr. A",
        academicYear: "2026-27",
      },
      {
        assignmentId: "a2",
        sectionId: "sec-cse-a",
        courseId: "btech",
        year: 2,
        day: "MON",
        periodNumber: 2,
        subjectId: "sub-dbms",
        subjectName: "DBMS",
        facultyName: "Prof. B",
        academicYear: "2026-27",
      },
    ];

    const res = await buildSubjectNotMarkedMatrix(
      {
        today: "2026-12-16",
        nowHHMM: "12:00",
        from: "2026-12-14",
        to: "2026-12-16",
        sections: [sections[0]],
        slots,
        submitted: [
          { sectionId: "sec-cse-a", date: "2026-12-14", periodNumber: 1, assignmentId: "a1" },
        ],
        calendar: {
          workingDays: ["MON", "TUE", "WED", "THU", "FRI", "SAT"],
          holidays: [],
          summerBreaks: [],
        },
        academicYear: "2026-27",
        timingOf: () => timing,
      },
      "incharge",
    );

    expect(res.mode).toBe("incharge");
    expect(res.rows.map((r) => [r.subjectName, r.facultyNames, r.totalPosted, r.totalNotMarked])).toEqual([
      ["DBMS", ["Prof. B"], 0, 1],
      ["Operating Systems", ["Dr. A"], 1, 0],
    ]);
  });
});
