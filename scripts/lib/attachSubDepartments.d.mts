export type Dept = { id: string; name: string; code?: string; collegeId?: string; parentDepartmentId?: string; hasSubDepartments?: boolean; isActive?: boolean; secondaryDepartments?: string[]; courseScopes?: Record<string, { assignedYears?: number[]; secondaryDepartments?: string[] }>; [k: string]: unknown };
export interface AttachPlan {
  errors: string[];
  parentDoc: Record<string, unknown> & { name: string; code: string };
  children: { id: string; name: string; code?: string }[];
  staleFlags: { id: string; name: string; field: string; value: unknown }[];
  locks: { id: string; data: { field: string } }[];
}
export function keyDocId(field: "name" | "code", raw: string): string;
export function planAttach(departments: Dept[], keys: { id: string; departmentId?: string }[], spec: { parentName: string; parentCode: string; childCodes: string[] }): AttachPlan;
export function applyPlan(departments: Dept[], plan: AttachPlan, parentId: string): Dept[];
