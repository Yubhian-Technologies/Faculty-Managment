import { budgetUnitTypeForRequest, type BudgetUnitType } from "@/lib/budget/budgetUnits";
import { collegeOfficeRecurringSubtotals } from "@/lib/budget/unitTemplates";
import {
  categoryGroupTotal,
  incomeTotal,
  sectionTotal,
  type BudgetRequest,
  type BudgetRequestStatus,
} from "@/types";

export interface ConsolidatedUnitRow {
  request: BudgetRequest;
  unitType: BudgetUnitType;
  incomeTotal: number;
  nonRecurringTotal: number;
  recurringTotal: number;
  /** When R&D Office submits an authoritative R&D budget, academic dept rough RESEARCH – INHOUSE is excluded here so it isn't double-counted. */
  effectiveRecurringTotal: number;
  deptRoughRndTotal: number;
  total: number;
  effectiveTotal: number;
  itemCount: number;
}

export interface ConsolidatedCategoryRow {
  section: "Non Recurring" | "Recurring";
  category: string;
  unitNames: string[];
  itemCount: number;
  total: number;
}

export interface ConsolidatedReportSummary {
  unitRows: ConsolidatedUnitRow[];
  categoryRows: ConsolidatedCategoryRow[];
  academicDeptCount: number;
  officeUnitCount: number;
  hasAuthoritativeRndOffice: boolean;
  rndOfficeTotal: number;
  deptRoughRndTotal: number;
  totalIncome: number;
  physicalTotal: number;
  academicTotal: number;
  personnelTotal: number;
  nonRecurringTotal: number;
  recurringTotal: number;
  surplusBeforeCapex: number;
  netSurplusAfterCapex: number;
  grandTotal: number;
}

const REJECTED_STATUSES = new Set<BudgetRequestStatus>([
  "PRINCIPAL_REJECTED",
  "FINANCE_REJECTED",
  "MANAGEMENT_REJECTED",
]);

export type ConsolidatedStageFilter =
  | "ALL_ACTIVE"
  | "ACCEPTED_AND_UP"
  | "FINANCE_APPROVED"
  | "PENDING_ONLY"
  | "ALL";

function isDeptRoughRndCategory(category: string | undefined): boolean {
  const clean = (category ?? "").trim().toUpperCase();
  return clean === "RESEARCH – INHOUSE" || clean === "RESEARCH - INHOUSE" || clean === "INHOUSE R&D ACTIVITIES";
}

