import { describe, expect, it } from "vitest";
import { buildAutoPoints, type AutoInput } from "./auto";
import { cleanHidden, consolidatedSections, DEFAULT_SECTIONS, freezeAutoPoints } from "./rules";

const input: AutoInput = {
  month: "2026-12", today: "2026-12-14", department: "CSE",
  publications: [
    { id: "p1", ownerName: "Dr. A", title: "New Paper", publicationYear: 2026, approvedOn: "2026-12-03" },
    { id: "p2", ownerName: "Dr. A", title: "Imported Old Paper", publicationYear: 2018, approvedOn: "2026-12-03" },
    { id: "p3", ownerName: "Dr. A", title: "Last Month", publicationYear: 2026, approvedOn: "2026-11-30" },
  ],
  events: [{ id: "e1", eventType: "EXTERNAL", title: "OBE Workshop", startDate: "2026-12-05", endDate: "2026-12-06", facultyName: "Dr. A" }],
  permissions: [
    { id: "s1", categoryId: "internship-training.internships", categoryLabel: "Internships", title: "Infosys", fromDate: "2026-12-01", toDate: "2027-05-01", students: [{ name: "Ravi", rollNumber: "R1", year: 4 }] },
    { id: "s2", categoryId: "counselling.attendance", categoryLabel: "Attendance", title: "x", fromDate: "2026-12-01", toDate: "2026-12-01", students: [{ name: "Ravi", rollNumber: "R1", year: 4 }] },
  ],
  midTimetables: [{ id: "m1", courseName: "B.Tech.", year: 2, semester: 3, midNumber: 1, dates: ["2026-12-21", "2026-12-23"] }],
  results: [], services: [], hackathons: [],
  faculty: [{
    id: "f1", name: "Dr. A", awards: [{ title: "Best Teacher", date: "2026-12-10" }],
    // The same workshop as the event request - listed once.
    trainings: [{ title: "OBE Workshop", conducted: false, fromDate: "2026-12-05" }],
  }],
};

describe("buildAutoPoints", () => {
  const points = buildAutoPoints(input);
  it("keeps this month's records only, once each, under the right section", () => {
    expect(points.map((p) => p.key)).toEqual(["mid:m1", "publication:p1", "event:e1", "award:f1:0", "permission:s1"]);
    expect(points.map((p) => p.sectionId)).toEqual(["examinations", "publications", "attended-faculty", "faculty-awards", "internships"]);
  });
  it("writes dates as DD/MM/YYYY and the semester within its year", () => {
    expect(points[0].text).toBe("II B.Tech. I Semester Mid-1 Examinations are scheduled from 21/12/2026 to 23/12/2026.");
  });
  it("leaves hidden points out of what is frozen and prints frozen before typed", () => {
    const hidden = cleanHidden([{ key: "publication:p1", text: "t", reason: "wrong department" }]);
    if (typeof hidden === "string") throw new Error(hidden);
    const autoEntries = freezeAutoPoints(points, hidden, DEFAULT_SECTIONS);
    expect(autoEntries.publications).toBeUndefined();
    const [first] = consolidatedSections(DEFAULT_SECTIONS, [{ departmentName: "CSE", autoEntries, entries: { examinations: ["typed"] } }]);
    expect(first.groups[0].points).toEqual([points[0].text, "typed"]);
  });
  it("needs a reason to hide", () => {
    expect(cleanHidden([{ key: "a", reason: " " }])).toBe("Enter a reason for every hidden point.");
  });
});
