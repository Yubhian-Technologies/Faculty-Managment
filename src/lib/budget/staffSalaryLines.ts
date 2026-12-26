import type { Firestore } from "firebase-admin/firestore";
import { AVAILABLE_FACULTY_STATUSES } from "@/types";
import type { BudgetRequestItem } from "@/types";
import type { PayRevision } from "@/types/payroll";
import { facultyDisplayName } from "@/lib/faculty/facultyDisplayName";
import { istDateKey } from "@/lib/attendance/istTime";
import { grossActual, revisionFor } from "@/lib/payroll/rules";

// Staff Salaries, generated: one budget line per active faculty member of the department, priced at what that
// person is paid. Where the pay comes from, best first:
//   PAYROLL     - the person's own pay in Payroll (employeePay), the revision in force this month (a full month,
//                 the sheet's Gross_Actual: no leave / LOP proration, this is a plan not a payslip);
//   DESIGNATION - no pay recorded for them yet: the college's Salary Structure for their designation + category;
//   MANUAL      - neither exists: price 0 and the HOD types it (the only price the server accepts from the client).
// The browser never decides these: the server re-derives every generated line when a budget is saved.

export type PayBasis = "PAYROLL" | "DESIGNATION" | "MANUAL";

export const PAY_BASIS_LABELS: Record<PayBasis, string> = {
  PAYROLL: "Payroll pay",
  DESIGNATION: "Designation scale",
  MANUAL: "No pay recorded - enter monthly salary",
};

export interface StaffSalaryLine {
  facultyId: string;
  name: string;
  designation: string;
  employeeCategory: string;
  monthly: number;
  basis: PayBasis;
}

// Salary Structures keep the legacy spelling PERMANENT; faculty records say REGULAR. The other three match.
const toEmployeeCategory = (employmentType: string) => (employmentType === "PERMANENT" ? "REGULAR" : employmentType);

/** The pay in force for `month` ("YYYY-MM"); before a person's first revision, their first one (upcoming pay). */
export function payRevisionForBudget(revisions: PayRevision[] | undefined, month: string): PayRevision | null {
  if (!revisions || revisions.length === 0) return null;
  return revisionFor(revisions, month)
    ?? [...revisions].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))[0];
}

/** Monthly salary + where it came from. Pure, so the rule is testable without Firestore. */
export function monthlyPayFor(
  revisions: PayRevision[] | undefined,
  structureGross: number | undefined,
  month: string,
): { monthly: number; basis: PayBasis } {
  const rev = payRevisionForBudget(revisions, month);
  if (rev) {
    const monthly = grossActual(rev.amounts);
    if (monthly > 0) return { monthly, basis: "PAYROLL" };
  }
  if (structureGross !== undefined && structureGross > 0) return { monthly: structureGross, basis: "DESIGNATION" };
  return { monthly: 0, basis: "MANUAL" };
}

export const currentPayMonth = (now: Date = new Date()) => istDateKey(now).slice(0, 7);

/** Active faculty of one department with their monthly pay. Resigned / retired people are left out. */
export async function loadStaffSalaryLines(
  db: Firestore,
  collegeId: string,
  department: string,
  month: string = currentPayMonth(),
): Promise<StaffSalaryLine[]> {
  if (!department.trim()) return [];
  const college = db.collection("colleges").doc(collegeId);

  const [facultySnap, structureSnap] = await Promise.all([
    college.collection("facultyMembers")
      .where("department", "==", department)
      .where("status", "in", AVAILABLE_FACULTY_STATUSES)
      .get(),
    college.collection("salaryStructures").get(),
  ]);

  // designation|category -> gross, from the ACTIVE structures only.
  const scale = new Map<string, number>();
  for (const d of structureSnap.docs) {
    const s = d.data() as { isActive?: boolean; designation?: string; employmentType?: string; grossSalary?: number };
    if (s.isActive && s.designation && s.employmentType && typeof s.grossSalary === "number") {
      scale.set(`${s.designation}|${toEmployeeCategory(s.employmentType)}`, s.grossSalary);
    }
  }

  const people = facultySnap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
  const pays = await Promise.all(people.map((p) => college.collection("employeePay").doc(`FACULTY_${p.id}`).get()));

  return people.map((p, i) => {
    const designation = String(p.data.designation ?? "");
    const employeeCategory = String(p.data.employeeCategory ?? "");
    const revisions = (pays[i].data() as { revisions?: PayRevision[] } | undefined)?.revisions;
    const { monthly, basis } = monthlyPayFor(revisions, scale.get(`${designation}|${employeeCategory}`), month);
    return {
      facultyId: p.id,
      name: facultyDisplayName(p.data as { legalName?: string; honorific?: string }) || String(p.data.name ?? "").trim() || "(no name)",
      designation,
      employeeCategory,
      monthly,
      basis,
    };
  }).sort((a, b) => a.name.localeCompare(b.name));
}