export function buildConsolidatedBudgetReport(
  requests: BudgetRequest[],
  options: {
    academicYear?: string;
    unitTypeFilter?: "ALL" | BudgetUnitType;
    stageFilter?: ConsolidatedStageFilter;
    search?: string;
  } = {}
): ConsolidatedReportSummary {
  const {
    academicYear = "ALL",
    unitTypeFilter = "ALL",
    stageFilter = "ALL_ACTIVE",
    search = "",
  } = options;
  const q = search.trim().toLowerCase();

  // Check across all non-rejected requests in the selected year/stage whether R&D Office filled an authoritative R&D budget.
  const stageFilteredForYear = requests.filter((r) => {
    if (academicYear !== "ALL" && r.academicYear !== academicYear) return false;
    if (stageFilter === "ALL_ACTIVE" && REJECTED_STATUSES.has(r.status)) return false;
    if (
      stageFilter === "ACCEPTED_AND_UP" &&
      r.status !== "PRINCIPAL_ACCEPTED" &&
      r.status !== "L1_FROZEN" &&
      r.status !== "FINANCE_APPROVED"
    ) {
      return false;
    }
    if (stageFilter === "FINANCE_APPROVED" && r.status !== "FINANCE_APPROVED") return false;
    if (
      stageFilter === "PENDING_ONLY" &&
      r.status !== "PENDING_SUBMISSION" &&
      r.status !== "PENDING_PRINCIPAL_VERIFICATION" &&
      r.status !== "RETURNED_TO_HOD"
    ) {
      return false;
    }
    return true;
  });

  const rndOfficeRow = stageFilteredForYear.find(
    (r) =>
      (r.unitRole === "R_AND_D" || r.department === "R&D Office") &&
      (sectionTotal(r.recurring) > 0 || (r.recurring ?? []).some((g) => (g.items ?? []).length > 0))
  );
  const hasAuthoritativeRndOffice = !!rndOfficeRow;
  const rndOfficeTotal = rndOfficeRow ? sectionTotal(rndOfficeRow.recurring) : 0;

  const filtered = stageFilteredForYear.filter((r) => {
    const uType = budgetUnitTypeForRequest(r);
    if (unitTypeFilter !== "ALL" && uType !== unitTypeFilter) return false;

    if (q) {
      const hay = `${r.department} ${r.title} ${r.hodName} ${r.academicYear}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  let deptRoughRndTotal = 0;

  const unitRows: ConsolidatedUnitRow[] = filtered
    .map((r) => {
      const unitType = budgetUnitTypeForRequest(r);
      const inc = incomeTotal(r.income);
      const nr = sectionTotal(r.nonRecurring);
      const rec = sectionTotal(r.recurring);
      const roughRnd =
        unitType === "DEPARTMENT"
          ? (r.recurring ?? [])
              .filter((g) => isDeptRoughRndCategory(g.category))
              .reduce((s, g) => s + categoryGroupTotal(g), 0)
          : 0;
      deptRoughRndTotal += roughRnd;
      const effectiveRecurring = hasAuthoritativeRndOffice && unitType === "DEPARTMENT"
        ? Math.max(0, rec - roughRnd)
        : rec;
      const itemCount =
        (r.nonRecurring ?? []).reduce((s, g) => s + (g.items?.length ?? 0), 0) +
        (r.recurring ?? []).reduce((s, g) => s + (g.items?.length ?? 0), 0);
      return {
        request: r,
        unitType,
        incomeTotal: inc,
        nonRecurringTotal: nr,
        recurringTotal: rec,
        effectiveRecurringTotal: effectiveRecurring,
        deptRoughRndTotal: roughRnd,
        total: nr + rec,
        effectiveTotal: nr + effectiveRecurring,
        itemCount,
      };
    })
    .sort((a, b) => {
      if (a.unitType !== b.unitType) return a.unitType === "DEPARTMENT" ? -1 : 1;
      return a.request.department.localeCompare(b.request.department);
    });

  const catMap = new Map<
    string,
    { section: "Non Recurring" | "Recurring"; category: string; units: Set<string>; itemCount: number; total: number }
  >();

  for (const row of unitRows) {
    const r = row.request;
    for (const [secLabel, groups] of [
      ["Non Recurring", r.nonRecurring ?? []] as const,
      ["Recurring", r.recurring ?? []] as const,
    ]) {
      for (const g of groups) {
        const cat = g.category?.trim();
        if (!cat) continue;
        // Skip dept rough R&D from Consolidated category sums when R&D Office has submitted authoritative figures.
        if (
          secLabel === "Recurring" &&
          hasAuthoritativeRndOffice &&
          row.unitType === "DEPARTMENT" &&
          isDeptRoughRndCategory(cat)
        ) {
          continue;
        }
        const groupTot = categoryGroupTotal(g);
        const key = `${secLabel}::${cat.toLowerCase()}`;
        const existing = catMap.get(key) ?? {
          section: secLabel,
          category: cat,
          units: new Set<string>(),
          itemCount: 0,
          total: 0,
        };
        existing.units.add(r.department);
        existing.itemCount += g.items?.length ?? 0;
        existing.total += groupTot;
        catMap.set(key, existing);
      }
    }
  }

  const categoryRows: ConsolidatedCategoryRow[] = Array.from(catMap.values())
    .map((entry) => ({
      section: entry.section,
      category: entry.category,
      unitNames: Array.from(entry.units).sort(),
      itemCount: entry.itemCount,
      total: entry.total,
    }))
    .sort((a, b) => {
      if (a.section !== b.section) return a.section === "Non Recurring" ? -1 : 1;
      return b.total - a.total || a.category.localeCompare(b.category);
    });

  const deptSet = new Set(unitRows.filter((u) => u.unitType === "DEPARTMENT").map((u) => u.request.department));
  const officeSet = new Set(unitRows.filter((u) => u.unitType === "OFFICE_UNIT").map((u) => u.request.department));
  const totalIncome = unitRows.reduce((s, r) => s + r.incomeTotal, 0);
  const nonRecurringTotal = unitRows.reduce((s, r) => s + r.nonRecurringTotal, 0);
  const recurringTotal = unitRows.reduce((s, r) => s + r.effectiveRecurringTotal, 0);

  const officeReq = unitRows.find((u) => u.request.unitRole === "COLLEGE_OFFICE" || u.request.department === "College Office")?.request;
  const officeBreakdown = collegeOfficeRecurringSubtotals(officeReq?.recurring);
  const surplusBeforeCapex = totalIncome - recurringTotal;
  const netSurplusAfterCapex = surplusBeforeCapex - nonRecurringTotal;

  return {
    unitRows,
    categoryRows,
    academicDeptCount: deptSet.size,
    officeUnitCount: officeSet.size,
    hasAuthoritativeRndOffice,
    rndOfficeTotal,
    deptRoughRndTotal,
    totalIncome,
    physicalTotal: officeBreakdown.physicalTotal,
    academicTotal: officeBreakdown.academicTotal,
    personnelTotal: officeBreakdown.personnelTotal,
    nonRecurringTotal,
    recurringTotal,
    surplusBeforeCapex,
    netSurplusAfterCapex,
    grandTotal: nonRecurringTotal + recurringTotal,
  };
}
