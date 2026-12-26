import type { UserRole } from "@/types/core";

export type BudgetUnitType = "DEPARTMENT" | "OFFICE_UNIT";

export interface BudgetOfficeUnitConfig {
  role: UserRole;
  departmentName: string;
  label: string;
  basePath: string;
  /** True when the unit is wired in code/API but kept hidden from UI & automatic cycle seeding for now. */
  hidden?: boolean;
}

export const BUDGET_OFFICE_UNITS: readonly BudgetOfficeUnitConfig[] = [
  {
    role: "LIBRARY",
    departmentName: "Library",
    label: "Library",
    basePath: "/library/budget",
  },
  {
    role: "EXAM_CELL",
    departmentName: "Exam Cell",
    label: "Exam Cell",
    basePath: "/exam-cell/budget",
  },
  {
    role: "PLACEMENT_DEPT",
    departmentName: "Placement Cell",
    label: "Placement Cell",
    basePath: "/placement-dept/budget",
  },
  {
    role: "R_AND_D",
    departmentName: "R&D Office",
    label: "R&D Office",
    basePath: "/r-and-d/budget",
  },
  {
    role: "COLLEGE_OFFICE",
    departmentName: "College Office",
    label: "College Office",
    basePath: "/college-office/budget",
  },
  {
    role: "PD",
    departmentName: "Physical Education (PD)",
    label: "Physical Education (PD)",
    basePath: "/pd/budget",
  },
  {
    role: "HOSTEL",
    departmentName: "Hostel",
    label: "Hostel",
    basePath: "/hostel/budget",
    hidden: true,
  },
];

export const BUDGET_OFFICE_ROLES: readonly UserRole[] = BUDGET_OFFICE_UNITS.map((u) => u.role);
export const ACTIVE_BUDGET_OFFICE_UNITS: readonly BudgetOfficeUnitConfig[] = BUDGET_OFFICE_UNITS.filter(
  (u) => !u.hidden
);

const BY_ROLE = new Map<string, BudgetOfficeUnitConfig>(
  BUDGET_OFFICE_UNITS.map((u) => [u.role, u])
);
const BY_DEPARTMENT = new Map<string, BudgetOfficeUnitConfig>(
  BUDGET_OFFICE_UNITS.map((u) => [u.departmentName.toLowerCase(), u])
);

export function getBudgetOfficeUnit(role: string | undefined | null): BudgetOfficeUnitConfig | undefined {
  return role ? BY_ROLE.get(role) : undefined;
}

export function isBudgetOfficeRole(role: string | undefined | null): boolean {
  return !!role && BY_ROLE.has(role);
}

export function budgetUnitTypeForRequest(req: {
  unitType?: BudgetUnitType;
  unitRole?: UserRole;
  department?: string;
}): BudgetUnitType {
  if (req.unitType) return req.unitType;
  if (req.unitRole && BY_ROLE.has(req.unitRole)) return "OFFICE_UNIT";
  if (req.department && BY_DEPARTMENT.has(req.department.trim().toLowerCase())) return "OFFICE_UNIT";
  return "DEPARTMENT";
}

export function budgetRouteForRequest(req: {
  isEmergency?: boolean;
  unitRole?: UserRole;
  department?: string;
}): string {
  if (req.isEmergency) return "/principal/budget";
  const byRole = req.unitRole ? BY_ROLE.get(req.unitRole) : undefined;
  if (byRole) return byRole.basePath;
  const byDept = req.department ? BY_DEPARTMENT.get(req.department.trim().toLowerCase()) : undefined;
  if (byDept) return byDept.basePath;
  return "/hod/budget";
}
