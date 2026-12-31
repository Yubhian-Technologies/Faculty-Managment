import { describe, expect, it } from "vitest";
import { computeItemModule, getNavItemsForRole, migrateHiddenModules } from "./navConfig";
import type { UserRole } from "@/types";

// Regrouping the Principal / HOD / Faculty / Student sidebars is presentation only:
// every role must keep exactly the same pages (routes) it had, and a college's saved
// hidden-module list must keep hiding what it used to.

const EXPECTED: Record<string, string[]> = {
  "VICE_PRINCIPAL": [
    "/vice-principal",
    "/principal/courses",
    "/principal/students",
    "/principal/hostel-students",
    "/principal/timetable",
    "/principal/mid-timetable",
    "/principal/labs",
    "/principal/holiday-calendar", "/principal/classwork-suspended",
    "/principal/semester-changeover",
    "/principal/internal-marks",
    "/principal/results-analysis",
    "/principal/subject-feedback",
    "/principal/counselling",
    "/certificates",
    "/principal/faculty/profile-completion",
    "/principal/faculty",
    "/principal/leave-approvals",
    "/principal/leave-history",
    "/principal/meetings",
    "/principal/monthly-report",
    "/principal/student-permissions",
    "/principal/gate-passes",
    "/principal/event-requests",
    "/principal/attendance-report",
    "/principal/staff-attendance",
    "/principal/attendance-reports",
    "/principal/day-report",
    "/principal/whatsapp",
    "/principal/functional-units",
    "/principal/circulars",
    "/principal/vacancies",
    "/principal/vacancies/general-admin",
    "/principal/budget",
    "/principal/payroll",
    "/principal/fees",
    "/principal/fee-permissions",
    "/principal/budget/report",
    "/principal/purchase-clearance",
    "/principal/indents",
    "/principal/profile",
    "/principal/attendance",
    "/principal/leave",
    "/payslips",
    "/visitor-passes",
    "/leave/adjustments",
    "/principal/audit-logs",
    "/principal/role-assignments",
    "/principal/incident-record",
    "/principal/settings"
  ],
  "PRINCIPAL": [
    "/principal",
    "/principal/courses",
    "/principal/students",
    "/principal/hostel-students",
    "/principal/timetable",
    "/principal/mid-timetable",
    "/principal/labs",
    "/principal/holiday-calendar", "/principal/classwork-suspended",
    "/principal/internal-marks",
    "/principal/results-analysis",
    "/principal/subject-feedback",
    "/principal/counselling",
    "/certificates",
    "/principal/faculty/profile-completion",
    "/principal/faculty",
    "/principal/leave-approvals",
    "/principal/leave-history",
    "/principal/meetings",
    "/principal/monthly-report",
    "/principal/student-permissions",
    "/principal/gate-passes",
    "/principal/event-requests",
    "/principal/attendance-report",
    "/principal/staff-attendance",
    "/principal/attendance-reports",
    "/principal/day-report",
    "/principal/whatsapp",
    "/principal/functional-units",
    "/principal/circulars",
    "/principal/vacancies",
    "/principal/budget",
    "/principal/payroll",
    "/principal/fees",
    "/principal/fee-permissions",
    "/principal/budget/report",
    "/principal/purchase-clearance",
    "/principal/indents",
    "/principal/profile",
    "/principal/attendance",
    "/principal/leave",
    "/payslips",
    "/visitor-passes",
    "/principal/audit-logs",
    "/principal/semester-changeover",
    "/principal/role-assignments",
    "/principal/incident-record",
    "/principal/settings"
  ],
  "HOD": [
    "/hod",
    "/hod/faculty",
    "/hod/sections",
    "/hod/counselling",
    "/hod/subject-feedback",
    "/hod/meetings",
    "/hod/monthly-report",
    "/hod/circulars",
    "/hod/whatsapp",
    "/hod/certificate-requests",
    "/hod/incident-record",
    "/hod/gate-passes",
    "/hod/functional-units",
    "/hod/students",
    "/hod/settings/sub-departments",
    "/hod/staff-attendance",
    "/hod/settings/designations",
    "/hod/settings",
    "/hod/settings/department-office",
    "/hod/subjects",
    "/hod/teaching-assignments",
    "/hod/labs",
    "/hod/internal-exam",
    "/hod/results-analysis",
    "/hod/faculty/profile-completion",
    "/hod/question-banks",
    "/hod/cea",
    "/hod/timetable",
    "/hod/leave-approvals",
    "/hod/leave-history",
    "/hod/student-permissions",
    "/hod/fees",
    "/hod/event-requests",
    "/hod/fee-permissions",
    "/hod/faculty-attendance",
    "/hod/attendance-reports",
    "/hod/day-report",
    "/hod/student-attendance-import",
    "/hod/leave/profiles",
    "/hod/budget",
    "/hod/indents",
    "/hod/purchase-clearance",
    "/hod/pipeline",
    "/hod/candidates",
    "/hod/attendance",
    "/hod/leave",
    "/hod/holidays",
    "/hod/academic-calendar",
    "/payslips",
    "/visitor-passes",
    "/leave/adjustments",
    "/hod/teaching",
    "/hod/profile"
  ],
  "PANEL_MEMBER": [
    "/panel",
    "/panel/gate-passes",
    "/panel/teaching",
    "/panel/labs",
    "/panel/timetable-incharge",
    "/panel/assignment-requests",
    "/panel/internal-exam",
    "/panel/cea",
    "/panel/meetings",
    "/panel/mid-marks",
    "/panel/mid-bank",
    "/panel/mid-timetable",
    "/panel/invigilation",
    "/panel/mark-attendance",
    "/panel/student-permissions",
    "/panel/event-requests",
    "/panel/monthly-records",
    "/panel/topics-covered",
    "/panel/counselling",
    "/panel/section",
    "/panel/fees",
    "/panel/students",
    "/panel/students/batches",
    "/panel/feedback",
    "/panel/certificates",
    "/panel/leave",
    "/leave/adjustments",
    "/panel/attendance",
    "/panel/budget",
    "/panel/holidays",
    "/panel/academic-calendar",
    "/panel/profile",
    "/payslips",
    "/visitor-passes"
  ],
  "STUDENT": [
    "/student",
    "/student/certificates",
    "/student/timetable",
    "/student/mid-timetable",
    "/student/holidays",
    "/student/academic-calendar",
    "/student/labs",
    "/student/attendance",
    "/student/results",
    "/student/cea",
    "/student/mid-marks",
    "/student/fees",
    "/student/payments",
    "/student/assignments",
    "/student/learning-resources",
    "/student/feedback",
    "/student/fee-notifications",
    "/student/exam-fees",
    "/student/mentor-meetings",
    "/student/peer-learning",
    "/student/counselling",
    "/student/library",
    "/student/hostel",
    "/student/hostel-notices",
    "/student/hostel-issues",
    "/student/hostel-rep",
    "/student/shows",
    "/student/documents",
    "/student/permissions",
    "/student/gate-pass",
    "/student/profile"
  ]
};

