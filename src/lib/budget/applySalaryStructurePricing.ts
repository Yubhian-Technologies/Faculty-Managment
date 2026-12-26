import type { Firestore } from "firebase-admin/firestore";
import { AVAILABLE_FACULTY_STATUSES, isStaffSalariesItem, type BudgetCategoryGroup } from "@/types";
import { PAY_BASIS_LABELS, loadStaffSalaryLines } from "@/lib/budget/staffSalaryLines";

interface StructureInfo {
  grossSalary: number;
  designation: string;
  employmentType: string;
}

// Salary Structures still store the legacy EmploymentType value
// (PERMANENT/CONTRACT/VISITING/PART_TIME) - faculty records now have
// employeeCategory (REGULAR/VISITING/CONTRACT/PART_TIME) instead. Only the
// first spelling differs; the other 3 are unchanged.
function toEmployeeCategory(employmentType: string): string {
  return employmentType === "PERMANENT" ? "REGULAR" : employmentType;
}

// Staff Salaries items whose HOD picked a designation (extras.salaryStructureId)
// must use that structure's server-recorded grossSalary, not whatever price the
// client submitted - closes the gap where a tampered payload could otherwise
// set an arbitrary salary that later feeds Finance's allocatedAmount. The
// headcount (how many active faculty hold that designation in the department)
// is re-derived the same way, for the same reason - a tampered headcount would
// silently inflate the annual total just as much as a tampered price would.
export async function applySalaryStructurePricing(
  db: Firestore,
  collegeId: string,
  groups: BudgetCategoryGroup[],
  department: string
): Promise<BudgetCategoryGroup[]> {
  const structureIds = new Set<string>();
  let hasStaffSalariesItems = false;
  let hasPersonLines = false;
  let hasConsolidatedLines = false;
  for (const group of groups) {
    for (const item of group.items ?? []) {
      if (!isStaffSalariesItem(group.category, item, group.subCategory)) continue;
      hasStaffSalariesItems = true;
      const id = item.extras?.salaryStructureId;
      if (id) structureIds.add(id);
      if (item.extras?.facultyId) hasPersonLines = true;
      if (item.extras?.consolidatedStaff === "1") hasConsolidatedLines = true;
    }
  }
  if (!hasStaffSalariesItems) return groups;

  // Generated per-person / consolidated lines: re-derived here from Payroll,
  // never trusted from the browser.
  const staffLines =
    hasPersonLines || hasConsolidatedLines
      ? await loadStaffSalaryLines(db, collegeId, department)
      : [];
  const personById = new Map(staffLines.map((l) => [l.facultyId, l]));

  const structuresRef = db.collection("colleges").doc(collegeId).collection("salaryStructures");
  const structureEntries = await Promise.all(
    Array.from(structureIds).map(async (id) => {
      const snap = await structuresRef.doc(id).get();
      const data = snap.data() as { grossSalary?: number; designation?: string; employmentType?: string; isActive?: boolean } | undefined;
      const info: StructureInfo | undefined =
        data && data.isActive && data.grossSalary !== undefined && data.designation && data.employmentType
          ? { grossSalary: data.grossSalary, designation: data.designation, employmentType: data.employmentType }
          : undefined;
      return [id, info] as const;
    })
  );
  const structureById = new Map(structureEntries);

  const facultyRef = db.collection("colleges").doc(collegeId).collection("facultyMembers");
  const headcountByStructureId = new Map<string, number>();
  await Promise.all(
    Array.from(structureById.entries()).map(async ([id, info]) => {
      if (!info) return;
      const snap = await facultyRef
        .where("department", "==", department)
        .where("designation", "==", info.designation)
        .where("employeeCategory", "==", toEmployeeCategory(info.employmentType))
        .where("status", "in", AVAILABLE_FACULTY_STATUSES)
        .get();
      headcountByStructureId.set(id, snap.size);
    })
  );

  type Item = BudgetCategoryGroup["items"][number];

  // One generated per-person line: price and details come from Payroll, not from the browser.
  const pricePerson = (item: Item, facultyId: string): Item[] => {
    const line = personById.get(facultyId);
    if (!line) return [];
    // No pay recorded anywhere: the HOD's typed monthly salary is the only price accepted from the browser.
    const typed = Number(item.price);
    const price = line.basis === "MANUAL" ? (Number.isFinite(typed) && typed > 0 ? typed : 0) : line.monthly;
    return [{
      ...item,
      title: line.name,
      description: PAY_BASIS_LABELS[line.basis],
      price,
      extras: { ...item.extras, facultyId, designation: line.designation, payBasis: line.basis, headcount: "1", salaryStructureId: "" },
    }];
  };

  // A designation line (the older way): the structure's gross salary x the department's active headcount.
  const priceDesignation = (item: Item): Item[] => {
    const id = item.extras?.salaryStructureId;
    const info = id ? structureById.get(id) : undefined;
    if (!info) {
      // No verified structure match (Custom pricing, or a stale/inactive
      // structure id) - never trust a client-supplied headcount multiplier
      // without server verification; it collapses to the default of 1.
      return [{ ...item, extras: { ...item.extras, headcount: "" } }];
    }
    return [{
      ...item,
      price: info.grossSalary,
      extras: { ...item.extras, headcount: String(headcountByStructureId.get(id as string) ?? 0) },
    }];
  };

  // A consolidated department Staff Salaries line: server sums every active faculty member's monthly pay.
  const priceConsolidated = (item: Item): Item[] => {
    const totalMonthly = staffLines.reduce((sum, l) => sum + l.monthly, 0);
    const staffCount = staffLines.length;
    const typed = Number(item.price);
    const price = totalMonthly > 0 ? totalMonthly : (Number.isFinite(typed) && typed > 0 ? typed : 0);
    const payBasis = totalMonthly > 0 ? "PAYROLL" : "MANUAL";
    return [{
      ...item,
      title: item.title?.trim() || "Department Staff Salaries",
      description: `${staffCount} active staff (12 months combined)`,
      price,
      extras: {
        ...item.extras,
        consolidatedStaff: "1",
        staffCount: String(staffCount),
        headcount: "1",
        payBasis,
        salaryStructureId: "",
      },
    }];
  };

  return groups.map((group) => ({
    ...group,
    items: (group.items ?? []).flatMap((item) => {
      if (!isStaffSalariesItem(group.category, item, group.subCategory)) return [item];
      if (item.extras?.consolidatedStaff === "1") return priceConsolidated(item);
      const facultyId = item.extras?.facultyId;
      return facultyId ? pricePerson(item, facultyId) : priceDesignation(item);
    }),
  }));
}
