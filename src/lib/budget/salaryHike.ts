import type { Firestore } from "firebase-admin/firestore";
import { applyHikePercent } from "@/lib/budget/staffSalaryLines";

export interface SalaryHikeConfig {
  academicYear: string;
  defaultHikePercent: number;
  departmentHikes: Record<string, number>;
  updatedBy?: string;
  updatedByName?: string;
  updatedAt?: unknown;
}

export function salaryHikeDocId(academicYear: string): string {
  const clean = academicYear.trim().replace(/[^a-zA-Z0-9_-]/g, "_");
  return clean || "default";
}

export function clampHikePercent(value: unknown): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return 0;
  return Math.max(-50, Math.min(200, Math.round(num * 100) / 100));
}

export async function loadSalaryHikeConfig(
  db: Firestore,
  collegeId: string,
  academicYear: string
): Promise<SalaryHikeConfig> {
  const docId = salaryHikeDocId(academicYear);
  const snap = await db
    .collection("colleges")
    .doc(collegeId)
    .collection("budgetSalaryHikes")
    .doc(docId)
    .get();

  const data = snap.data() as Partial<SalaryHikeConfig> | undefined;
  const rawDeptHikes = data?.departmentHikes && typeof data.departmentHikes === "object" ? data.departmentHikes : {};
  const departmentHikes: Record<string, number> = {};
  for (const [dept, val] of Object.entries(rawDeptHikes)) {
    if (dept.trim() && Number.isFinite(Number(val))) {
      departmentHikes[dept.trim()] = clampHikePercent(val);
    }
  }

  return {
    academicYear: academicYear.trim(),
    defaultHikePercent: clampHikePercent(data?.defaultHikePercent ?? 0),
    departmentHikes,
    updatedBy: data?.updatedBy,
    updatedByName: data?.updatedByName,
    updatedAt: data?.updatedAt,
  };
}

export async function getSalaryHikePercent(
  db: Firestore,
  collegeId: string,
  academicYear: string | undefined,
  department: string
): Promise<number> {
  if (!academicYear?.trim()) return 0;
  const cfg = await loadSalaryHikeConfig(db, collegeId, academicYear);
  const deptKey = department.trim();
  if (deptKey && Object.prototype.hasOwnProperty.call(cfg.departmentHikes, deptKey)) {
    return cfg.departmentHikes[deptKey];
  }
  return cfg.defaultHikePercent;
}

export { applyHikePercent };