// The shared Circulars and Notices inbox (/documents) is in these menus.
for (const r of ["PANEL_MEMBER", "STUDENT"]) EXPECTED[r].push("/documents");
// The Events directory (profile events + approved event requests).
for (const [r, href] of [["HOD", "/hod/events"], ["PANEL_MEMBER", "/panel/events"], ["PRINCIPAL", "/principal/events"], ["VICE_PRINCIPAL", "/principal/events"]]) EXPECTED[r].push(href);
// Cells under the Statutory Body (formation, coordinators, events).
for (const [r, href] of [["HOD", "/hod/cells"], ["PANEL_MEMBER", "/panel/cells"], ["PRINCIPAL", "/principal/cells"], ["VICE_PRINCIPAL", "/principal/cells"], ["STUDENT", "/student/cells"]]) EXPECTED[r].push(href);

describe("sidebar regrouping", () => {
  for (const [role, hrefs] of Object.entries(EXPECTED)) {
    it(`${role} keeps exactly its routes, dashboard first`, () => {
      const items = getNavItemsForRole(role as UserRole);
      expect(items.map((i) => i.href).sort()).toEqual([...hrefs].sort());
      expect(items[0].href).toBe(hrefs[0]);
    });
    it(`${role} groups are contiguous and named`, () => {
      const items = getNavItemsForRole(role as UserRole);
      const seen: string[] = [];
      items.forEach((_, i) => {
        const m = computeItemModule(items, i);
        if (seen[seen.length - 1] !== m) {
          expect(seen).not.toContain(m); // a module never reappears after another
          seen.push(m);
        }
      });
    });
  }

  it("a saved legacy module hides the groups it was split into, and nothing else", () => {
    expect(migrateHiddenModules("HOD", ["Department"]).sort()).toEqual(["Academics", "Department"]);
    expect(migrateHiddenModules("PRINCIPAL", ["Academic Management"])).toContain("Academics");
    expect(migrateHiddenModules("PANEL_MEMBER", ["My Work"]).sort()).toEqual(["Academics", "Additional Duties", "My Work", "Students"]);
    // Renamed sections (Nov 2026): a college that hid the old name keeps it hidden under the new one.
    expect(migrateHiddenModules("PANEL_MEMBER", ["Students & Attendance"])).toContain("Students");
    expect(migrateHiddenModules("PANEL_MEMBER", ["Incharge Duties"])).toContain("Additional Duties");
    expect(migrateHiddenModules("PANEL_MEMBER", ["Leave & Attendance"])).toContain("My Leave & Attendance");
    expect(migrateHiddenModules("HOD", ["Hiring"])).toContain("Recruitment");
    expect(migrateHiddenModules("HOD", ["Budget & Purchase"])).toContain("Budget & Purchases");
    expect(migrateHiddenModules("PRINCIPAL", ["Hiring Pipeline"])).toContain("Recruitment");
    // The Dec 2026 regrouping mixes pages from several old groups, so it never hides a whole new group.
    expect(migrateHiddenModules("HOD", ["Approvals"])).not.toContain("Students");
    expect(migrateHiddenModules("PRINCIPAL", ["Staff & HR"])).not.toContain("Faculty & Staff");
    expect(migrateHiddenModules("HOD", [])).toEqual([]);
  });
});

