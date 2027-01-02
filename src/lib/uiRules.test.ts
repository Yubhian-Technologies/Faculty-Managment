import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// DESIGN.md sections 15-18. This lists the screens and components already cleaned to those
// rules; a listed file must stay clean. Clean up a screen, then add it here.
const CLEAN = [
  "src/components/ui/filter-bar.tsx",
  "src/components/timetable/PeriodTimingsEditor.tsx",
  "src/components/academics/DepartmentCourseCard.tsx",
  "src/components/academics/CourseYearRow.tsx",
  "src/components/academics/SemesterColumnCard.tsx",
  "src/components/studentPermissions/ConfigPanel.tsx",
  "src/components/studentPermissions/RequestCard.tsx",
  "src/components/studentPermissions/routingParts.tsx",
  "src/components/studentPermissions/PermissionTypesTable.tsx",
  "src/components/ui/form-row.tsx",
  "src/components/shared/CountedSection.tsx",
  "src/components/shared/PersonSearchSelect.tsx",
  "src/components/leave/PeriodCoverageGrid.tsx",
  "src/components/ui/choice-row.tsx",
  "src/components/students/hod/StudentsOverview.tsx",
  "src/components/hod/HodDashboardHome.tsx",
  "src/components/dashboard/DashboardParts.tsx",
  "src/components/dashboard/ClassGrid.tsx",
  "src/components/dashboard/KpiDetails.tsx",
  "src/components/leave/LeaveApplyForm.tsx",
  "src/components/leave/LeaveSlotPlanner.tsx",
  "src/components/leave/LeaveProfileEditForm.tsx",
  "src/components/leave/LeaveApprovalQueue.tsx",
  "src/components/leave/OtherLeaveGrants.tsx",
  "src/components/leave/LongLeaveReplacements.tsx",
  "src/components/leave/ReplacementActions.tsx",
  "src/components/classAdjustments/ClassAdjustmentsPanel.tsx",
  "src/app/(dashboard)/academics/page.tsx",
  "src/components/attendance/StudentTodayAttendance.tsx",
  "src/components/documents/DocumentInbox.tsx",
  "src/components/documents/ExamCircularViewer.tsx",
  "src/app/(dashboard)/hod/vacancy/new/page.tsx",
  "src/components/shared/FacultyRequirementPanel.tsx",
  "src/components/hiring/PostHeader.tsx",
  "src/components/hiring/VacancyHeader.tsx",
  "src/components/hiring/CandidateDetail.tsx",
  "src/components/hiring/NewCandidateForm.tsx",
  "src/app/(dashboard)/hod/candidates/page.tsx",
  "src/app/(dashboard)/hod/shortlist/[vacancyId]/page.tsx",
  "src/app/(dashboard)/hod/pipeline/PipelineBoard.tsx",
  "src/app/(dashboard)/hod/batches/[id]/page.tsx",
  "src/app/(dashboard)/hod/batches/new/page.tsx",
  "src/app/(dashboard)/library/books/page.tsx",
  "src/app/(dashboard)/library/books/import/page.tsx",
  "src/app/(dashboard)/library/loans/page.tsx",
  "src/app/(dashboard)/library/reservations/page.tsx",
  "src/app/(dashboard)/library/staff/page.tsx",
  "src/components/officeUnits/UnitHeadDashboard.tsx",
  "src/components/officeUnits/UnitSettings.tsx",
  "src/components/officeUnits/UnitAttendance.tsx",
  "src/components/officeUnits/UnitRequests.tsx",
];

const RULES: { name: string; re: RegExp }[] = [
  { name: "text below text-xs", re: /text-\[(?:9|10|11)px\]/ },
  { name: "font-bold / font-black", re: /font-(?:bold|black)\b/ },
  { name: "slate / gray text", re: /text-(?:slate|gray)-\d/ },
  { name: "shadow-md or larger", re: /shadow-(?:md|lg|xl|2xl)/ },
  { name: "rounded-2xl or larger", re: /rounded-(?:2xl|3xl)/ },
  { name: "raw <select>", re: /<select[\s>]/ },
  { name: "raw hex colour", re: /(?:bg|text|border)-\[#/ },
  { name: "filler wording", re: /\b(?:Kindly|Seamlessly|Effortlessly|Streamline|Simply )/ },
  { name: "solid status fill", re: /bg-(?:emerald|green|red|amber)-[5-9]00 text-white/ },
];

describe("UI rules (DESIGN.md 15-18)", () => {
  for (const file of CLEAN) {
    it(`${file} follows them`, () => {
      const src = readFileSync(join(process.cwd(), file), "utf8");
      const hits = RULES.filter((r) => r.re.test(src)).map((r) => r.name);
      expect(hits).toEqual([]);
    });
  }

  it("the Apply Leave substitute picker has no overflow-prone row", () => {
    const src = readFileSync(join(process.cwd(), "src/components/leave/LeaveApplyForm.tsx"), "utf8");
    const start = src.indexOf("<LeaveSlotPlanner periods");
    const end = src.indexOf("</Card>", start);
    const block = src.slice(start, end);
    expect(block).toContain("<LeaveSlotPlanner");
    expect(block).not.toMatch(/sm:w-64|text-\[10px\]|dark:/);
  });
});

// Every HOD page already follows the mechanical rules (no text below text-xs, no font-bold, no raw <select>).
describe("HOD pages (DESIGN.md 3 and 5)", () => {
  it("none uses a banned size, weight or raw select", async () => {
    const { readdirSync, statSync } = await import("node:fs");
    const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : /\.tsx$/.test(n) ? [p] : [];
    });
    const bad: string[] = [];
    for (const f of walk(join(process.cwd(), "src/app/(dashboard)/hod"))) {
      const src = readFileSync(f, "utf8");
      if (/text-\[(?:9|10|11)px\]|font-(?:bold|black)\b|<select[\s>]|rounded-(?:2xl|3xl)/.test(src)) bad.push(f);
    }
    expect(bad).toEqual([]);
  });
});
