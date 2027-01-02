import { departmentOfContext, hodContextKey } from "@/lib/roles/activeHodDepartment";
import type { UserRole } from "@/types";
import { ROLE_LABELS } from "@/types";
import { isCollegeAdminRole, toCollegeAdminPath } from "@/lib/auth/collegeAdminPaths";

// ─── Location-level nav ────────────────────────────────────────────────────

export interface NavItem {
  label: string;
  href: string;
  iconName: string;
  roles: UserRole[];
  badge?: string;
  section?: string; // optional section header rendered above this item
  // Which functional module this item belongs to (e.g. "timetable-incharge",
  // "lab-batches", "teaching-load", "assignment-requests"). When a faculty
  // member has assigned modules, only items whose module is in their
  // assignment list are shown (personal items always visible). Leave
  // unset for items that are always visible regardless of assignments.
  module?: string;
  // The Super Admin Nav Visibility setting stores hidden modules BY NAME. When an item
  // moves to a differently-named section, its previous module name goes here so a
  // college's saved hidden-module list keeps hiding it (see migrateHiddenModules).
  legacyModule?: string | string[];
  // Regrouped by WHO a page is about (Dec 2026: Students / Faculty / Academics / Department): the module names this
  // item sat under before. Unlike legacyModule (which hides the whole new module), a college that hid any of these
  // keeps THIS item hidden on its own (hiddenItemsFromMovedModules) - the new groups mix items from several old
  // ones, so hiding a whole new group would also hide pages the college left visible.
  movedFrom?: string[];
  // Hides this item for a login whose real, un-normalized role (FMSUser.realRole)
  // is one of these - even though `roles` above still matches its normalized
  // `role`. Exists for COLLEGE_ADMIN, which reads as "PRINCIPAL" in `role`
  // everywhere (see FMSUser.realRole) but must not see a specific Principal-only
  // item. Leave unset for every ordinary item - this is a narrow exception, not
  // a general per-item permission system (that's filterVisibleNavItems' own
  // hiddenModules/hiddenItems).
  hideForRealRoles?: UserRole[];
  // The inverse of hideForRealRoles: shows this item ONLY for a login whose
  // real, un-normalized role (FMSUser.realRole) is one of these, even though
  // `roles` above matches its normalized `role` more broadly - for an item
  // that must stay invisible to an ordinary Principal, say, who shares the
  // same normalized "PRINCIPAL" role as a College Admin. No item uses it at
  // present: the one that did, College Admin's "Reset Member Password", was
  // removed when resetting passwords became the Webmaster's alone (see
  // webmaster/users). Leave unset for every ordinary item.
  showOnlyForRealRoles?: UserRole[];
  // A personal page (see isPersonalNavItem) that is also part of the position's work, so a seat's own
  // menu keeps it - e.g. Work Adjustments, where an HOD arranges their faculty's classes.
  keepInSeat?: boolean;
}

// A nav item is "active" if its href exactly matches the current path, or —
// only when no other item in the same list matches exactly — if it's a
// prefix of the path (so a detail/sub-page without its own nav entry still
// highlights its parent). The exact-match guard prevents a shorter href
// (e.g. "/super-admin/users") from also lighting up when a sibling item's
// href (e.g. "/super-admin/users/new") is the one that exactly matches.
const SUB_PAGE_PARENT: Record<string, string> = {
  "/hod/supporting-staff": "/hod/faculty", // tab of the Staff Profiles page
  "/hod/assignment-requests": "/hod/teaching-assignments", // button on the Teaching Assignments page
  "/unit-approvals/leave-register": "/unit-approvals/leave-register", // a person's history (else My Unit also prefix-matches)
  "/unit-approvals/leave-balances": "/unit-approvals/leave-balances",
  "/academics/course-structure": "/principal/courses", // Assign-subjects deep link from a department's semester chip
  "/exam-cell/question-banks": "/exam-cell/question-banks", // a deadline's progress / one bank (else "/exam-cell" Dashboard also prefix-matches)
  "/administration/hostel/students": "/administration/hostel",
  "/administration/hostel/allotments": "/administration/hostel",
  "/administration/hostel/caretakers": "/administration/hostel/wardens",
  "/deputy-chief-warden/rooms": "/deputy-chief-warden",
  "/deputy-chief-warden/allotments": "/deputy-chief-warden",
  "/deputy-chief-warden/students": "/deputy-chief-warden",
  "/deputy-chief-warden/caretakers": "/deputy-chief-warden/wardens",
  "/deputy-chief-warden/representatives": "/deputy-chief-warden/wardens",
  "/warden/rooms": "/warden",
  "/warden/allotments": "/warden",
  "/warden/students": "/warden",
  "/warden/caretakers": "/warden/representatives",
  "/hostel/incidents": "/hostel/students",
  "/finance/budget": "/finance/budget/report",
  // Tabs of the Holidays module.
  "/principal/holidays": "/principal/holiday-calendar",
  "/principal/classwork-suspended": "/principal/holiday-calendar",
  "/college-admin/holidays": "/college-admin/holiday-calendar",
  "/college-admin/classwork-suspended": "/college-admin/holiday-calendar",
  "/college-office/classwork-suspended": "/college-office/holidays",
};

// A home whose path every other page of the module sits under: lit only on the home itself, never by a sub-page.
const HOME_ONLY: ReadonlySet<string> = new Set(["/library"]);

export function isNavItemActive(item: NavItem, pathname: string, allItems: NavItem[]): boolean {
  if (pathname === item.href) return true;
  // Pages reached from a button/tab on another page have no sidebar item of
  // their own - they highlight that page's item instead (and nothing else).
  for (const [subPage, parentHref] of Object.entries(SUB_PAGE_PARENT)) {
    if (pathname === subPage || pathname.startsWith(subPage + "/")) return item.href === parentHref;
  }
  if (allItems.some((i) => i.href === pathname)) return false;
  return item.href !== "/" && !HOME_ONLY.has(item.href) && pathname.startsWith(item.href + "/");
}

// Roles whose own hiring-pipeline board (PipelineBoard.tsx / PrincipalPipelineBoard.tsx)
// already links straight into panel scoring ("Monitor Panel Scoring →") - they don't
// need the dynamic "My Interviews" nav item Sidebar/MobileDrawer inject for every other
// role that gets added to a panel (e.g. Principal/VP are default members on every batch).
export const ROLES_WITH_EMBEDDED_PANEL_ACCESS: ReadonlySet<UserRole> = new Set([
  "PRINCIPAL",
  "VICE_PRINCIPAL",
  "HOD",
]);