describe("regrouped by who a page is about (Dec 2026)", () => {
  it("HOD: Students, Faculty, Academics, Department, then budget, recruitment, own work", async () => {
    const { groupNavItems } = await import("./navGroups");
    const titles = groupNavItems(getNavItemsForRole("HOD")).map((g) => g.title);
    expect(titles).toEqual([null, "Students", "Faculty", "Academics", "Department", "Budget & Purchases", "Recruitment", "My Work", "Personal"]);
  });

  it("Principal / VP: Students, Faculty & Staff, Academics, Recruitment, Finance, Administration, My Work", async () => {
    const { groupNavItems } = await import("./navGroups");
    for (const role of ["PRINCIPAL", "VICE_PRINCIPAL"] as const) {
      expect(groupNavItems(getNavItemsForRole(role)).map((g) => g.title))
        .toEqual(role === "VICE_PRINCIPAL"
          ? [null, "Students", "Faculty & Staff", "Academics", "Recruitment", "Finance", "Administration", "My Work"]
          : [null, "Students", "Faculty & Staff", "Academics", "Recruitment", "Finance", "Administration", "My Work"]);
    }
  });

  it("Student: its own groups, and a hidden old group keeps exactly its pages hidden", async () => {
    const { groupNavItems } = await import("./navGroups");
    const { hiddenItemsFromMovedModules } = await import("./navConfig");
    expect(groupNavItems(getNavItemsForRole("STUDENT")).map((g) => g.title))
      .toEqual([null, "Academic", "Examinations", "Fees Payment", "Permission Management", "Counselling", "Campus Life", "Personal"]);
    expect(hiddenItemsFromMovedModules("STUDENT", ["Resources"]).sort())
      .toEqual(["/student/certificates", "/student/documents", "/student/library", "/student/profile", "/student/shows"]);
    expect(migrateHiddenModules("STUDENT", ["Academics"])).toEqual(["Academics"]);
  });

  it("a page a college hid by its old group stays hidden - only that page, never its new neighbours", async () => {
    const { hiddenItemsFromMovedModules } = await import("./navConfig");
    // HOD hid "Approvals": its pages stay hidden wherever they moved; the rest of Students / Faculty stays visible.
    const hod = hiddenItemsFromMovedModules("HOD", ["Approvals"]).sort();
    expect(hod).toEqual(expect.arrayContaining(["/hod/leave-approvals", "/hod/student-permissions", "/hod/certificate-requests", "/hod/incident-record"]));
    expect(hod).not.toContain("/hod/students");
    expect(hod).not.toContain("/hod/faculty");
    // HOD hid "Department": Faculty / Students pages moved out of it stay hidden; Department's own setup stays hidden as a group.
    expect(hiddenItemsFromMovedModules("HOD", ["Department"])).toEqual(expect.arrayContaining(["/hod/students", "/hod/counselling", "/hod/faculty"]));
    expect(migrateHiddenModules("HOD", ["Department"])).toContain("Department");
    // Principal hid "Staff & HR": Faculty, Profile Completion and Circulars stay hidden; Role Assignments does not.
    const pr = hiddenItemsFromMovedModules("PRINCIPAL", ["Staff & HR"]);
    expect(pr).toEqual(expect.arrayContaining(["/principal/faculty", "/principal/faculty/profile-completion", "/principal/circulars"]));
    expect(pr).not.toContain("/principal/role-assignments");
    // Older names still carry through (Payroll & Budget -> Finance pages).
    expect(hiddenItemsFromMovedModules("PRINCIPAL", ["Payroll & Budget"])).toEqual(expect.arrayContaining(["/principal/budget", "/principal/payroll"]));
    expect(hiddenItemsFromMovedModules("HOD", [])).toEqual([]);
  });

  it("every page hidden through an old group before is still hidden after (HOD, Principal, VP)", async () => {
    const { hiddenItemsFromMovedModules, isPathHidden } = await import("./navConfig");
    const OLD: Record<string, Record<string, string[]>> = {
      HOD: {
        Department: ["/hod/faculty", "/hod/faculty/profile-completion", "/hod/sections", "/hod/students", "/hod/counselling", "/hod/settings/sub-departments", "/hod/settings/designations", "/hod/settings", "/hod/settings/department-office"],
        Approvals: ["/hod/leave-approvals", "/hod/leave-history", "/hod/student-permissions", "/hod/certificate-requests", "/hod/incident-record"],
        "Attendance & Leave": ["/hod/faculty-attendance", "/hod/attendance-reports", "/hod/student-attendance-import", "/hod/leave/profiles"],
      },
      PRINCIPAL: {
        "Staff & HR": ["/principal/faculty", "/principal/faculty/profile-completion", "/principal/circulars"],
        "Leave & Attendance": ["/principal/leave-approvals", "/principal/leave-history", "/principal/student-permissions", "/principal/attendance-report", "/principal/attendance-reports"],
        "Budget & Purchase": ["/principal/budget", "/principal/payroll", "/principal/budget/report", "/principal/purchase-clearance", "/principal/indents"],
        Personal: ["/principal/attendance", "/principal/leave", "/principal/payslips", "/payslips"],
      },
    };
    for (const [role, groups] of Object.entries(OLD)) {
      for (const [group, hrefs] of Object.entries(groups)) {
        const modules = migrateHiddenModules(role as UserRole, [group]);
        const items = hiddenItemsFromMovedModules(role as UserRole, modules);
        for (const h of hrefs) {
          if (!getNavItemsForRole(role as UserRole).some((i) => i.href === h)) continue;
          expect(isPathHidden(h, role as UserRole, modules, items), `${role} ${group} ${h}`).toBe(true);
        }
      }
    }
  });

  it("Principal / VP: Monthly Report and Meetings sit in Academics before Mid Timetable, and stay hidden for a college that hid Students", async () => {
    const { groupNavItems } = await import("./navGroups");
    const { hiddenItemsFromMovedModules } = await import("./navConfig");
    for (const role of ["PRINCIPAL", "VICE_PRINCIPAL"] as const) {
      const groups = groupNavItems(getNavItemsForRole(role));
      const students = groups.find((g) => g.title === "Students")!.items.map((i) => i.href);
      const academics = groups.find((g) => g.title === "Academics")!.items.map((i) => i.href);
      expect(students).not.toContain("/principal/monthly-report");
      expect(students).not.toContain("/principal/meetings");
      const mid = academics.indexOf("/principal/mid-timetable");
      expect(academics.slice(mid - 2, mid)).toEqual(["/principal/monthly-report", "/principal/meetings"]);
      expect(hiddenItemsFromMovedModules(role, ["Students"])).toEqual(
        expect.arrayContaining(["/principal/monthly-report", "/principal/meetings"]),
      );
    }
    // The Principal's calendar is the item right before them.
    const principal = groupNavItems(getNavItemsForRole("PRINCIPAL")).find((g) => g.title === "Academics")!.items.map((i) => i.href);
    expect(principal[principal.indexOf("/principal/monthly-report") - 1]).toBe("/principal/semester-changeover");
  });

  it("HOD: Monthly Report and Meetings sit in Academics right after Academic Calendar", async () => {
    const { groupNavItems } = await import("./navGroups");
    const { hiddenItemsFromMovedModules } = await import("./navConfig");
    const groups = groupNavItems(getNavItemsForRole("HOD"));
    const students = groups.find((g) => g.title === "Students")!.items.map((i) => i.href);
    const academics = groups.find((g) => g.title === "Academics")!.items.map((i) => i.href);
    expect(students).not.toContain("/hod/monthly-report");
    expect(students).not.toContain("/hod/meetings");
    const cal = academics.indexOf("/hod/academic-calendar");
    expect(academics.slice(cal + 1, cal + 3)).toEqual(["/hod/monthly-report", "/hod/meetings"]);
    expect(hiddenItemsFromMovedModules("HOD", ["Students"])).toEqual(
      expect.arrayContaining(["/hod/monthly-report", "/hod/meetings"]),
    );
  });
});

describe("groupNavItems", () => {
  it("a section that repeats the one just above continues that group (two pages that each carry it because either can be hidden)", async () => {
    const { groupNavItems } = await import("./navGroups");
    const item = (href: string, section?: string) => ({ label: href, href, iconName: "Building2", roles: ["STUDENT"], ...(section ? { section } : {}) }) as never;
    const groups = groupNavItems([item("/a"), item("/b", "Campus Life"), item("/c", "Campus Life"), item("/d", "Personal"), item("/e", "Campus Life")]);
    expect(groups.map((g) => [g.title, g.items.length])).toEqual([[null, 1], ["Campus Life", 2], ["Personal", 1], ["Campus Life", 1]]);
  });
});