/** A generated line as a budget item: monthly pay per person; the category's x12 gives the annual cost. */
export function staffLineToItem(l: StaffSalaryLine): BudgetRequestItem {
  return {
    id: `staff_${l.facultyId}`,
    title: l.name,
    description: PAY_BASIS_LABELS[l.basis],
    price: l.monthly,
    extras: { facultyId: l.facultyId, designation: l.designation, payBasis: l.basis, headcount: "1", salaryStructureId: "" },
    customFields: [],
  };
}

export function applyHikePercent(baseMonthly: number, hikePercent: number): number {
  const safeBase = Number.isFinite(baseMonthly) && baseMonthly > 0 ? baseMonthly : 0;
  const safeHike = Number.isFinite(hikePercent) ? hikePercent : 0;
  return Math.max(0, Math.round(safeBase * (1 + safeHike / 100)));
}

/** Consolidated single-line Staff Salaries total across all active faculty in the department. */
export function consolidatedStaffSalaryItem(
  lines: StaffSalaryLine[],
  hikePercent: number = 0
): BudgetRequestItem | null {
  if (lines.length === 0) return null;
  const baseMonthly = lines.reduce((sum, l) => sum + l.monthly, 0);
  const safeHike = Number.isFinite(hikePercent) ? hikePercent : 0;
  const totalMonthly = applyHikePercent(baseMonthly, safeHike);
  const pricedCount = lines.filter((l) => l.monthly > 0).length;
  const unsetCount = lines.length - pricedCount;
  const specParts = [`${lines.length} active staff in dept`];
  if (baseMonthly > 0 && safeHike !== 0) {
    specParts.push(`Base ₹${baseMonthly.toLocaleString("en-IN")}/mo + ${safeHike}% hike`);
  } else if (safeHike !== 0) {
    specParts.push(`${safeHike}% hike set by College Office`);
  }
  if (pricedCount > 0 && unsetCount > 0) {
    specParts.push(`${pricedCount} with payroll/scale, ${unsetCount} unset`);
  } else if (pricedCount === 0) {
    specParts.push("No pay recorded - enter combined monthly salary");
  }
  return {
    id: "staff_salary_consolidated",
    subCategory: "Staff Salaries",
    title: "Department Staff Salaries",
    description:
      safeHike !== 0
        ? `${lines.length} active staff (12 months combined · ${safeHike}% office hike)`
        : `${lines.length} active staff (12 months combined)`,
    price: totalMonthly,
    extras: {
      consolidatedStaff: "1",
      staffCount: String(lines.length),
      headcount: "1",
      baseMonthly: String(baseMonthly),
      hikePercent: String(safeHike),
      payBasis: baseMonthly > 0 ? "PAYROLL" : "MANUAL",
      specification: specParts.join(" · "),
      quantity: `${lines.length} staff`,
      justification:
        safeHike !== 0
          ? `Annual department staff salaries (with ${safeHike}% office hike)`
          : "Annual department staff salaries",
      salaryStructureId: "",
    },
    customFields: [],
  };
}
