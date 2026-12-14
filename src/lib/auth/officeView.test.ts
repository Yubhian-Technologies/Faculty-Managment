import { describe, expect, it } from "vitest";
import { isCollegeViewOnly, isOfficeViewPath } from "./officeView";

describe("isOfficeViewPath", () => {
  it("opens the Principal's college-wide pages and their read sub-pages", () => {
    for (const p of [
      "/principal", "/principal/day-report", "/principal/faculty", "/principal/faculty/d1/f1", "/principal/faculty/d1/f1/personal",
      "/principal/faculty/profile-completion", "/principal/attendance-report", "/principal/attendance-report/u1",
      "/principal/attendance-reports", "/principal/courses", "/principal/timetable", "/principal/holiday-calendar",
      "/principal/counselling", "/principal/counselling/s1", "/principal/student-permissions", "/principal/mid-timetable",
      "/principal/internal-marks", "/principal/results-analysis", "/principal/circulars", "/principal/audit-logs",
    ]) expect(isOfficeViewPath(p), p).toBe(true);
  });

  it("keeps approvals, settings and every edit page closed", () => {
    for (const p of [
      "/principal/leave-approvals", "/principal/leave-history", "/principal/budget", "/principal/vacancies", "/principal/role-assignments",
      "/principal/settings", "/principal/indents", "/principal/students", "/principal/faculty/new", "/principal/faculty/import",
      "/principal/faculty/d1/f1/edit", "/principal/faculty/d1/f1/personal/edit", "/principal/faculty/d1/f1/credentials",
      "/principal/holiday-calendar/import", "/principal/internal-marks/enter", "/principal/day-report-x", "/principalx",
    ]) expect(isOfficeViewPath(p), p).toBe(false);
  });
});

describe("isCollegeViewOnly", () => {
  it("is true for a College Office login only", () => {
    expect(isCollegeViewOnly({ role: "COLLEGE_OFFICE" })).toBe(true);
    expect(isCollegeViewOnly({ role: "PANEL_MEMBER", roles: ["PANEL_MEMBER", "COLLEGE_OFFICE"] })).toBe(true);
  });
  it("is false for the Principal side and a College Admin (who holds the College Office role too)", () => {
    expect(isCollegeViewOnly({ role: "PRINCIPAL", realRole: "COLLEGE_ADMIN", roles: ["PRINCIPAL", "COLLEGE_OFFICE"] })).toBe(false);
    expect(isCollegeViewOnly({ role: "PRINCIPAL" })).toBe(false);
    expect(isCollegeViewOnly({ role: "COLLEGE_OFFICE", roles: ["COLLEGE_OFFICE", "VICE_PRINCIPAL"] })).toBe(false);
    expect(isCollegeViewOnly(null)).toBe(false);
  });
});