export const NAV_ITEMS: NavItem[] = [
  // Management
  { label: "Dashboard", href: "/management/dashboard", iconName: "LayoutDashboard", roles: ["MANAGEMENT"] },
  { label: "Locations", href: "/management/locations", iconName: "MapPin", roles: ["MANAGEMENT"], section: "Organization" },
  { label: "Add Administrator", href: "/management/users/new", iconName: "UserPlus", roles: ["MANAGEMENT"] },
  { label: "Faculty Details", href: "/management/faculty", iconName: "UsersRound", roles: ["MANAGEMENT"] },
  { label: "Role Assignments", href: "/management/role-assignments", iconName: "UserCog", roles: ["MANAGEMENT"] },
  { label: "Attendance", href: "/management/attendance", iconName: "ClipboardCheck", roles: ["MANAGEMENT"] },
  { label: "Budget", href: "/management/budget", iconName: "PiggyBank", roles: ["MANAGEMENT"], section: "Budget Management" },
  { label: "Budget History", href: "/management/indents", iconName: "ClipboardList", roles: ["MANAGEMENT"] },
  { label: "Emergency Requests", href: "/management/emergency-indents", iconName: "AlertCircle", roles: ["MANAGEMENT"] },
  { label: "Leave Approvals", href: "/management/leave-approvals", iconName: "CalendarClock", roles: ["MANAGEMENT"], section: "HR" },
  { label: "Fee Concessions", href: "/management/fee-concessions", iconName: "HandCoins", roles: ["MANAGEMENT"], section: "Student Fees" },
  { label: "Meetings", href: "/management/meetings", iconName: "Users", roles: ["MANAGEMENT"] },
  { label: "My Profile", href: "/management/profile", iconName: "UserCircle", roles: ["MANAGEMENT"], section: "Personal" },

  // Super Admin
  { label: "Dashboard", href: "/super-admin", iconName: "LayoutDashboard", roles: ["SUPER_ADMIN"] },
  { label: "Locations", href: "/super-admin/locations", iconName: "MapPin", roles: ["SUPER_ADMIN"], section: "Organization" },
  { label: "Colleges", href: "/super-admin/colleges", iconName: "Building2", roles: ["SUPER_ADMIN"] },
  { label: "All Users", href: "/super-admin/users", iconName: "Users", roles: ["SUPER_ADMIN"], section: "Users" },
  { label: "Add User", href: "/super-admin/users/new", iconName: "UserPlus", roles: ["SUPER_ADMIN"] },
  { label: "Role Assignments", href: "/super-admin/role-assignments", iconName: "UserCog", roles: ["SUPER_ADMIN"] },
  { label: "Staff Profile Completion Statistics", href: "/super-admin/faculty-profile-completion", iconName: "ClipboardCheck", roles: ["SUPER_ADMIN"], section: "Reports" },
  { label: "Audit Logs", href: "/super-admin/audit-logs", iconName: "ScrollText", roles: ["SUPER_ADMIN"], section: "System" },
  { label: "Settings", href: "/super-admin/settings", iconName: "Settings2", roles: ["SUPER_ADMIN"] },
  { label: "Leave Policy", href: "/super-admin/leave-policy", iconName: "CalendarClock", roles: ["SUPER_ADMIN"] },

  // Administration
  { label: "Dashboard", href: "/administration", iconName: "LayoutDashboard", roles: ["ADMINISTRATION"] },
  { label: "Staff & Role Assignments", href: "/administration/users", iconName: "Users", roles: ["ADMINISTRATION"], section: "Management" },
  { label: "Colleges", href: "/administration/colleges", iconName: "Building2", roles: ["ADMINISTRATION"] },
  // Campus units (Admission Hub ...) whose members are faculty / students of the campus colleges (lib/functionalUnits).
  { label: "Functional Units", href: "/administration/functional-units", iconName: "Building", roles: ["ADMINISTRATION"] },
  { label: "Hiring Requests", href: "/administration/vacancies", iconName: "ClipboardList", roles: ["ADMINISTRATION"], section: "Hiring" },
  { label: "Interview Plans", href: "/administration/interviews", iconName: "CalendarCheck", roles: ["ADMINISTRATION"] },
  { label: "Offer Letters", href: "/administration/offers", iconName: "FileText", roles: ["ADMINISTRATION"] },
  { label: "Hostel Overview", href: "/administration/hostel", iconName: "Building2", roles: ["ADMINISTRATION"], section: "Campus Life Management" },
  { label: "Wardens & Reps", href: "/administration/hostel/wardens", iconName: "UserCog", roles: ["ADMINISTRATION"] },
  { label: "Asset Management", href: "/administration/hostel/assets", iconName: "PackageCheck", roles: ["ADMINISTRATION"] },
  { label: "Incident Reports", href: "/administration/hostel/incidents", iconName: "AlertCircle", roles: ["ADMINISTRATION"] },
  { label: "My Profile", href: "/administration/profile", iconName: "UserCircle", roles: ["ADMINISTRATION"], section: "Personal" },
  { label: "Settings", href: "/administration/settings", iconName: "Settings2", roles: ["ADMINISTRATION"], section: "System" },

  // HR Admin
  { label: "Dashboard", href: "/hr-admin", iconName: "LayoutDashboard", roles: ["HR_ADMIN"] },
  { label: "Hiring Requests", href: "/hr-admin/vacancies", iconName: "ClipboardPlus", roles: ["HR_ADMIN"], section: "Hiring" },
  { label: "Candidates", href: "/hr-admin/candidates", iconName: "Users", roles: ["HR_ADMIN"] },
  { label: "Interviews", href: "/hr-admin/interviews", iconName: "CalendarCheck", roles: ["HR_ADMIN"] },
  { label: "Offer Letters", href: "/hr-admin/offers", iconName: "FileText", roles: ["HR_ADMIN"] },
  { label: "My Profile", href: "/hr-admin/profile", iconName: "UserCircle", roles: ["HR_ADMIN"], section: "Personal" },

  // Admin Office
  { label: "Dashboard", href: "/admin-office", iconName: "LayoutDashboard", roles: ["ADMIN_OFFICE"] },
  { label: "Vacancies", href: "/admin-office/vacancies", iconName: "ClipboardList", roles: ["ADMIN_OFFICE"] },
  { label: "My Profile", href: "/admin-office/profile", iconName: "UserCircle", roles: ["ADMIN_OFFICE"], section: "Personal" },

  // Placement Department
  { label: "Dashboard", href: "/placement-dept", iconName: "LayoutDashboard", roles: ["PLACEMENT_DEPT"] },
  { label: "Student Profiles", href: "/placement-dept/student-profiles", iconName: "GraduationCap", roles: ["PLACEMENT_DEPT"] },
  { label: "Budget", href: "/placement-dept/budget", iconName: "PiggyBank", roles: ["PLACEMENT_DEPT"], section: "Finance" },
  { label: "My Profile", href: "/placement-dept/profile", iconName: "UserCircle", roles: ["PLACEMENT_DEPT"], section: "Personal" },
  { label: "My Leave", href: "/placement-dept/leave", iconName: "CalendarClock", roles: ["PLACEMENT_DEPT"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["PLACEMENT_DEPT"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["PLACEMENT_DEPT"] },
  { label: "Certificate Requests", href: "/placement-dept/certificate-requests", iconName: "FileCheck", roles: ["PLACEMENT_DEPT"] },

  // Library
  { label: "Dashboard", href: "/library", iconName: "LayoutDashboard", roles: ["LIBRARY"] },
  { label: "Staff Attendance", href: "/library/staff-attendance", iconName: "ClipboardCheck", roles: ["LIBRARY"] },
  { label: "Import Attendance", href: "/library/attendance-import", iconName: "Upload", roles: ["LIBRARY"] },
  { label: "Book Catalog", href: "/library/books", iconName: "BookOpen", roles: ["LIBRARY"], section: "Library Management" },
  { label: "Loans", href: "/library/loans", iconName: "Undo2", roles: ["LIBRARY"] },
  { label: "Reservations", href: "/library/reservations", iconName: "Clock", roles: ["LIBRARY"] },
  { label: "Staff", href: "/library/staff", iconName: "Users", roles: ["LIBRARY"] },
  { label: "My Unit", href: "/unit-approvals", iconName: "UsersRound", roles: ["LIBRARY"] },
  { label: "Leave Approvals", href: "/unit-approvals/leave", iconName: "CalendarClock", roles: ["LIBRARY"] },
  { label: "Leave Register", href: "/unit-approvals/leave-register", iconName: "History", roles: ["LIBRARY"] },
  { label: "Manage Leave Balances", href: "/unit-approvals/leave-balances", iconName: "ClipboardList", roles: ["LIBRARY"] },
  { label: "Library Configs", href: "/library/configs", iconName: "Settings2", roles: ["LIBRARY"] },
  { label: "Budget", href: "/library/budget", iconName: "PiggyBank", roles: ["LIBRARY"], section: "Finance" },
  { label: "Indents", href: "/library/indents", iconName: "ShoppingCart", roles: ["LIBRARY"] },
  { label: "Purchase Clearance", href: "/library/purchase-clearance", iconName: "Receipt", roles: ["LIBRARY"] },
  { label: "Circulars", href: "/library/circulars", iconName: "Megaphone", roles: ["LIBRARY"], section: "Administration" },
  { label: "Holidays", href: "/library/holidays", iconName: "CalendarDays", roles: ["LIBRARY"] },
  { label: "Visitor Passes", href: "/visitor-passes", iconName: "DoorOpen", roles: ["LIBRARY"] },
  { label: "My Profile", href: "/library/profile", iconName: "UserCircle", roles: ["LIBRARY"], section: "Personal" },
  { label: "My Leave", href: "/library/leave", iconName: "CalendarClock", roles: ["LIBRARY"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["LIBRARY"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["LIBRARY"] },
  { label: "My Attendance", href: "/library/attendance", iconName: "ClipboardCheck", roles: ["LIBRARY"], section: "My Work" },

  // Hostel
  { label: "Dashboard", href: "/hostel", iconName: "LayoutDashboard", roles: ["HOSTEL"] },
  { label: "Hostel Students", href: "/hostel/students", iconName: "Users", roles: ["HOSTEL"], section: "Hostel" },
  { label: "Budget", href: "/hostel/budget", iconName: "PiggyBank", roles: ["HOSTEL"], section: "Finance" },
  { label: "My Profile", href: "/hostel/profile", iconName: "UserCircle", roles: ["HOSTEL"], section: "Personal" },
  { label: "My Leave", href: "/hostel/leave", iconName: "CalendarClock", roles: ["HOSTEL"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["HOSTEL"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["HOSTEL"] },
  { label: "Certificate Requests", href: "/hostel/certificate-requests", iconName: "FileCheck", roles: ["HOSTEL"] },

  // College Accounts
  { label: "Dashboard", href: "/college-accounts", iconName: "LayoutDashboard", roles: ["COLLEGE_ACCOUNTS"] },
  { label: "Hiring Journey", href: "/college-accounts/hiring", iconName: "FolderOpen", roles: ["COLLEGE_ACCOUNTS"], section: "Hiring" },
  { label: "Candidates", href: "/college-accounts/candidates", iconName: "UserCog", roles: ["COLLEGE_ACCOUNTS"] },
  { label: "Certificates", href: "/certificates", iconName: "FileCheck", roles: ["COLLEGE_ACCOUNTS"], section: "Students" },
  { label: "My Profile", href: "/college-accounts/profile", iconName: "UserCircle", roles: ["COLLEGE_ACCOUNTS"], section: "Personal" },
  { label: "My Leave", href: "/college-accounts/leave", iconName: "CalendarClock", roles: ["COLLEGE_ACCOUNTS"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["COLLEGE_ACCOUNTS"] },

  // Exam Cell - grouped by job (was one ungrouped "General" list; `legacyModule`
  // carries a module the Super Admin hid across the split).
  { label: "Dashboard", href: "/exam-cell", iconName: "LayoutDashboard", roles: ["EXAM_CELL"] },
  { label: "Mid Configuration", href: "/exam-cell/mid-configuration", iconName: "Settings2", roles: ["EXAM_CELL"], section: "Mid Exams", legacyModule: "General" },
  { label: "Mid Timings & Dates", href: "/exam-cell/mid-timings", iconName: "CalendarRange", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Mid Timetable", href: "/exam-cell/mid-timetable", iconName: "CalendarDays", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Mid Question Bank", href: "/exam-cell/question-banks", iconName: "BookOpenCheck", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Mid Question Paper", href: "/exam-cell/mid-question-paper", iconName: "FileText", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Mid Marks", href: "/exam-cell/mid-marks", iconName: "ClipboardCheck", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "CIE", href: "/exam-cell/cea", iconName: "ClipboardList", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Exam Rooms", href: "/exam-cell/exam-rooms", iconName: "DoorOpen", roles: ["EXAM_CELL"], section: "Exam Conduct", legacyModule: "General" },
  { label: "Exam Seating", href: "/exam-cell/seating", iconName: "Armchair", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Invigilation", href: "/exam-cell/invigilation", iconName: "UserCheck", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Timetable View", href: "/exam-cell/timetable-view", iconName: "CalendarDays", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Semester Results", href: "/exam-cell/semester-results", iconName: "GraduationCap", roles: ["EXAM_CELL"], section: "Results", legacyModule: "General" },
  { label: "Result Rules", href: "/exam-cell/result-rules", iconName: "Settings2", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Results Analysis", href: "/exam-cell/results-analysis", iconName: "BarChart3", roles: ["EXAM_CELL"], legacyModule: "General" },
  // Shown only where the Super Admin switched exam fees on (nav-visibility hides it elsewhere).
  { label: "Exam Fees", href: "/exam-cell/exam-fees", iconName: "IndianRupee", roles: ["EXAM_CELL"], legacyModule: "General" },
  // Replaces the No Due prototype's "PC & CMM Requests" (that page still opens for its old records).
  { label: "Certificates", href: "/certificates", iconName: "FileCheck", roles: ["EXAM_CELL"], section: "Student Services", legacyModule: "General" },
  { label: "Attendance Reports", href: "/exam-cell/attendance-report", iconName: "BarChart3", roles: ["EXAM_CELL"], section: "Attendance", legacyModule: "General" },
  { label: "Import Attendance", href: "/exam-cell/attendance-import", iconName: "Upload", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Staff Attendance", href: "/exam-cell/staff-attendance", iconName: "ClipboardCheck", roles: ["EXAM_CELL"], legacyModule: "General" },
  // Circulars, Notices and Letters on the college letterhead, received and sent: the same flow as the College Office (the sender approves, then it is published).
  // This replaces the old upload-only "Circulars" page (/exam-cell/circulars), which is no longer in the menu.
  { label: "Circulars", href: "/exam-cell/official-documents", iconName: "Megaphone", roles: ["EXAM_CELL"], section: "Communication", legacyModule: "General" },
  { label: "Exam Cell Guidelines", href: "/exam-cell/guidelines", iconName: "BookOpen", roles: ["EXAM_CELL"], legacyModule: "General" },
  { label: "Budget", href: "/exam-cell/budget", iconName: "PiggyBank", roles: ["EXAM_CELL"], section: "Finance" },
  { label: "My Profile", href: "/exam-cell/profile", iconName: "UserCircle", roles: ["EXAM_CELL"], section: "Personal" },
  { label: "My Leave", href: "/exam-cell/leave", iconName: "CalendarClock", roles: ["EXAM_CELL"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["EXAM_CELL"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["EXAM_CELL"] },
  { label: "My Attendance", href: "/exam-cell/attendance", iconName: "ClipboardCheck", roles: ["EXAM_CELL"], legacyModule: "My Work" },

  // Location Staff Admin
  { label: "Dashboard", href: "/location-staff-admin", iconName: "LayoutDashboard", roles: ["LOCATION_STAFF_ADMIN"] },
  { label: "Gates", href: "/location-staff-admin/locations", iconName: "MapPin", roles: ["LOCATION_STAFF_ADMIN", "ADMINISTRATION"], section: "Location Staff" },
  { label: "Departments", href: "/location-staff-admin/departments", iconName: "Building2", roles: ["LOCATION_STAFF_ADMIN", "ADMINISTRATION"], section: "Location Staff" },
  { label: "Shifts", href: "/location-staff-admin/shifts", iconName: "Clock", roles: ["LOCATION_STAFF_ADMIN", "ADMINISTRATION"], section: "Location Staff" },
  { label: "Attendance", href: "/location-staff-admin/attendance", iconName: "ClipboardCheck", roles: ["LOCATION_STAFF_ADMIN", "ADMINISTRATION"], section: "Location Staff" },
  { label: "Reports", href: "/location-staff-admin/reports", iconName: "BarChart3", roles: ["LOCATION_STAFF_ADMIN", "ADMINISTRATION"], section: "Location Staff" },
  { label: "Leave Requests", href: "/location-staff-admin/leave", iconName: "CalendarClock", roles: ["LOCATION_STAFF_ADMIN", "ADMINISTRATION"], section: "Location Staff" },
  { label: "My Profile", href: "/location-staff-admin/profile", iconName: "UserCircle", roles: ["LOCATION_STAFF_ADMIN"], section: "Personal" },

  // Location Dept Head
  { label: "Dashboard", href: "/location-dept-head", iconName: "LayoutDashboard", roles: ["LOCATION_DEPT_HEAD"] },
  { label: "Staff Roster", href: "/location-dept-head/staff", iconName: "UsersRound", roles: ["LOCATION_DEPT_HEAD"], section: "Department Staff" },
  { label: "Daily Attendance", href: "/location-dept-head/attendance", iconName: "ClipboardCheck", roles: ["LOCATION_DEPT_HEAD"], section: "Department Staff" },
  { label: "Attendance Reports", href: "/location-dept-head/attendance/reports", iconName: "BarChart3", roles: ["LOCATION_DEPT_HEAD"], section: "Department Staff" },
  { label: "Leave Requests", href: "/location-dept-head/leave", iconName: "CalendarClock", roles: ["LOCATION_DEPT_HEAD"], section: "Department Staff" },
  { label: "Shift Schedule", href: "/location-dept-head/shifts", iconName: "Clock", roles: ["LOCATION_DEPT_HEAD"], section: "Department Staff" },
  { label: "Hiring Requests", href: "/location-dept-head/vacancies", iconName: "ClipboardPlus", roles: ["LOCATION_DEPT_HEAD"], section: "Hiring" },
  { label: "My Candidates", href: "/location-dept-head/candidates", iconName: "Users", roles: ["LOCATION_DEPT_HEAD"] },
  { label: "My Interviews", href: "/location-dept-head/interviews", iconName: "CalendarCheck", roles: ["LOCATION_DEPT_HEAD"] },
  { label: "My Profile", href: "/location-dept-head/profile", iconName: "UserCircle", roles: ["LOCATION_DEPT_HEAD"], section: "Personal" },

  // Vice Principal — own dashboard + General Admin Vacancies; everything else
  // is shared with Principal below (VICE_PRINCIPAL added to those roles arrays)
  // since the two roles carry equal authority per AGENTS.md.
  { label: "Dashboard", href: "/vice-principal", iconName: "LayoutDashboard", roles: ["VICE_PRINCIPAL"] },

  // Principal (shared with Vice Principal — see note above)
  // Full module set — Super Admin controls which modules/items are actually
  // visible per college via the Nav Visibility settings (filterVisibleNavItems).
  // Grouped by functional domain (see PRINCIPAL_DASHBOARD.md), not by data location.
  { label: "Dashboard", href: "/principal", iconName: "LayoutDashboard", roles: ["PRINCIPAL"] },
  // Grouped by who a page is about (Dec 2026, same layout as the HOD's): Students, Faculty & Staff, Academics,
  // Recruitment, Finance, Administration, My Work. `movedFrom` keeps each moved page hidden for a college that hid
  // its old group (see NavItem.movedFrom).
  // Promotion and Graduated Students live as sub-tabs (top-right pills) inside the Students page itself - see
  // PrincipalStudentsPage; /principal/promotions and /principal/graduates still work as direct routes.
  { label: "Students", href: "/principal/students", iconName: "GraduationCap", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], section: "Students", movedFrom: ["Academics", "Academic Management"] },
  { label: "Hostel Students", href: "/principal/hostel-students", iconName: "Building2", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Academics", "Academic Management"] },
  // Was "Attendance Reports": every class-attendance report (Students / Faculty not posted / Edit Attendance tabs) -
  // see principal/attendance-reports/page.tsx. The old routes still work standalone for existing links.
  { label: "Student Attendance", href: "/principal/attendance-reports", iconName: "CalendarRange", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Leave & Attendance", "Staff & HR Management"] },
  // The HOD Day Report for the whole college (Department picker) - principal/day-report/page.tsx.
  { label: "Day Report", href: "/principal/day-report", iconName: "CalendarDays", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  // WhatsApp messages to parents, whole college (automatic + HODs' Mid marks reports) - components/whatsapp/college.
  { label: "WhatsApp Notifications", href: "/principal/whatsapp", iconName: "MessageSquare", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  { label: "Counselling", href: "/principal/counselling", iconName: "UserCheck", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Academics", "Academic Management"] },
  { label: "Student Permissions", href: "/principal/student-permissions", iconName: "ShieldCheck", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Leave & Attendance", "Academic Management"] },
  // Day Scholars' gate passes across the college (view only).
  { label: "Student Gate Passes", href: "/principal/gate-passes", iconName: "DoorOpen", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  // The shared certificate workspace (approve / issue / register / setup of the configurable certificates).
  { label: "Certificates", href: "/certificates", iconName: "FileCheck", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Academics", "Academic Management"] },
  { label: "Staff Profiles", href: "/principal/faculty", iconName: "UsersRound", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], section: "Faculty & Staff", movedFrom: ["Staff & HR", "Staff & HR Management"] },
  { label: "Profile Completion", href: "/principal/faculty/profile-completion", iconName: "ClipboardCheck", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Staff & HR", "Staff & HR Management"] },
  // Was "Attendance": faculty / staff daily check-in / check-out (principal/attendance-report/page.tsx).
  { label: "Faculty Attendance", href: "/principal/attendance-report", iconName: "ClipboardCheck", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Leave & Attendance", "Staff & HR Management"] },
  // Read-only daily attendance of every supporting staff member (all units): who is in, late or on leave today.
  { label: "Staff Attendance", href: "/principal/staff-attendance", iconName: "ClipboardCheck", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  // Approve adding this college's faculty (after their HOD) to a campus Functional Unit; who is in which unit.
  { label: "Functional Units", href: "/principal/functional-units", iconName: "Building", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Students"] },
  // Deciding a leave request is Principal/VP authority, not College Admin's -
  // see the matching guard in api/leave/applications/[id]/route.ts.
  { label: "Leave Approvals", href: "/principal/leave-approvals", iconName: "CalendarClock", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], hideForRealRoles: ["COLLEGE_ADMIN"], movedFrom: ["Leave & Attendance", "Staff & HR Management"] },
  { label: "Event Requests", href: "/principal/event-requests", iconName: "CalendarCheck", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Leave & Attendance", "Staff & HR Management"] },
  { label: "Events", href: "/principal/events", iconName: "CalendarCheck", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  { label: "Event Management", href: "/principal/cells", iconName: "Layers", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  { label: "Leave Register", href: "/principal/leave-history", iconName: "History", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], hideForRealRoles: ["COLLEGE_ADMIN"], movedFrom: ["Leave & Attendance", "Staff & HR Management"] },
  { label: "Courses & Departments", href: "/principal/courses", iconName: "GraduationCap", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], section: "Academics", legacyModule: "Academic Management" },
  { label: "Timetables", href: "/principal/timetable", iconName: "CalendarDays", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], legacyModule: "Academic Management" },
  // Labs of every department (the Principal / VP can manage any; the College Office sees the schedule only).
  { label: "Lab Schedule", href: "/principal/labs", iconName: "FlaskConical", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  { label: "Holidays", href: "/principal/holiday-calendar", iconName: "CalendarDays", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], legacyModule: "Academic Management" },
  // The academic calendar and, taken from it, each semester's Semester Start / Class-Work Start / Class-Work End / Semester End
  // per course-year (Principal and College Admin set them).
  { label: "Academic Calendar", href: "/principal/semester-changeover", iconName: "CalendarRange", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], legacyModule: "Academic Management" },
  // Monthly Report and Meetings sit under Academics (between the calendar and the Mid Timetable); they used to be
  // under Students, so `movedFrom: ["Students"]` keeps them hidden for a college that hid that group.
  // Departments' Monthly Reports, department-wise / consolidated - components/monthlyReport.
  { label: "Monthly Report", href: "/principal/monthly-report", iconName: "FileText", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Students"] },
  // HOD meeting requests (accept / decline / propose a time) and the college meeting history - components/meetings.
  { label: "Meetings", href: "/principal/meetings", iconName: "Users", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Students"] },
  { label: "Mid Timetable", href: "/principal/mid-timetable", iconName: "CalendarRange", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], legacyModule: "Academic Management" },
  { label: "Internal Marks", href: "/principal/internal-marks", iconName: "ClipboardCheck", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], legacyModule: "Academic Management" },
  { label: "Results Analysis", href: "/principal/results-analysis", iconName: "BarChart3", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], legacyModule: "Academic Management" },
  { label: "Subject Feedback", href: "/principal/subject-feedback", iconName: "MessageSquare", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], legacyModule: "Academic Management" },
  // Panel Scoring and Appointment Letters are folded into the Hiring Requests pipeline's own status badges/actions
  // (see PrincipalPipelineBoard.tsx). Vacancy/interview/candidate decisions are Principal / Vice Principal only -
  // College Admin enters data but never decides (NavItem.hideForRealRoles + the vacancy / hiring API guards).
  { label: "Hiring Requests", href: "/principal/vacancies", iconName: "ClipboardList", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], section: "Recruitment", hideForRealRoles: ["COLLEGE_ADMIN"], legacyModule: "Hiring Pipeline" },
  { label: "General Admin Vacancies", href: "/principal/vacancies/general-admin", iconName: "ClipboardPlus", roles: ["VICE_PRINCIPAL"] },
  // Budget-cycle and budget-request approval is Principal/VP decision authority, not College Admin's - see the
  // matching guards in api/college/budget-cycles/[id] and api/college/budget-requests/[id].
  { label: "Budget", href: "/principal/budget", iconName: "PiggyBank", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], section: "Finance", hideForRealRoles: ["COLLEGE_ADMIN"], movedFrom: ["Budget & Purchase", "Payroll & Budget"] },
  { label: "Budget Report", href: "/principal/budget/report", iconName: "FileText", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], hideForRealRoles: ["COLLEGE_ADMIN"], movedFrom: ["Budget & Purchase", "Payroll & Budget"] },
  { label: "Indents", href: "/principal/indents", iconName: "ClipboardList", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], hideForRealRoles: ["COLLEGE_ADMIN"], movedFrom: ["Budget & Purchase", "Payroll & Budget"] },
  // Only ever shows the Principal/VP's OWN emergency purchase requests - not something College Admin raises.
  { label: "Purchase Clearance", href: "/principal/purchase-clearance", iconName: "Receipt", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], hideForRealRoles: ["COLLEGE_ADMIN"], movedFrom: ["Budget & Purchase", "Payroll & Budget"] },
  { label: "Payroll", href: "/principal/payroll", iconName: "Landmark", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], movedFrom: ["Budget & Purchase", "Payroll & Budget"] },
  { label: "Fee Dashboard", href: "/principal/fees", iconName: "IndianRupee", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  { label: "Fee Permissions", href: "/principal/fee-permissions", iconName: "CalendarClock", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  { label: "Circulars", href: "/principal/circulars", iconName: "Megaphone", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], section: "Administration", movedFrom: ["Staff & HR", "Staff & HR Management"] },
  // Read-only list of the incidents College Office / College Admin record (red dot = not opened yet). Also what a
  // College Admin sees while working as Principal - they record incidents only from "My Work".
  { label: "Incident Report", href: "/principal/incident-record", iconName: "ClipboardList", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  // Appoint people to seats (Principal, each HOD, Vice Principal, Academics, ...) - see types/roleSeats.ts.
  { label: "Role Assignments", href: "/principal/role-assignments", iconName: "UserCog", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  { label: "Audit Logs", href: "/principal/audit-logs", iconName: "History", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  { label: "Settings", href: "/principal/settings", iconName: "Settings2", roles: ["PRINCIPAL", "VICE_PRINCIPAL"] },
  // College Admin is a role-login, not one continuous employee (see administration/college-people): no personal HR
  // profile, attendance, or leave - its Name/Phone/password live in CollegeAdminAccountMenu. See hideForRealRoles.
  { label: "My Attendance", href: "/principal/attendance", iconName: "ClipboardCheck", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], section: "My Work", hideForRealRoles: ["COLLEGE_ADMIN"], movedFrom: ["Personal"] },
  { label: "My Leave", href: "/principal/leave", iconName: "CalendarClock", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], hideForRealRoles: ["COLLEGE_ADMIN"], movedFrom: ["Personal"] },
  // The Principal is never named as anyone's substitute/handover, so only the Vice Principal has requests here.
  { label: "Work Adjustments", href: "/leave/adjustments", iconName: "UserCheck", roles: ["VICE_PRINCIPAL"], movedFrom: ["Personal"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], hideForRealRoles: ["COLLEGE_ADMIN"], movedFrom: ["Personal"] },
  { label: "Visitor Passes", href: "/visitor-passes", iconName: "DoorOpen", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "My Profile", href: "/principal/profile", iconName: "UserCircle", roles: ["PRINCIPAL", "VICE_PRINCIPAL"], hideForRealRoles: ["COLLEGE_ADMIN"], movedFrom: ["Personal"] },

  // HOD
  // Full module set — Super Admin controls which modules/items are actually
  // visible per college via the Nav Visibility settings (filterVisibleNavItems).
  { label: "Dashboard", href: "/hod", iconName: "LayoutDashboard", roles: ["HOD"] },
  // Grouped by who a page is about (Dec 2026): Students, Faculty, Academics, Department (its own setup), then Budget,
  // Recruitment, My Work. `movedFrom` keeps each moved page hidden for a college that hid its old group.
  { label: "Students", href: "/hod/students", iconName: "GraduationCap", roles: ["HOD"], section: "Students", module: "students", movedFrom: ["Department"] },
  // Was "Attendance Reports": every class-attendance report (Students / Faculty not posted / Edit Attendance tabs) -
  // see hod/attendance-reports/page.tsx. The old report routes still work standalone for existing links.
  { label: "Student Attendance", href: "/hod/attendance-reports", iconName: "CalendarRange", roles: ["HOD"], module: "attendance", movedFrom: ["Attendance & Leave", "Approvals"] },
  { label: "Day Report", href: "/hod/day-report", iconName: "CalendarDays", roles: ["HOD"], module: "attendance" },
  { label: "Import Student Attendance", href: "/hod/student-attendance-import", iconName: "Upload", roles: ["HOD"], module: "attendance", movedFrom: ["Attendance & Leave", "Approvals"] },
  { label: "Counselling", href: "/hod/counselling", iconName: "UserCheck", roles: ["HOD"], module: "students", movedFrom: ["Department"] },
  { label: "Subject Feedback", href: "/hod/subject-feedback", iconName: "MessageSquare", roles: ["HOD"], module: "students" },
  // Circulars, Notices and Letters for the HOD's department: the same flow as the College Office (the sender approves, then it is published).
  { label: "Circulars", href: "/hod/circulars", iconName: "Megaphone", roles: ["HOD"] },
  // Parents' WhatsApp report (attendance + Mid marks), sent by the HOD on demand - only where switched on
  // (by the Super Admin, per college - lib/whatsapp/midReportConfig.ts; college/settings/nav-visibility hides it elsewhere).
  { label: "WhatsApp Notifications", href: "/hod/whatsapp", iconName: "MessageSquare", roles: ["HOD"], module: "students" },
  { label: "Student Permissions", href: "/hod/student-permissions", iconName: "ShieldCheck", roles: ["HOD"], movedFrom: ["Approvals"] },
  { label: "Student Gate Passes", href: "/hod/gate-passes", iconName: "DoorOpen", roles: ["HOD"] },
  { label: "Fee Dashboard", href: "/hod/fees", iconName: "IndianRupee", roles: ["HOD"] },
  { label: "Fee Permissions", href: "/hod/fee-permissions", iconName: "CalendarClock", roles: ["HOD"] },
  { label: "Certificate Requests", href: "/hod/certificate-requests", iconName: "FileCheck", roles: ["HOD"], movedFrom: ["Approvals"] },
  // No separate "Supporting Staff" item: it is a tab on the Faculty page
  // (hod/faculty/page.tsx), and isNavItemActive keeps Faculty highlighted there.
  { label: "Staff Profiles", href: "/hod/faculty", iconName: "UsersRound", roles: ["HOD"], section: "Faculty", movedFrom: ["Department"] },
  { label: "Profile Completion", href: "/hod/faculty/profile-completion", iconName: "ClipboardCheck", roles: ["HOD"], movedFrom: ["Department"] },
  // Was "Attendance": the department's daily check-in / check-out (hod/faculty-attendance/page.tsx, Import reached
  // via its own internal link).
  { label: "Faculty Attendance", href: "/hod/faculty-attendance", iconName: "ClipboardCheck", roles: ["HOD"], module: "attendance", movedFrom: ["Attendance & Leave", "Approvals"] },
  // Read-only daily attendance of the department's supporting staff.
  { label: "Staff Attendance", href: "/hod/staff-attendance", iconName: "ClipboardCheck", roles: ["HOD"], module: "attendance" },
  // Approve adding the department's faculty / students to a campus Functional Unit; who is in which unit.
  { label: "Functional Units", href: "/hod/functional-units", iconName: "Building", roles: ["HOD"], movedFrom: ["Students"] },
  { label: "Leave Approvals", href: "/hod/leave-approvals", iconName: "CalendarClock", roles: ["HOD"], module: "leave-approvals", movedFrom: ["Approvals"] },
  { label: "Work Adjustments", href: "/leave/adjustments", iconName: "UserCheck", roles: ["HOD"], keepInSeat: true, movedFrom: ["My Work"] },
  { label: "Event Requests", href: "/hod/event-requests", iconName: "CalendarCheck", roles: ["HOD"], movedFrom: ["Approvals"] },
  { label: "Events", href: "/hod/events", iconName: "CalendarCheck", roles: ["HOD"] },
  { label: "Event Management", href: "/hod/cells", iconName: "Layers", roles: ["HOD"] },
  { label: "Leave Register", href: "/hod/leave-history", iconName: "History", roles: ["HOD"], module: "leave-approvals", movedFrom: ["Approvals"] },
  { label: "Manage Leave Balances", href: "/hod/leave/profiles", iconName: "ClipboardList", roles: ["HOD"], movedFrom: ["Attendance & Leave", "Approvals"] },
  { label: "Subjects", href: "/hod/subjects", iconName: "Library", roles: ["HOD"], section: "Academics", legacyModule: "Department" },
  { label: "Academic Calendar", href: "/hod/academic-calendar", iconName: "CalendarRange", roles: ["HOD"] },
  // Monthly Report and Meetings sit under Academics, as in Principal; `movedFrom` keeps them hidden where Students was.
  { label: "Monthly Report", href: "/hod/monthly-report", iconName: "FileText", roles: ["HOD"], movedFrom: ["Students"] },
  { label: "Meetings", href: "/hod/meetings", iconName: "Users", roles: ["HOD"], movedFrom: ["Students"] },
  { label: "Subject Allocation", href: "/hod/teaching-assignments", iconName: "BookOpen", roles: ["HOD"], module: "timetable-incharge", legacyModule: "Department" },
  // No separate "Faculty Allocation Requests" item: it is a button on the Teaching Assignments page.
  // Sits directly below Teaching Assignments: subjects are assigned there first,
  // then scheduled here.
  { label: "Timetable", href: "/hod/timetable", iconName: "CalendarDays", roles: ["HOD"], module: "timetable-incharge", legacyModule: "Department" },
  // No separate "Timetable View" item: it is the Published mode of the Timetable page.
  // The department's laboratories: who looks after each, which other departments share it, the weekly schedule and the
  // free slots. Practical subjects are placed in a lab from Timetable > Set lab (and Subject Allocation).
  { label: "Lab Schedule", href: "/hod/labs", iconName: "FlaskConical", roles: ["HOD"] },
  { label: "Internal Marks", href: "/hod/internal-exam", iconName: "ClipboardCheck", roles: ["HOD"], legacyModule: "Department" },
  { label: "CIE", href: "/hod/cea", iconName: "ClipboardList", roles: ["HOD"], legacyModule: "Department" },
  { label: "Mid Question Bank", href: "/hod/question-banks", iconName: "BookOpenCheck", roles: ["HOD"], legacyModule: "Department" },
  { label: "Result Analysis", href: "/hod/results-analysis", iconName: "BarChart3", roles: ["HOD"], legacyModule: "Department" },
  // The department's own setup.
  { label: "Sections", href: "/hod/sections", iconName: "BookMarked", roles: ["HOD"], section: "Department" },
  { label: "Sub-Departments", href: "/hod/settings/sub-departments", iconName: "Settings2", roles: ["HOD"] },
  { label: "Designations", href: "/hod/settings/designations", iconName: "Tags", roles: ["HOD"] },
  // Hidden from a Department Office head, whose `role` also reads "HOD": they
  // hold the same authority everywhere else, but appointing their own successor
  // stays with the actual HOD. The API enforces that too - this only keeps a
  // dead link out of their sidebar. See NavItem.hideForRealRoles.
  { label: "Department Office", href: "/hod/settings/department-office", iconName: "UserCog", roles: ["HOD"], hideForRealRoles: ["DEPARTMENT_OFFICE"] },
  { label: "Incident Report", href: "/hod/incident-record", iconName: "ClipboardList", roles: ["HOD"], movedFrom: ["Approvals"] },
  { label: "Settings", href: "/hod/settings", iconName: "Settings2", roles: ["HOD"] },
  { label: "Budget", href: "/hod/budget", iconName: "PiggyBank", roles: ["HOD"], section: "Budget & Purchases", legacyModule: "Budget & Purchase" },
  { label: "Indents", href: "/hod/indents", iconName: "ShoppingCart", roles: ["HOD"], legacyModule: "Budget & Purchase" },
  { label: "Purchase Clearance", href: "/hod/purchase-clearance", iconName: "Receipt", roles: ["HOD"], legacyModule: "Budget & Purchase" },
  // Panel Scoring is no longer its own tab - it's folded into the Hiring
  // Pipeline's own status badges/actions (see PipelineBoard.tsx), matching
  // the same merge done for Principal/Vice Principal.
  { label: "Hiring Pipeline", href: "/hod/pipeline", iconName: "GitBranch", roles: ["HOD"], section: "Recruitment", legacyModule: "Hiring" },
  { label: "Candidates", href: "/hod/candidates", iconName: "Users", roles: ["HOD"], module: "students", legacyModule: "Hiring" },
  { label: "My Timetable", href: "/hod/teaching", iconName: "BookOpen", roles: ["HOD"], section: "My Work", module: "teaching-load" },
  { label: "My Attendance", href: "/hod/attendance", iconName: "ClipboardCheck", roles: ["HOD"] },
  { label: "My Leave", href: "/hod/leave", iconName: "CalendarClock", roles: ["HOD"] },
  { label: "Holidays", href: "/hod/holidays", iconName: "CalendarDays", roles: ["HOD"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["HOD"] },
  { label: "Visitor Passes", href: "/visitor-passes", iconName: "DoorOpen", roles: ["HOD"] },
  { label: "My Profile", href: "/hod/profile", iconName: "UserCircle", roles: ["HOD"], section: "Personal" },

  // College Office
  { label: "Dashboard", href: "/college-office", iconName: "LayoutDashboard", roles: ["COLLEGE_OFFICE"] },
  // Graduated Students lives as a sub-tab (top-right pill) inside the Students
  // page itself now, rather than its own sidebar entry - see
  // OfficeStudentsPage. /college-office/graduates still works as a direct
  // route for any existing bookmarks/links.
  { label: "Students", href: "/college-office/students", iconName: "GraduationCap", roles: ["COLLEGE_OFFICE"], section: "Students" },
  // Student attendance reports with filters, view-only for the whole college (was "Attendance Reports" under
  // Leave & Attendance).
  { label: "Student Attendance", href: "/college-office/attendance-reports", iconName: "CalendarRange", roles: ["COLLEGE_OFFICE"], movedFrom: ["Leave & Attendance"] },
  { label: "Class Timings", href: "/college-office/timings", iconName: "Clock", roles: ["COLLEGE_OFFICE"] },
  { label: "Academic Calendar", href: "/college-office/semester-changeover", iconName: "CalendarRange", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  // Everything done on one day (fees, certificates, permissions, gate passes, student changes, leave), with Excel / PDF.
  { label: "Daily Activity Report", href: "/college-office/day-report", iconName: "CalendarDays", roles: ["COLLEGE_OFFICE"] },
  // Fees, fee concessions and fee permissions are about students, so they sit with Students (they were under Staff).
  { label: "Fees", href: "/college-office/fees", iconName: "IndianRupee", roles: ["COLLEGE_OFFICE"], movedFrom: ["Staff"] },
  { label: "Fee Concession Requests", href: "/college-office/fees/concessions", iconName: "HandCoins", roles: ["COLLEGE_OFFICE"], movedFrom: ["Staff"] },
  { label: "Fee Permissions", href: "/college-office/fees/permissions", iconName: "CalendarClock", roles: ["COLLEGE_OFFICE"], movedFrom: ["Staff"] },
  // The students' certificate requests: approvals, issuing (the original No Due too), the register and Setup. The old
  // /college-office/certificates page still works for bookmarks. (Staff have no certificate requests of their own yet.)
  { label: "Certificate Requests", href: "/certificates", iconName: "FileCheck", roles: ["COLLEGE_OFFICE"], movedFrom: ["Certificates"] },
  { label: "Supporting Staff", href: "/college-office/non-technical-staff", iconName: "UsersRound", roles: ["COLLEGE_OFFICE"], section: "Staff" },
  { label: "Faculty", href: "/college-office/faculty", iconName: "GraduationCap", roles: ["COLLEGE_OFFICE"] },
  // Attendance and leave the office records for College / Admin staff: mark a day, or upload a month.
  { label: "Monthly Attendance", href: "/college-office/faculty-monthly-attendance", iconName: "CalendarRange", roles: ["COLLEGE_OFFICE"] },
  { label: "Office Units", href: "/college-office/office-units", iconName: "Building2", roles: ["COLLEGE_OFFICE"], section: "Staff" },
  // Only the first item of a group carries `section` - the sidebar renders a
  // header for every item that sets one, so repeating it printed "STAFF" three
  // times over.
  { label: "Pay & Promotions", href: "/college-office/staff", iconName: "Wallet", roles: ["COLLEGE_OFFICE"] },
  { label: "Staff Holidays", href: "/college-office/staff-holidays", iconName: "CalendarDays", roles: ["COLLEGE_OFFICE"] },
  { label: "Payroll", href: "/college-office/payroll", iconName: "Landmark", roles: ["COLLEGE_OFFICE"] },
  // Certificate requests from faculty and staff (which certificates they can ask for is configured later).
  { label: "Faculty Certificate Requests", href: "/college-office/staff-certificates", iconName: "FileCheck", roles: ["COLLEGE_OFFICE"] },
  { label: "Budget", href: "/college-office/budget", iconName: "PiggyBank", roles: ["COLLEGE_OFFICE"], section: "Finance", hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Hiring Pipeline", href: "/college-office/pipeline", iconName: "GitBranch", roles: ["COLLEGE_OFFICE"], section: "Hiring" },
  { label: "Candidates", href: "/college-office/candidates", iconName: "UserCog", roles: ["COLLEGE_OFFICE"] },
  { label: "Leave History", href: "/college-office/leave-history", iconName: "History", roles: ["COLLEGE_OFFICE"], section: "Leave & Attendance" },
  { label: "Manage Leave Balances", href: "/college-office/leave/profiles", iconName: "ClipboardList", roles: ["COLLEGE_OFFICE"] },
  { label: "List of Holidays", href: "/college-office/holidays", iconName: "CalendarDays", roles: ["COLLEGE_OFFICE"] },
  { label: "Popup Banners", href: "/college-office/popup-banners", iconName: "Megaphone", roles: ["COLLEGE_OFFICE"] },
  // Arrange cover for supporting staff who have other work on a date or range.
  { label: "Staff Attendance", href: "/college-office/staff-attendance", iconName: "ClipboardCheck", roles: ["COLLEGE_OFFICE"] },
  { label: "Staff Timings", href: "/college-office/staff-timings", iconName: "Clock", roles: ["COLLEGE_OFFICE"] },
  { label: "Import Attendance", href: "/college-office/attendance-import", iconName: "Upload", roles: ["COLLEGE_OFFICE"] },
  // The whole college, view only (lib/auth/officeView.ts): the Principal's pages at their own URLs, every edit /
  // approve control hidden for the College Office (useCollegeViewOnly). Not for a College Admin (hideForRealRoles):
  // its own menu already has these pages with full rights.
  { label: "College Dashboard", href: "/principal", iconName: "LayoutDashboard", roles: ["COLLEGE_OFFICE"], section: "College", hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Day Report", href: "/principal/day-report", iconName: "CalendarDays", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Monthly Report", href: "/principal/monthly-report", iconName: "FileText", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Attendance Dashboard", href: "/principal/attendance-reports", iconName: "CalendarRange", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Staff Profiles", href: "/principal/faculty", iconName: "UsersRound", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Faculty Attendance", href: "/principal/attendance-report", iconName: "ClipboardCheck", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Profile Completion", href: "/principal/faculty/profile-completion", iconName: "ClipboardCheck", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Courses & Departments", href: "/principal/courses", iconName: "GraduationCap", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Timetables", href: "/principal/timetable", iconName: "CalendarDays", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Lab Schedule", href: "/principal/labs", iconName: "FlaskConical", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Counselling", href: "/principal/counselling", iconName: "UserCheck", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Student Permissions", href: "/principal/student-permissions", iconName: "ShieldCheck", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Mid Timetable", href: "/principal/mid-timetable", iconName: "CalendarRange", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Internal Marks", href: "/principal/internal-marks", iconName: "ClipboardCheck", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Results Analysis", href: "/principal/results-analysis", iconName: "BarChart3", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Circulars", href: "/principal/circulars", iconName: "Megaphone", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Audit Logs", href: "/principal/audit-logs", iconName: "History", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  // College Admin's login has COLLEGE_OFFICE as its primary role (the seat is
  // layered on top - see api/administration/college-people), so it inherits
  // this whole section too, including these personal items - same reasoning
  // as the Principal-side My Profile/Leave/Attendance. See NavItem.hideForRealRoles.
  { label: "My Profile", href: "/college-office/profile", iconName: "UserCircle", roles: ["COLLEGE_OFFICE"], section: "Personal", hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "My Leave", href: "/college-office/leave", iconName: "CalendarClock", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Visitor Passes", href: "/visitor-passes", iconName: "DoorOpen", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  // Same reasoning as the Principal-side omission of this item ("The
  // Principal is never named as anyone's substitute/handover" - see the
  // comment near PRINCIPAL's own nav block): College Admin normalizes to
  // Principal, so it isn't named as anyone's substitute either.
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "My Attendance", href: "/college-office/attendance", iconName: "ClipboardCheck", roles: ["COLLEGE_OFFICE"], section: "My Work", hideForRealRoles: ["COLLEGE_ADMIN"] },
  { label: "Incident Report", href: "/college-office/incident-report", iconName: "ClipboardList", roles: ["COLLEGE_OFFICE"], section: "My Work" },

  // College Staff (generic fallback for titles that don't warrant their own role)
  { label: "Dashboard", href: "/college-staff", iconName: "LayoutDashboard", roles: ["COLLEGE_STAFF"] },
  { label: "My Unit", href: "/unit-approvals", iconName: "ClipboardCheck", roles: ["COLLEGE_STAFF"] },
  // A unit head's leave screens for their unit's staff (hooks/useNavVisibility.ts hides them from everyone else).
  { label: "Leave Approvals", href: "/unit-approvals/leave", iconName: "CalendarClock", roles: ["COLLEGE_STAFF"] },
  { label: "Leave Register", href: "/unit-approvals/leave-register", iconName: "History", roles: ["COLLEGE_STAFF"] },
  { label: "Manage Leave Balances", href: "/unit-approvals/leave-balances", iconName: "ClipboardList", roles: ["COLLEGE_STAFF"] },
  // Shown to every COLLEGE_STAFF regardless of whether an HOD has actually
  // delegated anything to them yet - mirrors panel/timetable-incharge's own
  // entry above; only Technical-category staff are ever eligible (see
  // TimetableIncharge in src/types/core.ts), but the page itself shows an
  // empty state for anyone else, same convention as Leave/Attendance.
  { label: "Timetable Incharge", href: "/college-staff/timetable-incharge", iconName: "UserCog", roles: ["COLLEGE_STAFF"], module: "timetable-incharge" },
  { label: "Faculty Allocation Requests", href: "/college-staff/assignment-requests", iconName: "Send", roles: ["COLLEGE_STAFF"], module: "assignment-requests" },
  { label: "Faculty Timetable", href: "/college-staff/faculty-timetable", iconName: "CalendarSearch", roles: ["COLLEGE_STAFF"], module: "assignment-requests" },
  // Office unit work - each entry shows only to someone who has it (hooks/useNavVisibility.ts).
  { label: "Book Catalog", href: "/library/books", iconName: "BookOpen", roles: ["COLLEGE_STAFF"], section: "Library Management" },
  { label: "Loans", href: "/library/loans", iconName: "Undo2", roles: ["COLLEGE_STAFF"], section: "Library Management" },
  { label: "Reservations", href: "/library/reservations", iconName: "Clock", roles: ["COLLEGE_STAFF"], section: "Library Management" },
  { label: "My Profile", href: "/college-staff/profile", iconName: "UserCircle", roles: ["COLLEGE_STAFF"], section: "Personal" },
  { label: "My Leave", href: "/college-staff/leave", iconName: "CalendarClock", roles: ["COLLEGE_STAFF"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["COLLEGE_STAFF"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["COLLEGE_STAFF"] },
  { label: "My Attendance", href: "/college-staff/attendance", iconName: "ClipboardCheck", roles: ["COLLEGE_STAFF"], section: "My Work", module: "attendance" },
  // CRT (Campus Recruitment Training) periods the HOD / Timetable Incharge gave this person: they take the students' attendance there.
  { label: "CRT Attendance", href: "/college-staff/mark-attendance", iconName: "ClipboardList", roles: ["COLLEGE_STAFF"], section: "My Work" },

  // Academics
  { label: "Dashboard", href: "/academics", iconName: "LayoutDashboard", roles: ["ACADEMICS"] },
  { label: "Curriculum", href: "/academics/course-structure", iconName: "Library", roles: ["ACADEMICS"], section: "Academics" },
  { label: "Subjects Matrix", href: "/academics/subjects-matrix", iconName: "FileSpreadsheet", roles: ["ACADEMICS"], section: "Academics" },
  { label: "Syllabus Approvals", href: "/academics/syllabus-approvals", iconName: "BookOpenCheck", roles: ["ACADEMICS"] },
  { label: "Feedback Questions", href: "/academics/feedback-questions", iconName: "MessageSquare", roles: ["ACADEMICS"] },
  { label: "Timetable View", href: "/academics/timetable-view", iconName: "CalendarDays", roles: ["ACADEMICS"], section: "Academics" },
  { label: "List of Holidays", href: "/academics/holidays", iconName: "CalendarDays", roles: ["ACADEMICS"], section: "Academics" },
  { label: "Incident Report", href: "/academics/incident-record", iconName: "ClipboardList", roles: ["ACADEMICS"] },
  { label: "My Profile", href: "/academics/profile", iconName: "UserCircle", roles: ["ACADEMICS"], section: "Personal" },
  { label: "My Leave", href: "/academics/leave", iconName: "CalendarClock", roles: ["ACADEMICS"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["ACADEMICS"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["ACADEMICS"] },

  // IQAC Coordinator
  { label: "Dashboard", href: "/iqac-coordinator", iconName: "LayoutDashboard", roles: ["IQAC_COORDINATOR"] },
  { label: "My Profile", href: "/iqac-coordinator/profile", iconName: "UserCircle", roles: ["IQAC_COORDINATOR"], section: "Personal" },
  { label: "My Leave", href: "/iqac-coordinator/leave", iconName: "CalendarClock", roles: ["IQAC_COORDINATOR"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["IQAC_COORDINATOR"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["IQAC_COORDINATOR"] },

  // T&P
  { label: "Dashboard", href: "/t-and-p", iconName: "LayoutDashboard", roles: ["T_AND_P"] },
  { label: "Student Profiles", href: "/t-and-p/student-profiles", iconName: "GraduationCap", roles: ["T_AND_P"] },
  { label: "Staff Attendance", href: "/t-and-p/staff-attendance", iconName: "ClipboardCheck", roles: ["T_AND_P"] },
  { label: "Import Attendance", href: "/t-and-p/attendance-import", iconName: "Upload", roles: ["T_AND_P"] },
  { label: "My Profile", href: "/t-and-p/profile", iconName: "UserCircle", roles: ["T_AND_P"], section: "Personal" },
  { label: "My Leave", href: "/t-and-p/leave", iconName: "CalendarClock", roles: ["T_AND_P"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["T_AND_P"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["T_AND_P"] },
  { label: "My Attendance", href: "/t-and-p/attendance", iconName: "ClipboardCheck", roles: ["T_AND_P"], section: "My Work" },

  // R&D
  { label: "Dashboard", href: "/r-and-d", iconName: "LayoutDashboard", roles: ["R_AND_D"] },
  { label: "Publications", href: "/r-and-d/publications", iconName: "FlaskConical", roles: ["R_AND_D"], section: "Research" },
  { label: "Research Profiles", href: "/r-and-d/research-profiles", iconName: "IdCard", roles: ["R_AND_D"] },
  { label: "Citation Metrics", href: "/r-and-d/citation-metrics", iconName: "TrendingUp", roles: ["R_AND_D"] },
  { label: "Consultancy Projects", href: "/r-and-d/consultancy-projects", iconName: "HandCoins", roles: ["R_AND_D"] },
  { label: "Seed Funding", href: "/r-and-d/seed-funding", iconName: "PiggyBank", roles: ["R_AND_D"] },
  { label: "Sponsored Projects", href: "/r-and-d/sponsored-projects", iconName: "Landmark", roles: ["R_AND_D"] },
  { label: "Discovery & Innovation", href: "/r-and-d/discovery-innovation", iconName: "Lightbulb", roles: ["R_AND_D"] },
  { label: "Ph.D. Supervision", href: "/r-and-d/phd-supervision", iconName: "GraduationCap", roles: ["R_AND_D"] },
  { label: "Research Services", href: "/r-and-d/research-services", iconName: "Presentation", roles: ["R_AND_D"] },
  { label: "R&D Coordinators", href: "/r-and-d/coordinators", iconName: "UserCog", roles: ["R_AND_D"] },
  { label: "Hackathons", href: "/r-and-d/hackathons", iconName: "Trophy", roles: ["R_AND_D"] },
  { label: "Innovations", href: "/r-and-d/innovations", iconName: "Sparkles", roles: ["R_AND_D"] },
  { label: "Budget", href: "/r-and-d/budget", iconName: "PiggyBank", roles: ["R_AND_D"], section: "Finance" },
  { label: "My Profile", href: "/r-and-d/profile", iconName: "UserCircle", roles: ["R_AND_D"], section: "Personal" },
  { label: "My Leave", href: "/r-and-d/leave", iconName: "CalendarClock", roles: ["R_AND_D"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["R_AND_D"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["R_AND_D"] },

  // R&D Coordinator (seat, one per department) - the only position module; everything
  // personal stays under the holder's own primary role.
  { label: "Dashboard", href: "/rnd-coordinator", iconName: "LayoutDashboard", roles: ["RND_COORDINATOR"] },
  // One page per module, mirroring R&D's own Research menu above - a
  // coordinator reviews the same eleven kinds of record, scoped to their
  // department(s) by the server.
  { label: "Publications", href: "/rnd-coordinator/publications", iconName: "FlaskConical", roles: ["RND_COORDINATOR"], section: "Research" },
  { label: "Research Profiles", href: "/rnd-coordinator/research-profiles", iconName: "IdCard", roles: ["RND_COORDINATOR"] },
  { label: "Citation Metrics", href: "/rnd-coordinator/citation-metrics", iconName: "TrendingUp", roles: ["RND_COORDINATOR"] },
  { label: "Consultancy Projects", href: "/rnd-coordinator/consultancy-projects", iconName: "HandCoins", roles: ["RND_COORDINATOR"] },
  { label: "Seed Funding", href: "/rnd-coordinator/seed-funding", iconName: "PiggyBank", roles: ["RND_COORDINATOR"] },
  { label: "Sponsored Projects", href: "/rnd-coordinator/sponsored-projects", iconName: "Landmark", roles: ["RND_COORDINATOR"] },
  { label: "Discovery & Innovation", href: "/rnd-coordinator/discovery-innovation", iconName: "Lightbulb", roles: ["RND_COORDINATOR"] },
  { label: "Ph.D. Supervision", href: "/rnd-coordinator/phd-supervision", iconName: "GraduationCap", roles: ["RND_COORDINATOR"] },
  { label: "Research Services", href: "/rnd-coordinator/research-services", iconName: "Presentation", roles: ["RND_COORDINATOR"] },
  { label: "Hackathons", href: "/rnd-coordinator/hackathons", iconName: "Trophy", roles: ["RND_COORDINATOR"] },
  { label: "Innovations", href: "/rnd-coordinator/innovations", iconName: "Sparkles", roles: ["RND_COORDINATOR"] },
  { label: "My Profile", href: "/rnd-coordinator/profile", iconName: "UserCircle", roles: ["RND_COORDINATOR"], section: "Personal" },

// Faculty (PANEL_MEMBER) — My Interviews is injected dynamically in Sidebar when assigned
  // Full module set — Super Admin controls which modules/items are actually
  // visible per college via the Nav Visibility settings (filterVisibleNavItems).
  { label: "Dashboard", href: "/panel", iconName: "LayoutDashboard", roles: ["PANEL_MEMBER"] },
  { label: "My Timetable", href: "/panel/teaching", iconName: "BookOpen", roles: ["PANEL_MEMBER"], section: "Academics", module: "teaching-load", legacyModule: "My Work" },
  // Holidays sits under Academics just before the calendar (as in Principal); legacyModule keeps it in its old
  // Nav Visibility group, so a college that hid "Leave & Attendance" still hides it.
  { label: "Holidays", href: "/panel/holidays", iconName: "CalendarDays", roles: ["PANEL_MEMBER"], legacyModule: "Leave & Attendance" },
  { label: "Lab Schedule", href: "/panel/labs", iconName: "FlaskConical", roles: ["PANEL_MEMBER"] },
  { label: "Academic Calendar", href: "/panel/academic-calendar", iconName: "CalendarRange", roles: ["PANEL_MEMBER"] },
  { label: "Internal Marks", href: "/panel/internal-exam", iconName: "ClipboardList", roles: ["PANEL_MEMBER"], legacyModule: "My Work" },
  { label: "CIE Marks", href: "/panel/cea", iconName: "ClipboardCheck", roles: ["PANEL_MEMBER"], legacyModule: "My Work" },
  { label: "Meetings", href: "/panel/meetings", iconName: "Users", roles: ["PANEL_MEMBER"], legacyModule: "My Work" },
  // Shown only where the Exam Cell turned on the Faculty Mid Marks Page (useNavVisibility).
  { label: "Mid Marks", href: "/panel/mid-marks", iconName: "ClipboardList", roles: ["PANEL_MEMBER"], legacyModule: "My Work" },
  { label: "Mid Question Bank", href: "/panel/mid-bank", iconName: "BookOpen", roles: ["PANEL_MEMBER"], legacyModule: "My Work" },
  { label: "Mid Timetable", href: "/panel/mid-timetable", iconName: "CalendarRange", roles: ["PANEL_MEMBER"], legacyModule: "My Work" },
  { label: "Invigilation Duties", href: "/panel/invigilation", iconName: "UserCheck", roles: ["PANEL_MEMBER"], legacyModule: "My Work" },
  { label: "Feedback", href: "/panel/feedback", iconName: "MessageSquare", roles: ["PANEL_MEMBER"], legacyModule: "My Work" },
  { label: "Department Budget", href: "/panel/budget", iconName: "PiggyBank", roles: ["PANEL_MEMBER"], legacyModule: "My Work" },
  // Certificate requests a faculty member approves as a mentor, class in-charge or named approver.
  { label: "Certificates", href: "/panel/certificates", iconName: "FileCheck", roles: ["PANEL_MEMBER"], legacyModule: "My Work" },
  { label: "Mark Attendance", href: "/panel/mark-attendance", iconName: "CalendarCheck", roles: ["PANEL_MEMBER"], section: "Students", module: "attendance", legacyModule: ["My Work", "Students & Attendance"] },
  { label: "Attendance Register", href: "/panel/monthly-records", iconName: "CalendarRange", roles: ["PANEL_MEMBER"], module: "attendance", legacyModule: ["My Work", "Students & Attendance"] },
  { label: "Topics Covered", href: "/panel/topics-covered", iconName: "BookOpenCheck", roles: ["PANEL_MEMBER"], module: "attendance", legacyModule: "Students & Attendance" },
  { label: "Student Permissions", href: "/panel/student-permissions", iconName: "ShieldCheck", roles: ["PANEL_MEMBER"], legacyModule: ["My Work", "Students & Attendance"] },
  { label: "Student Gate Passes", href: "/panel/gate-passes", iconName: "DoorOpen", roles: ["PANEL_MEMBER"], legacyModule: "Students & Attendance" },
  { label: "My Section", href: "/panel/section", iconName: "Users", roles: ["PANEL_MEMBER"], module: "students", legacyModule: ["My Work", "Students & Attendance"] },
  // The class in-charge's own sections' fees (read only); an empty state for faculty who are not one.
  { label: "Class Fees", href: "/panel/fees", iconName: "IndianRupee", roles: ["PANEL_MEMBER"], module: "students", legacyModule: ["My Work", "Students & Attendance"] },
  { label: "Students", href: "/panel/students", iconName: "GraduationCap", roles: ["PANEL_MEMBER"], module: "students", legacyModule: ["My Work", "Students & Attendance"] },
  // Students the HOD assigned to this login for mentoring (empty state otherwise).
  { label: "Counselling", href: "/panel/counselling", iconName: "UserCheck", roles: ["PANEL_MEMBER"], module: "students", legacyModule: ["My Work", "Students & Attendance"] },
  // Dividing a section's own roster into lab sub-groups (StudentRecord.
  // labBatch) - only meaningful once this login is Faculty Incharge of at
  // least one section (see Section.facultyInchargeUid); the page itself shows
  // an empty state otherwise, same convention as the entries above. HOD-only
  // by design elsewhere (hod/students' per-student Edit dialog) - this is the
  // Faculty Incharge's own equivalent, not offered to HOD here.
  { label: "Lab Batches", href: "/panel/students/batches", iconName: "Layers", roles: ["PANEL_MEMBER"], module: "lab-batches", legacyModule: ["My Work", "Students & Attendance"] },
  // Shown to every PANEL_MEMBER regardless of whether an HOD has actually
  // delegated anything to them yet - the page itself shows an empty state
  // when it's empty, same convention as Leave/Attendance always showing
  // before someone has any requests/records (see TimetableIncharge in
  // src/types/core.ts).
  { label: "Timetable Incharge", href: "/panel/timetable-incharge", iconName: "UserCog", roles: ["PANEL_MEMBER"], section: "Additional Duties", module: "timetable-incharge", legacyModule: ["My Work", "Incharge Duties"] },
  // Only meaningful once this uid is Timetable Incharge for at least one
  // department (see isTimetableInchargeForDepartment) - shown unconditionally
  // like the entry above, same empty-state convention.
  { label: "Faculty Allocation Requests", href: "/panel/assignment-requests", iconName: "Send", roles: ["PANEL_MEMBER"], module: "assignment-requests", legacyModule: ["My Work", "Incharge Duties"] },
  { label: "Apply Leave", href: "/panel/leave", iconName: "CalendarClock", roles: ["PANEL_MEMBER"], section: "My Leave & Attendance", legacyModule: "Leave & Attendance" },
  { label: "Work Adjustments", href: "/leave/adjustments", iconName: "UserCheck", roles: ["PANEL_MEMBER"], legacyModule: "Leave & Attendance" },
  { label: "Event Requests", href: "/panel/event-requests", iconName: "CalendarCheck", roles: ["PANEL_MEMBER"], legacyModule: "Leave & Attendance" },
  { label: "Events", href: "/panel/events", iconName: "CalendarCheck", roles: ["PANEL_MEMBER"], legacyModule: "Leave & Attendance" },
  { label: "Event Management", href: "/panel/cells", iconName: "Layers", roles: ["PANEL_MEMBER"], legacyModule: "Leave & Attendance" },
  { label: "My Attendance", href: "/panel/attendance", iconName: "ClipboardCheck", roles: ["PANEL_MEMBER"], module: "attendance", legacyModule: "Leave & Attendance" },
  { label: "My Profile", href: "/panel/profile", iconName: "UserCircle", roles: ["PANEL_MEMBER"], section: "Personal" },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["PANEL_MEMBER"] },
  { label: "Visitor Passes", href: "/visitor-passes", iconName: "DoorOpen", roles: ["PANEL_MEMBER"] },

  // Accounts
  { label: "Dashboard", href: "/accounts", iconName: "LayoutDashboard", roles: ["ACCOUNTS"] },
  { label: "Hiring — Offer Letters", href: "/accounts/hiring", iconName: "UserCheck", roles: ["ACCOUNTS"], section: "Hiring" },
  { label: "Hiring Pipeline", href: "/accounts/pipeline", iconName: "GitBranch", roles: ["ACCOUNTS"], section: "Hiring" },
  { label: "Payroll", href: "/accounts/payroll", iconName: "Wallet", roles: ["ACCOUNTS"], section: "Payroll" },
  { label: "Salary Structures", href: "/accounts/salary-structures", iconName: "Landmark", roles: ["ACCOUNTS"], section: "Payroll" },
  { label: "Fees", href: "/accounts/fees", iconName: "IndianRupee", roles: ["ACCOUNTS"], section: "Student Fees" },
  { label: "Payments", href: "/accounts/payments", iconName: "Wallet", roles: ["ACCOUNTS"] },
  { label: "Event Requests", href: "/accounts/event-requests", iconName: "CalendarCheck", roles: ["ACCOUNTS"] },
  { label: "My Profile", href: "/accounts/profile", iconName: "UserCircle", roles: ["ACCOUNTS"], section: "Personal" },
  { label: "My Leave", href: "/accounts/leave", iconName: "CalendarClock", roles: ["ACCOUNTS"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["ACCOUNTS"] },

  // Finance
  { label: "Dashboard", href: "/finance", iconName: "LayoutDashboard", roles: ["FINANCE"] },
  { label: "Budget Cycles", href: "/finance/budget-cycles", iconName: "CalendarClock", roles: ["FINANCE"], section: "Budgets" },
  { label: "Budget Approvals", href: "/finance/budget-approvals", iconName: "ClipboardCheck", roles: ["FINANCE"] },
  { label: "Budget Report", href: "/finance/budget/report", iconName: "FileText", roles: ["FINANCE"] },
  { label: "Indent Approvals", href: "/finance/indent-approvals", iconName: "ClipboardCheck", roles: ["FINANCE"], section: "Approvals" },
  { label: "Purchase Finance Clearance", href: "/finance/purchase-clearance", iconName: "ShoppingCart", roles: ["FINANCE"] },
  { label: "Payments", href: "/finance/payments", iconName: "IndianRupee", roles: ["FINANCE"], section: "Payments" },
  { label: "Receipts", href: "/finance/receipts", iconName: "Receipt", roles: ["FINANCE"] },
  { label: "Financial Reports", href: "/finance/reports", iconName: "BarChart3", roles: ["FINANCE"], section: "Reports" },
  { label: "Audit & Compliance", href: "/finance/audit", iconName: "ScrollText", roles: ["FINANCE"] },
  { label: "Browse by Location", href: "/finance/browse", iconName: "MapPin", roles: ["FINANCE"], section: "Organization" },
  { label: "My Profile", href: "/finance/profile", iconName: "UserCircle", roles: ["FINANCE"], section: "Personal" },
  { label: "My Leave", href: "/finance/leave", iconName: "CalendarClock", roles: ["FINANCE"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["FINANCE"] },

  // Student
  { label: "Dashboard", href: "/student", iconName: "LayoutDashboard", roles: ["STUDENT"] },
  // movedFrom: a college that had hidden the old "Academics" / "Resources" group keeps these pages hidden.
  { label: "Timetable", href: "/student/timetable", iconName: "CalendarDays", roles: ["STUDENT"], section: "Academic", movedFrom: ["Academics"] },
  { label: "Academic Calendar", href: "/student/academic-calendar", iconName: "CalendarRange", roles: ["STUDENT"], movedFrom: ["Academics"] },
  { label: "Lab Schedule", href: "/student/labs", iconName: "FlaskConical", roles: ["STUDENT"] },
  { label: "Event Registration", href: "/student/cells", iconName: "Layers", roles: ["STUDENT"] },
  { label: "Attendance", href: "/student/attendance", iconName: "TrendingUp", roles: ["STUDENT"], movedFrom: ["Academics"] },
  { label: "Holidays", href: "/student/holidays", iconName: "CalendarDays", roles: ["STUDENT"], movedFrom: ["Academics"] },
  { label: "Library", href: "/student/library", iconName: "BookOpen", roles: ["STUDENT"], movedFrom: ["Resources"] },
  { label: "Assignments", href: "/student/assignments", iconName: "ClipboardList", roles: ["STUDENT"] },
  { label: "Learning Resources", href: "/student/learning-resources", iconName: "BookOpen", roles: ["STUDENT"] },
  { label: "Feedback", href: "/student/feedback", iconName: "MessageSquare", roles: ["STUDENT"] },
  { label: "Mid Timetable", href: "/student/mid-timetable", iconName: "CalendarRange", roles: ["STUDENT"], section: "Examinations", movedFrom: ["Academics"] },
  { label: "CIE Marks", href: "/student/cea", iconName: "ClipboardCheck", roles: ["STUDENT"], movedFrom: ["Academics"] },
  { label: "Mid Marks", href: "/student/mid-marks", iconName: "ClipboardList", roles: ["STUDENT"], movedFrom: ["Academics"] },
  { label: "Results", href: "/student/results", iconName: "GraduationCap", roles: ["STUDENT"], movedFrom: ["Academics"] },
  { label: "Fee Details", href: "/student/fees", iconName: "Receipt", roles: ["STUDENT"], section: "Fees Payment", movedFrom: ["Academics"] },
  { label: "Payment History", href: "/student/payments", iconName: "FileText", roles: ["STUDENT"], movedFrom: ["Academics"] },
  // Shown only where the Super Admin switched exam fees on (nav-visibility hides it elsewhere).
  { label: "Exam Fees", href: "/student/exam-fees", iconName: "IndianRupee", roles: ["STUDENT"] },
  { label: "Fee Payment Notifications", href: "/student/fee-notifications", iconName: "Receipt", roles: ["STUDENT"] },
  { label: "Permissions", href: "/student/permissions", iconName: "ShieldCheck", roles: ["STUDENT"], section: "Permission Management", movedFrom: ["Academics"] },
  { label: "Gate Pass", href: "/student/gate-pass", iconName: "DoorOpen", roles: ["STUDENT"], movedFrom: ["Academics"] },
  { label: "Certificates", href: "/student/certificates", iconName: "FileCheck", roles: ["STUDENT"], movedFrom: ["Resources"] },
  { label: "Documents", href: "/student/documents", iconName: "FileText", roles: ["STUDENT"], movedFrom: ["Resources"] },
  { label: "Counselling", href: "/student/counselling", iconName: "UserCheck", roles: ["STUDENT"], section: "Counselling", movedFrom: ["Academics"] },
  { label: "Counsellor Meeting Requests", href: "/student/mentor-meetings", iconName: "CalendarDays", roles: ["STUDENT"] },
  { label: "Peer Learning Request", href: "/student/peer-learning", iconName: "UserCheck", roles: ["STUDENT"] },
  { label: "Movie Shows", href: "/student/shows", iconName: "CalendarCheck", roles: ["STUDENT"], section: "Campus Life", movedFrom: ["Resources"] },
  { label: "My Hostel", href: "/student/hostel", iconName: "Building2", roles: ["STUDENT"] },
  { label: "Notices & Guidelines", href: "/student/hostel-notices", iconName: "Megaphone", roles: ["STUDENT"] },
  { label: "Report Issues", href: "/student/hostel-issues", iconName: "AlertCircle", roles: ["STUDENT"] },
  { label: "Hostel Representative", href: "/student/hostel-rep", iconName: "ShieldCheck", roles: ["STUDENT"] },
  // On hold: { label: "Hostel Attendance", href: "/student/hostel-attendance", iconName: "Fingerprint", roles: ["STUDENT"], movedFrom: ["Resources"] },
  // Reached from the avatar in the top bar (see getProfileHref), not the sidebar.
  { label: "My Profile", href: "/student/profile", iconName: "UserCircle", roles: ["STUDENT"], section: "Personal", movedFrom: ["Resources"] },

  // Webmaster
  // HR - the college's recruitment desk (a seat like Exam Cell / Webmaster). Decisions stay with the Principal / VP.
  { label: "Dashboard", href: "/hr", iconName: "LayoutDashboard", roles: ["HR"] },
  { label: "Hiring Requests", href: "/hr/vacancies", iconName: "ClipboardList", roles: ["HR"], section: "Recruitment" },
  { label: "Candidates", href: "/hr/candidates", iconName: "Users", roles: ["HR"] },
  { label: "Applications", href: "/hr/applications", iconName: "UserPlus", roles: ["HR"] },
  { label: "Interviews", href: "/hr/interviews", iconName: "CalendarCheck", roles: ["HR"] },
  { label: "Offer Letters", href: "/hr/offers", iconName: "FileCheck", roles: ["HR"] },
  { label: "My Profile", href: "/hr/profile", iconName: "UserCircle", roles: ["HR"], section: "Personal" },
  { label: "My Leave", href: "/hr/leave", iconName: "CalendarClock", roles: ["HR"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["HR"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["HR"] },
  // Theatre Admin - hostel movie shows, seat booking, QR tickets and food orders.
  { label: "Dashboard", href: "/theatre-admin", iconName: "LayoutDashboard", roles: ["THEATRE_ADMIN"] },
  { label: "Shows", href: "/theatre-admin/shows", iconName: "CalendarCheck", roles: ["THEATRE_ADMIN"], section: "Theatre" },
  { label: "Scan Tickets", href: "/theatre-admin/scan", iconName: "QrCode", roles: ["THEATRE_ADMIN"] },
  { label: "Food Menu", href: "/theatre-admin/food", iconName: "ClipboardList", roles: ["THEATRE_ADMIN"] },
  { label: "Food Orders", href: "/theatre-admin/orders", iconName: "Receipt", roles: ["THEATRE_ADMIN"] },
  { label: "My Profile", href: "/theatre-admin/profile", iconName: "UserCircle", roles: ["THEATRE_ADMIN"], section: "Personal" },
  { label: "My Leave", href: "/theatre-admin/leave", iconName: "CalendarClock", roles: ["THEATRE_ADMIN"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["THEATRE_ADMIN"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["THEATRE_ADMIN"] },
  // Visitor Pass Admin: the gate desk (lib/visitorPasses).
  { label: "Dashboard", href: "/visitor-desk", iconName: "LayoutDashboard", roles: ["VISITOR_PASS_ADMIN"] },
  { label: "Scan Pass", href: "/visitor-desk/scan", iconName: "QrCode", roles: ["VISITOR_PASS_ADMIN"], section: "Gate" },
  { label: "New Walk-in", href: "/visitor-desk/walk-in", iconName: "UserPlus", roles: ["VISITOR_PASS_ADMIN"] },
  { label: "Inside Now", href: "/visitor-desk/inside", iconName: "Users", roles: ["VISITOR_PASS_ADMIN"] },
  { label: "Today's Register", href: "/visitor-desk/register", iconName: "ClipboardList", roles: ["VISITOR_PASS_ADMIN"] },
  { label: "My Profile", href: "/visitor-desk/profile", iconName: "UserCircle", roles: ["VISITOR_PASS_ADMIN"], section: "Personal" },
  // Hostel (location, lib/hostel): the Deputy Chief Warden appoints Wardens; a Warden looks after the blocks given to them.
  { label: "Hostel Overview", href: "/deputy-chief-warden", iconName: "Building2", roles: ["DEPUTY_CHIEF_WARDEN"], section: "Hostel" },
  { label: "Wardens & Reps", href: "/deputy-chief-warden/wardens", iconName: "UserCog", roles: ["DEPUTY_CHIEF_WARDEN"], section: "People & Staff" },
  { label: "Asset Management", href: "/deputy-chief-warden/assets", iconName: "PackageCheck", roles: ["DEPUTY_CHIEF_WARDEN"], section: "Operations & Reports" },
  { label: "Incident Reports", href: "/deputy-chief-warden/incidents", iconName: "AlertCircle", roles: ["DEPUTY_CHIEF_WARDEN"] },
  { label: "My Profile", href: "/deputy-chief-warden/profile", iconName: "UserCircle", roles: ["DEPUTY_CHIEF_WARDEN"], section: "Personal" },
  { label: "Hostel Overview", href: "/warden", iconName: "Building2", roles: ["WARDEN"], section: "Hostel" },
  { label: "Reps & Caretakers", href: "/warden/representatives", iconName: "Users", roles: ["WARDEN"], section: "People & Staff" },
  { label: "Asset Management", href: "/warden/assets", iconName: "PackageCheck", roles: ["WARDEN"], section: "Operations & Reports" },
  { label: "Incident Reports", href: "/warden/incidents", iconName: "AlertCircle", roles: ["WARDEN"] },
  { label: "My Profile", href: "/warden/profile", iconName: "UserCircle", roles: ["WARDEN"], section: "Personal" },
  // Scholarship Cell (location, lib/fees): Category A students' FR / NFR and the government's fee reimbursement money.
  { label: "FR / NFR Students", href: "/scholarship", iconName: "GraduationCap", roles: ["SCHOLARSHIP_CELL"], section: "Scholarship" },
  { label: "Government Receipts", href: "/scholarship/receipts", iconName: "IndianRupee", roles: ["SCHOLARSHIP_CELL"] },
  { label: "My Profile", href: "/scholarship/profile", iconName: "UserCircle", roles: ["SCHOLARSHIP_CELL"], section: "Personal" },
  { label: "Dashboard", href: "/webmaster", iconName: "LayoutDashboard", roles: ["WEBMASTER"] },
  { label: "Credential Requests", href: "/webmaster/credential-requests", iconName: "KeyRound", roles: ["WEBMASTER"], section: "Hiring" },
  { label: "All Accounts", href: "/webmaster/users", iconName: "Users", roles: ["WEBMASTER"], section: "Accounts" },
  { label: "My Profile", href: "/webmaster/profile", iconName: "UserCircle", roles: ["WEBMASTER"], section: "Personal" },
  { label: "My Leave", href: "/webmaster/leave", iconName: "CalendarClock", roles: ["WEBMASTER"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["WEBMASTER"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["WEBMASTER"] },

  // Purchase Department
  { label: "Dashboard", href: "/purchase", iconName: "LayoutDashboard", roles: ["PURCHASE_DEPT"] },
  { label: "Indent Requests", href: "/purchase/indents", iconName: "ClipboardList", roles: ["PURCHASE_DEPT"], section: "Requests" },
  { label: "Browse by Location", href: "/purchase/browse", iconName: "MapPin", roles: ["PURCHASE_DEPT"], section: "Organization" },
  { label: "My Profile", href: "/purchase/profile", iconName: "UserCircle", roles: ["PURCHASE_DEPT"], section: "Personal" },
  { label: "My Leave", href: "/purchase/leave", iconName: "CalendarClock", roles: ["PURCHASE_DEPT"] },
  { label: "Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["PURCHASE_DEPT"] },

  // Physical Education Director (PD)
  { label: "Dashboard", href: "/pd", iconName: "LayoutDashboard", roles: ["PD"] },
  { label: "Budget", href: "/pd/budget", iconName: "PiggyBank", roles: ["PD"], section: "Finance" },
  { label: "My Profile", href: "/pd/profile", iconName: "UserCircle", roles: ["PD"], section: "Personal" },
  { label: "My Leave", href: "/pd/leave", iconName: "CalendarClock", roles: ["PD"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["PD"] },
  { label: "Certificate Requests", href: "/pd/certificate-requests", iconName: "FileCheck", roles: ["PD"] },

  // Special Faculty (Coaches, Counselors, etc.)
  { label: "Dashboard", href: "/special-faculty", iconName: "LayoutDashboard", roles: ["SPECIAL_FACULTY"] },
  { label: "My Attendance", href: "/special-faculty/attendance", iconName: "ClipboardCheck", roles: ["SPECIAL_FACULTY"], section: "My Leave & Attendance" },
  { label: "My Leave", href: "/special-faculty/leave", iconName: "CalendarClock", roles: ["SPECIAL_FACULTY"] },
  { label: "My Payslips", href: "/payslips", iconName: "Wallet", roles: ["SPECIAL_FACULTY"], section: "Personal" },
  { label: "Visitor Passes", href: "/visitor-passes", iconName: "DoorOpen", roles: ["SPECIAL_FACULTY"] },
  { label: "My Profile", href: "/special-faculty/profile", iconName: "UserCircle", roles: ["SPECIAL_FACULTY"] },
  // Circulars, notices and letters addressed to the person (the inbox at /documents, open to every college login). The Principal, Vice Principal, College Office, Exam Cell and HOD have their own Circulars page (it holds both received and sent).
  { label: "Circulars and Notices", href: "/documents", iconName: "Megaphone", roles: ["PANEL_MEMBER", "SPECIAL_FACULTY", "STUDENT", "COLLEGE_STAFF", "ACADEMICS", "IQAC_COORDINATOR", "T_AND_P", "R_AND_D", "RND_COORDINATOR", "PLACEMENT_DEPT", "LIBRARY", "HOSTEL", "PD", "WEBMASTER", "HR", "THEATRE_ADMIN", "COLLEGE_ACCOUNTS", "WARDEN"] },
];

export function getNavItemsForRole(role: UserRole): NavItem[] {
  // College Admin has no items of its own in NAV_ITEMS: its menu is assembled from the Principal's, the
  // College Office's and the R&D office's (see getCollegeAdminNavItems), so that one list is what its Nav
  // Visibility settings and page checks use too.
  if (role === "COLLEGE_ADMIN") return getCollegeAdminNavItems();
  return NAV_ITEMS.filter((item) => item.roles.includes(role));
}

// Items that are about the PERSON, not the position they hold: their own
// profile (personal details, R&D modules), leave (apply / balances / history),
// attendance, the adjustment requests addressed to them, and their own
// teaching load. Every login has these once, from its primary role - a seat's
// own copy ("My Leave" under HOD, "My Profile" under Principal, ...) would just
// duplicate them, so seats contribute only their POSITION modules (approvals,
// department / college management, reports, ...).
//
// Decided by href shape rather than by the section an item sits under: the
// Principal's Settings page, for example, sits under the same section header as
// "My Profile" but belongs to the position. Everything ending in
// /profile, /attendance, /leave, /teaching (exactly - so leave-approvals,
// staff-attendance and attendance-report are NOT personal) plus the shared
// /leave/adjustments inbox is personal.
const PERSONAL_HREF = /^\/[a-z-]+\/(profile|attendance|leave|teaching)$/;
export function isPersonalNavItem(item: Pick<NavItem, "href">): boolean {
  return PERSONAL_HREF.test(item.href) || item.href === "/leave/adjustments";
}

// The sidebar for a login that may hold several roles (see FMSUser.roles): the
// primary role's own modules exactly as before - its dashboard, personal
// details / R&D / leave, and its own work modules - followed by each seat's
// POSITION modules under a header named after the seat (Head of Department,
// Vice Principal, ...). A login with one role gets exactly
// getNavItemsForRole(primary).
export function getNavItemsForRoles(primary: UserRole, roles: readonly UserRole[] = []): NavItem[] {
  const seatRoles = roles.filter((r, i) => r !== primary && roles.indexOf(r) === i);
  const out: NavItem[] = [...getNavItemsForRole(primary)];
  if (seatRoles.length === 0) return out;

  const seen = new Set(out.map((i) => i.href));
  for (const role of seatRoles) {
    let first = true;
    for (const item of getNavItemsForRole(role)) {
      if ((isPersonalNavItem(item) && !item.keepInSeat) || seen.has(item.href)) continue;
      seen.add(item.href);
      const isDashboard = item.label === "Dashboard";
      out.push({
        ...item,
        // The seat's header replaces whatever section its first item carried so
        // the group reads as "this is what you can do as <role>".
        section: first ? ROLE_LABELS[role] : item.section,
        label: isDashboard ? `${ROLE_LABELS[role]} Dashboard` : item.label,
      });
      first = false;
    }
  }
  return out;
}

// ─── "Working as" contexts ──────────────────────────────────────────────────
// A login that holds seats (Principal, HOD, ...) would otherwise see every
// module of every seat in one long sidebar. Instead it works in ONE context at
// a time: a seat ("Principal", "Head of Department") or "My Work" (its own
// primary role). A seat's context shows only that seat's position modules;
// everything personal (dashboard, profile, leave, attendance, teaching) lives
// under "My Work" in the switcher. This only shapes the sidebar -
// what a login may actually do is decided by its held roles on the server.
export type WorkContextKey = "ME" | UserRole | `HOD:${string}`;
export interface WorkContext { key: WorkContextKey; label: string }

// Modules that are always personal — never hidden by module assignment.
export const PERSONAL_MODULES = new Set(["profile", "attendance", "leave", "teaching", "dashboard"]);

// Returns which module a nav item belongs to, or null if it's always
// visible (personal items or un-mapped).
export function getItemModule(item: Pick<NavItem, "module" | "href">): string | null {
  if (item.module) return item.module;
  return null;
}

// Given a list of assigned modules, return which nav items should be
// visible. If assignedModules is empty (no assignment set),
// everything is visible. Otherwise only items whose module is in
// assignedModules (plus personal items) are shown.
export function filterByAssignedModules(
  items: NavItem[],
  assignedModules: string[],
): NavItem[] {
  if (assignedModules.length === 0) return items;
  const modSet = new Set(assignedModules);
  return items.filter((item) => {
    const mod = item.module;
    if (!mod) return true;
    return PERSONAL_MODULES.has(mod) || modSet.has(mod);
  });
}

function seatRolesOf(primary: UserRole, roles: readonly UserRole[]): UserRole[] {
  return roles.filter((r, i) => r !== primary && roles.indexOf(r) === i);
}

// Empty for a login with no seats (nothing to switch between). `roles` lists
// seat roles most senior first, so the first context is the default.
// A head of several departments gets one context per department ("HOD - CSE").
//
// An HOD context's key always carries its department (`HOD:<dept>`), even
// with exactly one department - only the LABEL collapses to plain "Head of
// Department" when there's just one, to keep the switcher uncluttered. The
// key has to carry it regardless: useWorkContext's syncActiveHodCookie reads
// the department straight out of this key via departmentOfContext(), and the
// server-side "Working as HOD" override in requireRole (verifySession.ts)
// depends on that cookie being set to tell an HOD seat apart from a more
// senior role/seat the same login also holds (e.g. a College Admin who is
// also one department's HOD). A bare "HOD" key made departmentOfContext()
// return null, so the cookie was never set for a single-department HOD, and
// such a login's API calls silently resolved as their senior role instead -
// e.g. a College-Admin-and-HOD's Faculty Register call hit no HOD branch at
// all and came back with the WHOLE college's roster instead of just their
// department's.

// How the HOD seat reads in the "Working as" switcher. Display text only - ROLE_LABELS.HOD ("Head of Department")
// is still what every other screen shows, and the context key (HOD:<dept>) is what the logic uses.
const HOD_CONTEXT_LABEL = "Head of the Department";

export function getWorkContexts(primary: UserRole, roles: readonly UserRole[] = [], hodDepartments: readonly string[] = []): WorkContext[] {
  const seats = seatRolesOf(primary, roles);
  if (seats.length === 0) return [];
  return [
    ...seats.flatMap((r): WorkContext[] =>
      r === "HOD" && hodDepartments.length > 0
        ? hodDepartments.map((d) => ({
            key: hodContextKey(d) as WorkContextKey,
            label: hodDepartments.length > 1 ? `${HOD_CONTEXT_LABEL} - ${d}` : HOD_CONTEXT_LABEL,
          }))
        : [{ key: r as WorkContextKey, label: ROLE_LABELS[r] }]
    ),
    { key: "ME" as WorkContextKey, label: "My Work" },
  ];
}

export function getNavItemsForContext(primary: UserRole, roles: readonly UserRole[], context: WorkContextKey): NavItem[] {
  const seats = seatRolesOf(primary, roles);
  const own = getNavItemsForRole(primary);
  const seatRole = (departmentOfContext(context) !== null ? "HOD" : context) as UserRole;
  if (seats.length === 0 || context === "ME" || !seats.includes(seatRole)) return [...own];

  const out: NavItem[] = [];
  const seen = new Set<string>();
  const push = (item: NavItem) => { if (!seen.has(item.href)) { seen.add(item.href); out.push(item); } };

  let first = true;
  for (const item of getNavItemsForRole(seatRole)) {
    if (isPersonalNavItem(item) && !item.keepInSeat) continue;
    push({ ...item, ...(first ? { section: ROLE_LABELS[seatRole] } : {}) });
    first = false;
  }
  return out;
}

// The context to show: the one the person chose (or the most senior seat if
// none / no longer held) - unless they've landed on a page that belongs to
// another context (a link, a notification, the back button), in which case
// that context, so the sidebar always contains the page they're on.
export function resolveWorkContext(
  primary: UserRole, roles: readonly UserRole[], chosen: string | null | undefined, pathname: string,
  hodDepartments: readonly string[] = []
): WorkContextKey | null {
  const contexts = getWorkContexts(primary, roles, hodDepartments);
  if (contexts.length === 0) return null;
  const base = contexts.find((c) => c.key === chosen)?.key ?? contexts[0].key;
  const owns = (key: WorkContextKey) =>
    getNavItemsForContext(primary, roles, key).some((i) => pathname === i.href || (i.href !== "/" && pathname.startsWith(i.href + "/")));
  if (owns(base)) return base;
  return contexts.find((c) => owns(c.key))?.key ?? base;
}

// ─── Module visibility (Super Admin, per-college) ──────────────────────────
// A "module" is the group of items following a `section` header, up to (not
// including) the next item that declares its own `section`. Items before the
// first `section` header belong to the implicit "General" module.

export function computeItemModule(items: NavItem[], index: number): string {
  for (let i = index; i >= 0; i--) {
    if (items[i].section) return items[i].section!;
  }
  return "General";
}

// Carries a stored hidden-module list across a section rename/split: for every item
// that moved, if its previous module name was hidden, its current module is hidden
// too. Only ever adds names, so nothing that was hidden becomes visible - and
// since each old module is split only into groups it already contained, nothing
// new gets hidden either. Old names are left in the list (they match nothing).
export function migrateHiddenModules(role: UserRole, hidden: readonly string[]): string[] {
  if (hidden.length === 0) return [];
  const out = new Set(hidden);
  const items = getNavItemsForRole(role);
  items.forEach((item, i) => {
    const legacy = Array.isArray(item.legacyModule) ? item.legacyModule : item.legacyModule ? [item.legacyModule] : [];
    if (legacy.some((m) => hidden.includes(m))) out.add(computeItemModule(items, i));
  });
  return Array.from(out);
}

// Pages that moved between groups in the Dec 2026 regrouping (NavItem.movedFrom): a college that had hidden one of a
// page's old groups keeps that one page hidden, without hiding the rest of its new group.
export function hiddenItemsFromMovedModules(role: UserRole, hiddenModules: readonly string[]): string[] {
  if (hiddenModules.length === 0) return [];
  return getNavItemsForRole(role).filter((i) => i.movedFrom?.some((m) => hiddenModules.includes(m))).map((i) => i.href);
}

export interface NavModuleGroup {
  name: string;
  items: NavItem[];
}

// Every role that has at least one `section`-grouped item — i.e. every role
// the Super Admin Nav Visibility settings can meaningfully control. Derived
// from NAV_ITEMS directly so a newly-grouped role shows up automatically,
// without maintaining a separate hardcoded list in the settings UI.
export function getRolesWithNavModules(): UserRole[] {
  const roles = new Set<UserRole>();
  NAV_ITEMS.forEach((item) => {
    if (item.section) {
      item.roles.forEach((r) => roles.add(r));
    }
  });
  // College Admin is configured on its own (its list is assembled, not declared in NAV_ITEMS).
  roles.add("COLLEGE_ADMIN");
  return Array.from(roles);
}

// Groups a role's full (unfiltered) item list by module, for the Super Admin
// settings UI — always shows every module/item regardless of current hide state.
export function groupNavItemsByModule(items: NavItem[]): NavModuleGroup[] {
  const groups: NavModuleGroup[] = [];
  items.forEach((item, i) => {
    const moduleName = computeItemModule(items, i);
    const group = groups.find((g) => g.name === moduleName);
    if (group) {
      group.items.push(item);
    } else {
      groups.push({ name: moduleName, items: [item] });
    }
  });
  return groups;
}

// Hides an item if its href is individually hidden, or if its computed module
// is entirely hidden. Re-derives `section` headers on the surviving items so a
// module whose header item was hidden individually still shows a header on
// its first remaining item.
export function filterVisibleNavItems(
  items: NavItem[],
  hiddenModules: string[] = [],
  hiddenItems: string[] = [],
  // The caller's real, un-normalized role (FMSUser.realRole) - see
  // NavItem.hideForRealRoles. Independent of hiddenModules/hiddenItems (a
  // per-college Super Admin setting): this check is hardcoded, not
  // configurable, and applies regardless of it.
  realRole?: UserRole,
  // Drop "My Profile" (top-bar avatar) and "Settings" (top-bar gear). Done
  // here, after modules are fixed, so removing them can't shift their
  // neighbours into the module above.
  excludeTopBarItems = false,
  // When non-empty, only items whose module is in this set (plus
  // personal items) are shown. Empty = no module filtering.
  assignedModules: string[] = []
): NavItem[] {
  // Apply assigned-modules filtering first: if the user has assigned
  // modules, only keep items whose module is in that set (personal
  // items like profile/leave/attendance/dashboard are always kept).
  const working = filterByAssignedModules(items, assignedModules);

  // Each item's module is fixed from the FULL list before anything is
  // removed. Computing it after removal let the items following a
  // removed section-header item (e.g. Budget, hidden for College Admin)
  // slide into the previous module - Budget Report / Budget History
  // ended up under "Staff & HR".
  const kept: { item: NavItem; module: string }[] = [];
  working.forEach((item, i) => {
    if (realRole && item.hideForRealRoles?.includes(realRole)) return;
    if (item.showOnlyForRealRoles && !(realRole && item.showOnlyForRealRoles.includes(realRole))) return;
    if (excludeTopBarItems && (isProfileNavItem(item) || isSettingsNavItem(item))) return;
    if (isHrefHidden(hiddenItems, item.href)) return;
    const moduleName = computeItemModule(working, i);
    if (hiddenModules.includes(moduleName)) return;
    kept.push({ item, module: moduleName });
  });

  let lastModule: string | null = null;
  const visible = kept.map(({ item, module }) => {
    const isNewModule = module !== lastModule;
    lastModule = module;
    return isNewModule && module !== "General"
      ? { ...item, section: module }
      : { ...item, section: undefined };
  });
  return isCollegeAdminRole(realRole) ? forCollegeAdmin(visible) : visible;
}

// Keeps the items `keep` allows, and hands the heading of a dropped item that opened a module on to the next
// item kept, so a module never loses its heading because its first item was dropped.
function keepWithHeadings(items: NavItem[], keep: (i: NavItem) => boolean, heading: (section: string) => string = (s) => s): NavItem[] {
  const out: NavItem[] = [];
  let carried: string | undefined;
  for (const item of items) {
    if (item.section) carried = heading(item.section);
    if (!keep(item)) continue;
    out.push({ ...item, section: carried });
    carried = undefined;
  }
  return out;
}

// The full menu of a College Admin login. Its own role is College Office with the College Admin seat on top,
// so it is both the Principal's side of the college and the College Office's, plus the R&D office:
//   1. the Principal's modules a College Admin may use (the decision pages - leave, budget, hiring - are not
//      its to decide, see NavItem.hideForRealRoles),
//   2. the College Office's work modules not already there under the same name,
//   3. the R&D modules (every one, but not the R&D office's own profile / leave).
// No personal items (profile, attendance, leave) and no "My Work" heading: a College Admin is a role-login,
// not a person. This is also the list the Super Admin hides things from under "College Admin" (Nav
// Visibility), so the hrefs here are the pages' own URLs; forCollegeAdmin moves them under /college-admin
// when the menu is drawn.
export function getCollegeAdminNavItems(): NavItem[] {
  const principal = keepWithHeadings(NAV_ITEMS.filter((i) => i.roles.includes("PRINCIPAL")), (i) => !i.hideForRealRoles?.includes("COLLEGE_ADMIN"));
  const have = new Set(principal.map((i) => i.label));
  // The same page under another name (the Office's "Certificate Requests" is the Principal's "Certificates") is listed once.
  const haveHref = new Set(principal.map((i) => i.href));
  const office = keepWithHeadings(
    NAV_ITEMS.filter((i) => i.roles.includes("COLLEGE_OFFICE")),
    (i) => i.href !== "/college-office" && !isPersonalNavItem(i) && !isProfileNavItem(i) && !have.has(i.label) && !haveHref.has(i.href) && !i.hideForRealRoles?.includes("COLLEGE_ADMIN"),
    // The Office's own "Students" group (Semester Timings, Holidays) sits below the Principal's "Students" group
    // here, so it gets a name of its own.
    (s) => (s === "My Work" || s === "Personal" ? "Administration" : s === "Students" ? "College Office" : s)
  );
  const rnd = NAV_ITEMS
    .filter((i) => i.roles.includes("R_AND_D") && i.href.startsWith("/r-and-d") && !isProfileNavItem(i) && !/\/leave$/.test(i.href))
    .map((i, idx) => ({
      ...i,
      label: i.href === "/r-and-d" ? "R&D Overview" : i.label,
      roles: ["PRINCIPAL" as UserRole],
      section: idx === 0 ? "Research & Development" : undefined,
    }));
  // Leave cover waiting on a named substitute: the College Admin answers it on their behalf (a stalled leave).
  const cover: NavItem[] = [{ label: "Leave Adjustment Requests", href: "/leave/adjustments", iconName: "UserCheck", roles: ["PRINCIPAL" as UserRole] }];
  // It belongs with the other administration pages: at the end of that group, or it would be listed under whichever
  // College Office group came before it.
  let lastAdministration = -1;
  principal.forEach((_, i) => { if (computeItemModule(principal, i) === "Administration") lastAdministration = i; });
  if (lastAdministration === -1) return [...principal, ...office, ...cover, ...rnd];
  return [...principal.slice(0, lastAdministration + 1), ...cover, ...principal.slice(lastAdministration + 1), ...office, ...rnd];
}

// A College Admin's menu: the same items under its own /college-admin URLs (the Principal's and the R&D
// office's pages are served there - see next.config.ts). The College Office's pages keep their own URLs.
function forCollegeAdmin(items: NavItem[]): NavItem[] {
  return items.map((i) => ({ ...i, href: toCollegeAdminPath(i.href) }));
}

// "My Profile" lives behind the avatar in the top bar, not in the sidebar.
export function isProfileNavItem(item: Pick<NavItem, "href">): boolean {
  return /^\/[a-z-]+\/profile$/.test(item.href);
}

// "Settings" lives behind the gear in the top bar, not in the sidebar.
export function isSettingsNavItem(item: Pick<NavItem, "href">): boolean {
  return /^\/[a-z-]+\/settings$/.test(item.href);
}

// The Settings page of the first role the login holds that has one - its own
// role first, then any seats (a faculty login holding the Principal seat gets
// the Principal's Settings). Null when none of its roles has a Settings page.
export function getSettingsHref(role: UserRole, heldRoles: readonly UserRole[] = []): string | null {
  for (const r of [role, ...heldRoles]) {
    const item = getNavItemsForRole(r).find(isSettingsNavItem);
    if (item) return item.href;
  }
  return null;
}

// The role's own profile page for the top-bar avatar link, or null when its
// login has none (College Admin - see NavItem.hideForRealRoles).
export function getProfileHref(role: UserRole, realRole?: UserRole): string | null {
  const item = getNavItemsForRole(role).find(isProfileNavItem);
  if (!item) return null;
  if (realRole && item.hideForRealRoles?.includes(realRole)) return null;
  return item.href;
}

// True if a role's Nav Visibility settings hide the item/module a pathname
// belongs to. Mirrors isNavItemActive's exact-match-then-prefix resolution
// so a hidden parent (e.g. a hidden "Budget" item) also hides its sub-routes.
// Mentoring became Counselling and its pages moved: a college that had hidden the old Mentoring item (stored by its
// old href in Navigation Visibility) keeps it hidden under the new href.
const RENAMED_HREFS: Record<string, string> = {
  "/hod/counselling": "/hod/mentoring",
  "/panel/counselling": "/panel/mentoring",
  "/principal/counselling": "/principal/mentoring",
  "/student/counselling": "/student/mentoring",
};
function isHrefHidden(hiddenItems: readonly string[], href: string): boolean {
  return hiddenItems.includes(href) || (!!RENAMED_HREFS[href] && hiddenItems.includes(RENAMED_HREFS[href]));
}

export function isPathHidden(
  pathname: string,
  role: UserRole,
  hiddenModules: string[],
  hiddenItems: string[]
): boolean {
  if (isHrefHidden(hiddenItems, pathname)) return true;
  const items = getNavItemsForRole(role);
  let idx = items.findIndex((item) => item.href === pathname);
  if (idx === -1) {
    idx = items.findIndex((item) => item.href !== "/" && pathname.startsWith(item.href + "/"));
  }
  if (idx === -1) {
    // Not one of the primary role's own pages - it may belong to a seat the
    // login holds (e.g. a faculty login acting as Principal). hiddenItems is
    // already limited to the held roles' hrefs, so match against every item.
    const exact = NAV_ITEMS.find((item) => item.href === pathname);
    const match = exact ?? NAV_ITEMS.find((item) => item.href !== "/" && pathname.startsWith(item.href + "/"));
    return !!match && hiddenItems.includes(match.href);
  }
  const item = items[idx];
  if (hiddenItems.includes(item.href)) return true;
  return hiddenModules.includes(computeItemModule(items, idx));
}

export const BOTTOM_NAV_ITEMS: Record<UserRole, NavItem[]> = {
  MANAGEMENT: [
    { label: "Dashboard", href: "/management/dashboard", iconName: "LayoutDashboard", roles: ["MANAGEMENT"] },
    { label: "Budget", href: "/management/budget", iconName: "PiggyBank", roles: ["MANAGEMENT"] },
    { label: "Faculty", href: "/management/faculty", iconName: "UsersRound", roles: ["MANAGEMENT"] },
    { label: "Profile", href: "/management/profile", iconName: "UserCircle", roles: ["MANAGEMENT"] },
  ],
  SUPER_ADMIN: [
    { label: "Dashboard", href: "/super-admin", iconName: "LayoutDashboard", roles: ["SUPER_ADMIN"] },
    { label: "Locations", href: "/super-admin/locations", iconName: "MapPin", roles: ["SUPER_ADMIN"] },
    { label: "Colleges", href: "/super-admin/colleges", iconName: "Building2", roles: ["SUPER_ADMIN"] },
    { label: "Settings", href: "/super-admin/settings", iconName: "Settings2", roles: ["SUPER_ADMIN"] },
  ],
  VICE_PRINCIPAL: [
    { label: "Home", href: "/vice-principal", iconName: "LayoutDashboard", roles: ["VICE_PRINCIPAL"] },
    { label: "Vacancies", href: "/principal/vacancies", iconName: "ClipboardList", roles: ["VICE_PRINCIPAL"] },
    { label: "Staff Profiles", href: "/principal/faculty", iconName: "UsersRound", roles: ["VICE_PRINCIPAL"] },
    { label: "Profile", href: "/principal/profile", iconName: "UserCircle", roles: ["VICE_PRINCIPAL"] },
    // { label: "Staff", href: "/principal/staff", iconName: "UsersRound", roles: ["VICE_PRINCIPAL"] },
    // { label: "Leaves", href: "/principal/leave", iconName: "CalendarClock", roles: ["VICE_PRINCIPAL"] },
  ],
  ADMINISTRATION: [
    { label: "Home", href: "/administration", iconName: "LayoutDashboard", roles: ["ADMINISTRATION"] },
    { label: "Vacancies", href: "/administration/vacancies", iconName: "ClipboardList", roles: ["ADMINISTRATION"] },
    { label: "Interviews", href: "/administration/interviews", iconName: "CalendarCheck", roles: ["ADMINISTRATION"] },
    { label: "Offers", href: "/administration/offers", iconName: "FileText", roles: ["ADMINISTRATION"] },
    { label: "Profile", href: "/administration/profile", iconName: "UserCircle", roles: ["ADMINISTRATION"] },
  ],
  HR_ADMIN: [
    { label: "Home", href: "/hr-admin", iconName: "LayoutDashboard", roles: ["HR_ADMIN"] },
    { label: "Candidates", href: "/hr-admin/candidates", iconName: "Users", roles: ["HR_ADMIN"] },
    { label: "Interviews", href: "/hr-admin/interviews", iconName: "CalendarCheck", roles: ["HR_ADMIN"] },
    { label: "Offers", href: "/hr-admin/offers", iconName: "FileText", roles: ["HR_ADMIN"] },
    { label: "Profile", href: "/hr-admin/profile", iconName: "UserCircle", roles: ["HR_ADMIN"] },
  ],
  ADMIN_OFFICE: [
    { label: "Home", href: "/admin-office", iconName: "LayoutDashboard", roles: ["ADMIN_OFFICE"] },
    { label: "Vacancies", href: "/admin-office/vacancies", iconName: "ClipboardList", roles: ["ADMIN_OFFICE"] },
    { label: "Profile", href: "/admin-office/profile", iconName: "UserCircle", roles: ["ADMIN_OFFICE"] },
  ],
  PLACEMENT_DEPT: [
    { label: "Home", href: "/placement-dept", iconName: "LayoutDashboard", roles: ["PLACEMENT_DEPT"] },
    { label: "Budget", href: "/placement-dept/budget", iconName: "PiggyBank", roles: ["PLACEMENT_DEPT"] },
    { label: "Profile", href: "/placement-dept/profile", iconName: "UserCircle", roles: ["PLACEMENT_DEPT"] },
  ],
  HOSTEL: [
    { label: "Home", href: "/hostel", iconName: "LayoutDashboard", roles: ["HOSTEL"] },
    { label: "Profile", href: "/hostel/profile", iconName: "UserCircle", roles: ["HOSTEL"] },
  ],
  PD: [
    { label: "Home", href: "/pd", iconName: "LayoutDashboard", roles: ["PD"] },
    { label: "Budget", href: "/pd/budget", iconName: "PiggyBank", roles: ["PD"] },
    { label: "Profile", href: "/pd/profile", iconName: "UserCircle", roles: ["PD"] },
  ],
  LIBRARY: [
    { label: "Home", href: "/library", iconName: "LayoutDashboard", roles: ["LIBRARY"] },
    { label: "Books", href: "/library/books", iconName: "BookOpen", roles: ["LIBRARY"] },
    { label: "Loans", href: "/library/loans", iconName: "Undo2", roles: ["LIBRARY"] },
    { label: "Budget", href: "/library/budget", iconName: "PiggyBank", roles: ["LIBRARY"] },
    { label: "Profile", href: "/library/profile", iconName: "UserCircle", roles: ["LIBRARY"] },
  ],
  COLLEGE_ACCOUNTS: [
    { label: "Home", href: "/college-accounts", iconName: "LayoutDashboard", roles: ["COLLEGE_ACCOUNTS"] },
    { label: "Hiring", href: "/college-accounts/hiring", iconName: "FolderOpen", roles: ["COLLEGE_ACCOUNTS"] },
    { label: "Candidates", href: "/college-accounts/candidates", iconName: "UserCog", roles: ["COLLEGE_ACCOUNTS"] },
    { label: "Profile", href: "/college-accounts/profile", iconName: "UserCircle", roles: ["COLLEGE_ACCOUNTS"] },
  ],
  EXAM_CELL: [
    { label: "Home", href: "/exam-cell", iconName: "LayoutDashboard", roles: ["EXAM_CELL"] },
    { label: "Configure", href: "/exam-cell/mid-configuration", iconName: "ClipboardList", roles: ["EXAM_CELL"] },
    { label: "Attendance", href: "/exam-cell/attendance", iconName: "ClipboardCheck", roles: ["EXAM_CELL"] },
    { label: "Staff", href: "/exam-cell/staff-attendance", iconName: "ClipboardCheck", roles: ["EXAM_CELL"] },
    { label: "Budget", href: "/exam-cell/budget", iconName: "PiggyBank", roles: ["EXAM_CELL"] },
    { label: "Profile", href: "/exam-cell/profile", iconName: "UserCircle", roles: ["EXAM_CELL"] },
  ],
  LOCATION_STAFF_ADMIN: [
    { label: "Home", href: "/location-staff-admin", iconName: "LayoutDashboard", roles: ["LOCATION_STAFF_ADMIN"] },
    { label: "Depts", href: "/location-staff-admin/departments", iconName: "Building2", roles: ["LOCATION_STAFF_ADMIN"] },
    { label: "Shifts", href: "/location-staff-admin/shifts", iconName: "Clock", roles: ["LOCATION_STAFF_ADMIN"] },
    { label: "Reports", href: "/location-staff-admin/reports", iconName: "BarChart3", roles: ["LOCATION_STAFF_ADMIN"] },
    { label: "Profile", href: "/location-staff-admin/profile", iconName: "UserCircle", roles: ["LOCATION_STAFF_ADMIN"] },
  ],
  LOCATION_DEPT_HEAD: [
    { label: "Home", href: "/location-dept-head", iconName: "LayoutDashboard", roles: ["LOCATION_DEPT_HEAD"] },
    { label: "Attendance", href: "/location-dept-head/attendance", iconName: "ClipboardCheck", roles: ["LOCATION_DEPT_HEAD"] },
    { label: "Staff", href: "/location-dept-head/staff", iconName: "UsersRound", roles: ["LOCATION_DEPT_HEAD"] },
    { label: "Shifts", href: "/location-dept-head/shifts", iconName: "Clock", roles: ["LOCATION_DEPT_HEAD"] },
    { label: "Profile", href: "/location-dept-head/profile", iconName: "UserCircle", roles: ["LOCATION_DEPT_HEAD"] },
  ],
  PRINCIPAL: [
    { label: "Home", href: "/principal", iconName: "LayoutDashboard", roles: ["PRINCIPAL"] },
    // Deciding a hiring request is Principal/VP authority, not College
    // Admin's - same exclusion as the sidebar's "Hiring Requests" item above.
    { label: "Vacancies", href: "/principal/vacancies", iconName: "ClipboardList", roles: ["PRINCIPAL"], hideForRealRoles: ["COLLEGE_ADMIN"] },
    { label: "Staff Profiles", href: "/principal/faculty", iconName: "UsersRound", roles: ["PRINCIPAL"] },
    { label: "Profile", href: "/principal/profile", iconName: "UserCircle", roles: ["PRINCIPAL"] },
    // { label: "Staff", href: "/principal/staff", iconName: "UsersRound", roles: ["PRINCIPAL"] },
    // { label: "Leaves", href: "/principal/leave", iconName: "CalendarClock", roles: ["PRINCIPAL"] },
    // { label: "Payroll", href: "/principal/payslips", iconName: "Wallet", roles: ["PRINCIPAL"] },
  ],
  // Dead at runtime - session/client role is normalized to PRINCIPAL for
  // College Admin (see src/app/api/auth/session/route.ts, src/hooks/useAuth.ts),
  // so getNavItemsForRole/BOTTOM_NAV_ITEMS lookups always resolve via the
  // PRINCIPAL key above. Kept only to satisfy Record<UserRole, ...>.
  COLLEGE_ADMIN: [
    { label: "Home", href: "/principal", iconName: "LayoutDashboard", roles: ["COLLEGE_ADMIN"] },
    { label: "Vacancies", href: "/principal/vacancies", iconName: "ClipboardList", roles: ["COLLEGE_ADMIN"] },
    { label: "Staff Profiles", href: "/principal/faculty", iconName: "UsersRound", roles: ["COLLEGE_ADMIN"] },
    { label: "Profile", href: "/principal/profile", iconName: "UserCircle", roles: ["COLLEGE_ADMIN"] },
  ],
  // Same reasoning as COLLEGE_ADMIN just above - Director's session role is
  // also normalized to PRINCIPAL, so this is dead at runtime too. Kept only
  // to satisfy Record<UserRole, ...>.
  DIRECTOR: [
    { label: "Home", href: "/principal", iconName: "LayoutDashboard", roles: ["DIRECTOR"] },
    { label: "Vacancies", href: "/principal/vacancies", iconName: "ClipboardList", roles: ["DIRECTOR"] },
    { label: "Staff Profiles", href: "/principal/faculty", iconName: "UsersRound", roles: ["DIRECTOR"] },
    { label: "Profile", href: "/principal/profile", iconName: "UserCircle", roles: ["DIRECTOR"] },
  ],
  HOD: [
    { label: "Home", href: "/hod", iconName: "LayoutDashboard", roles: ["HOD"] },
    { label: "Pipeline", href: "/hod/pipeline", iconName: "GitBranch", roles: ["HOD"] },
    { label: "Staff Profiles", href: "/hod/faculty", iconName: "UsersRound", roles: ["HOD"] },
    { label: "Profile", href: "/hod/profile", iconName: "UserCircle", roles: ["HOD"] },
    // { label: "Leave", href: "/hod/leave", iconName: "CalendarClock", roles: ["HOD"] },
    // { label: "Payslips", href: "/hod/payslips", iconName: "Wallet", roles: ["HOD"] },
  ],
  // A Department Office login's session role is normalized to "HOD" (see
  // api/auth/session), so it never actually reads this entry - it gets the HOD
  // one above. Present because the map is Record<UserRole, …> and every role
  // needs a key; kept identical so it can't drift into a different answer if
  // some future caller reads it by the un-normalized role.
  DEPARTMENT_OFFICE: [
    { label: "Home", href: "/hod", iconName: "LayoutDashboard", roles: ["HOD"] },
    { label: "Pipeline", href: "/hod/pipeline", iconName: "GitBranch", roles: ["HOD"] },
    { label: "Staff Profiles", href: "/hod/faculty", iconName: "UsersRound", roles: ["HOD"] },
    { label: "Profile", href: "/hod/profile", iconName: "UserCircle", roles: ["HOD"] },
  ],
  COLLEGE_OFFICE: [
    { label: "Home", href: "/college-office", iconName: "LayoutDashboard", roles: ["COLLEGE_OFFICE"] },
    { label: "Students", href: "/college-office/students", iconName: "GraduationCap", roles: ["COLLEGE_OFFICE"] },
    { label: "Import Students", href: "/college-office/students/import", iconName: "Upload", roles: ["COLLEGE_OFFICE"] },
    { label: "Supporting Staff", href: "/college-office/non-technical-staff", iconName: "UsersRound", roles: ["COLLEGE_OFFICE"] },
    { label: "Pay & Promotions", href: "/college-office/staff", iconName: "Wallet", roles: ["COLLEGE_OFFICE"] },
    { label: "Hiring Pipeline", href: "/college-office/pipeline", iconName: "GitBranch", roles: ["COLLEGE_OFFICE"] },
    { label: "Candidates", href: "/college-office/candidates", iconName: "UserCog", roles: ["COLLEGE_OFFICE"] },
    { label: "Attendance", href: "/college-office/attendance", iconName: "ClipboardCheck", roles: ["COLLEGE_OFFICE"] },
    { label: "Staff Attendance", href: "/college-office/staff-attendance", iconName: "ClipboardCheck", roles: ["COLLEGE_OFFICE"] },
    { label: "Budget", href: "/college-office/budget", iconName: "PiggyBank", roles: ["COLLEGE_OFFICE"], hideForRealRoles: ["COLLEGE_ADMIN"] },
    { label: "Profile", href: "/college-office/profile", iconName: "UserCircle", roles: ["COLLEGE_OFFICE"] },
  ],
  COLLEGE_STAFF: [
    { label: "Home", href: "/college-staff", iconName: "LayoutDashboard", roles: ["COLLEGE_STAFF"] },
    { label: "Attendance", href: "/college-staff/attendance", iconName: "ClipboardCheck", roles: ["COLLEGE_STAFF"] },
    { label: "Profile", href: "/college-staff/profile", iconName: "UserCircle", roles: ["COLLEGE_STAFF"] },
  ],
  ACADEMICS: [
    { label: "Home", href: "/academics", iconName: "LayoutDashboard", roles: ["ACADEMICS"] },
    { label: "Curriculum", href: "/academics/course-structure", iconName: "Library", roles: ["ACADEMICS"] },
    { label: "Subjects Matrix", href: "/academics/subjects-matrix", iconName: "FileSpreadsheet", roles: ["ACADEMICS"] },
    { label: "Profile", href: "/academics/profile", iconName: "UserCircle", roles: ["ACADEMICS"] },
  ],
  IQAC_COORDINATOR: [
    { label: "Home", href: "/iqac-coordinator", iconName: "LayoutDashboard", roles: ["IQAC_COORDINATOR"] },
    { label: "Profile", href: "/iqac-coordinator/profile", iconName: "UserCircle", roles: ["IQAC_COORDINATOR"] },
  ],
  T_AND_P: [
    { label: "Home", href: "/t-and-p", iconName: "LayoutDashboard", roles: ["T_AND_P"] },
    { label: "Attendance", href: "/t-and-p/attendance", iconName: "ClipboardCheck", roles: ["T_AND_P"] },
    { label: "Staff", href: "/t-and-p/staff-attendance", iconName: "ClipboardCheck", roles: ["T_AND_P"] },
    { label: "Profile", href: "/t-and-p/profile", iconName: "UserCircle", roles: ["T_AND_P"] },
  ],
  R_AND_D: [
    { label: "Home", href: "/r-and-d", iconName: "LayoutDashboard", roles: ["R_AND_D"] },
    { label: "Publications", href: "/r-and-d/publications", iconName: "FlaskConical", roles: ["R_AND_D"] },
    { label: "Research Profiles", href: "/r-and-d/research-profiles", iconName: "IdCard", roles: ["R_AND_D"] },
    { label: "Citation Metrics", href: "/r-and-d/citation-metrics", iconName: "TrendingUp", roles: ["R_AND_D"] },
    { label: "Consultancy Projects", href: "/r-and-d/consultancy-projects", iconName: "HandCoins", roles: ["R_AND_D"] },
    { label: "Seed Funding", href: "/r-and-d/seed-funding", iconName: "PiggyBank", roles: ["R_AND_D"] },
    { label: "Sponsored Projects", href: "/r-and-d/sponsored-projects", iconName: "Landmark", roles: ["R_AND_D"] },
    { label: "Discovery & Innovation", href: "/r-and-d/discovery-innovation", iconName: "Lightbulb", roles: ["R_AND_D"] },
    { label: "Ph.D. Supervision", href: "/r-and-d/phd-supervision", iconName: "GraduationCap", roles: ["R_AND_D"] },
    { label: "Research Services", href: "/r-and-d/research-services", iconName: "Presentation", roles: ["R_AND_D"] },
    { label: "Hackathons", href: "/r-and-d/hackathons", iconName: "Trophy", roles: ["R_AND_D"] },
    { label: "Innovations", href: "/r-and-d/innovations", iconName: "Sparkles", roles: ["R_AND_D"] },
    { label: "Budget", href: "/r-and-d/budget", iconName: "PiggyBank", roles: ["R_AND_D"] },
    { label: "Profile", href: "/r-and-d/profile", iconName: "UserCircle", roles: ["R_AND_D"] },
  ],
  RND_COORDINATOR: [
    { label: "Home", href: "/rnd-coordinator", iconName: "LayoutDashboard", roles: ["RND_COORDINATOR"] },
  ],
  PANEL_MEMBER: [
    { label: "Home", href: "/panel", iconName: "LayoutDashboard", roles: ["PANEL_MEMBER"] },
    { label: "Teaching", href: "/panel/teaching", iconName: "BookOpen", roles: ["PANEL_MEMBER"] },
    { label: "Students", href: "/panel/students", iconName: "GraduationCap", roles: ["PANEL_MEMBER"] },
    { label: "Profile", href: "/panel/profile", iconName: "UserCircle", roles: ["PANEL_MEMBER"] },
    // { label: "Leave", href: "/panel/leave", iconName: "CalendarClock", roles: ["PANEL_MEMBER"] },
    // { label: "Attendance", href: "/panel/attendance", iconName: "ClipboardCheck", roles: ["PANEL_MEMBER"] },
    // { label: "Payslips", href: "/panel/payslips", iconName: "Wallet", roles: ["PANEL_MEMBER"] },
    // My Interviews injected dynamically when assigned — see Sidebar.tsx
  ],
  SPECIAL_FACULTY: [
    { label: "Home", href: "/special-faculty", iconName: "LayoutDashboard", roles: ["SPECIAL_FACULTY"] },
    { label: "Attendance", href: "/special-faculty/attendance", iconName: "ClipboardCheck", roles: ["SPECIAL_FACULTY"] },
    { label: "Profile", href: "/special-faculty/profile", iconName: "UserCircle", roles: ["SPECIAL_FACULTY"] },
  ],
  ACCOUNTS: [
    { label: "Home", href: "/accounts", iconName: "LayoutDashboard", roles: ["ACCOUNTS"] },
    { label: "Hiring", href: "/accounts/hiring", iconName: "UserCheck", roles: ["ACCOUNTS"] },
    { label: "Pipeline", href: "/accounts/pipeline", iconName: "GitBranch", roles: ["ACCOUNTS"] },
    { label: "Salary", href: "/accounts/salary-structures", iconName: "Landmark", roles: ["ACCOUNTS"] },
    { label: "Profile", href: "/accounts/profile", iconName: "UserCircle", roles: ["ACCOUNTS"] },
  ],
  FINANCE: [
    { label: "Home", href: "/finance", iconName: "LayoutDashboard", roles: ["FINANCE"] },
    { label: "Approvals", href: "/finance/budget-approvals", iconName: "ClipboardCheck", roles: ["FINANCE"] },
    { label: "Payments", href: "/finance/payments", iconName: "IndianRupee", roles: ["FINANCE"] },
    { label: "Reports", href: "/finance/reports", iconName: "BarChart3", roles: ["FINANCE"] },
    { label: "Profile", href: "/finance/profile", iconName: "UserCircle", roles: ["FINANCE"] },
  ],
  PURCHASE_DEPT: [
    { label: "Home", href: "/purchase", iconName: "LayoutDashboard", roles: ["PURCHASE_DEPT"] },
    { label: "Action", href: "/purchase/indents?stage=action", iconName: "Clock", roles: ["PURCHASE_DEPT"] },
    { label: "Indents", href: "/purchase/indents", iconName: "ClipboardList", roles: ["PURCHASE_DEPT"] },
    { label: "Browse", href: "/purchase/browse", iconName: "MapPin", roles: ["PURCHASE_DEPT"] },
    { label: "Profile", href: "/purchase/profile", iconName: "UserCircle", roles: ["PURCHASE_DEPT"] },
  ],
  HR: [
    { label: "Home", href: "/hr", iconName: "LayoutDashboard", roles: ["HR"] },
    { label: "Candidates", href: "/hr/candidates", iconName: "Users", roles: ["HR"] },
    { label: "Requests", href: "/hr/vacancies", iconName: "ClipboardList", roles: ["HR"] },
    { label: "Profile", href: "/hr/profile", iconName: "UserCircle", roles: ["HR"] },
  ],
  VISITOR_PASS_ADMIN: [
    { label: "Home", href: "/visitor-desk", iconName: "LayoutDashboard", roles: ["VISITOR_PASS_ADMIN"] },
    { label: "Scan", href: "/visitor-desk/scan", iconName: "QrCode", roles: ["VISITOR_PASS_ADMIN"] },
    { label: "Walk-in", href: "/visitor-desk/walk-in", iconName: "UserPlus", roles: ["VISITOR_PASS_ADMIN"] },
    { label: "Inside", href: "/visitor-desk/inside", iconName: "Users", roles: ["VISITOR_PASS_ADMIN"] },
  ],
  THEATRE_ADMIN: [

    { label: "Home", href: "/theatre-admin", iconName: "LayoutDashboard", roles: ["THEATRE_ADMIN"] },
    { label: "Shows", href: "/theatre-admin/shows", iconName: "CalendarCheck", roles: ["THEATRE_ADMIN"] },
    { label: "Scan", href: "/theatre-admin/scan", iconName: "QrCode", roles: ["THEATRE_ADMIN"] },
    { label: "Orders", href: "/theatre-admin/orders", iconName: "Receipt", roles: ["THEATRE_ADMIN"] },
  ],
  DEPUTY_CHIEF_WARDEN: [
    { label: "Home", href: "/deputy-chief-warden", iconName: "Building2", roles: ["DEPUTY_CHIEF_WARDEN"] },
    { label: "Profile", href: "/deputy-chief-warden/profile", iconName: "UserCircle", roles: ["DEPUTY_CHIEF_WARDEN"] },
  ],
  WARDEN: [
    { label: "Home", href: "/warden", iconName: "Building2", roles: ["WARDEN"] },
    { label: "Profile", href: "/warden/profile", iconName: "UserCircle", roles: ["WARDEN"] },
  ],
  SCHOLARSHIP_CELL: [
    { label: "Home", href: "/scholarship", iconName: "GraduationCap", roles: ["SCHOLARSHIP_CELL"] },
    { label: "Receipts", href: "/scholarship/receipts", iconName: "IndianRupee", roles: ["SCHOLARSHIP_CELL"] },
    { label: "Profile", href: "/scholarship/profile", iconName: "UserCircle", roles: ["SCHOLARSHIP_CELL"] },
  ],
  WEBMASTER: [
    { label: "Home", href: "/webmaster", iconName: "LayoutDashboard", roles: ["WEBMASTER"] },
    { label: "Credentials", href: "/webmaster/credential-requests", iconName: "KeyRound", roles: ["WEBMASTER"] },
    { label: "Accounts", href: "/webmaster/users", iconName: "Users", roles: ["WEBMASTER"] },
    { label: "Profile", href: "/webmaster/profile", iconName: "UserCircle", roles: ["WEBMASTER"] },
  ],
  STUDENT: [
    { label: "Home", href: "/student", iconName: "LayoutDashboard", roles: ["STUDENT"] },
    { label: "Timetable", href: "/student/timetable", iconName: "CalendarDays", roles: ["STUDENT"] },
    { label: "Attendance", href: "/student/attendance", iconName: "TrendingUp", roles: ["STUDENT"] },
    { label: "Library", href: "/student/library", iconName: "BookOpen", roles: ["STUDENT"] },
  ],
};
