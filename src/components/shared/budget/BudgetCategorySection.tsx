"use client";

import { useState } from "react";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/utils";
import {
  BudgetSectionTable,
  emptyTemplateItem,
  isBudgetItemStarted,
} from "@/components/shared/budget/BudgetItemsTable";
import {
  incomeTotal,
  isStaffSalariesItem,
  sectionTotal,
  subCategoriesForCategory,
  type BudgetCategoryGroup,
  type BudgetRequestItem,
  type BudgetSuggestions,
} from "@/types";
import { collegeOfficeRecurringSubtotals } from "@/lib/budget/unitTemplates";

export function emptyBudgetCategoryGroup(): BudgetCategoryGroup {
  return {
    id: crypto.randomUUID(),
    category: "",
    items: [emptyTemplateItem()],
    priority: "NORMAL",
  };
}

/**
 * Seeds a complete pre-filled template of groups covering every category (and
 * sub-category) in `categories`, merging in any previously saved items so edits
 * or drafts never lose entered data while keeping remaining categories ready to fill.
 */
export function buildTemplateGroups(
  categories: readonly string[],
  existing?: BudgetCategoryGroup[] | null,
  hiddenSubCategories?: readonly string[],
  subCategoriesMap?: Record<string, readonly string[]>
): BudgetCategoryGroup[] {
  const hiddenSet = new Set(hiddenSubCategories ?? []);
  const saved = existing ?? [];
  const standardCats = categories.filter((c) => c !== "Other");
  const standardSet = new Set(standardCats);

  const result: BudgetCategoryGroup[] = [];

  for (const cat of standardCats) {
    const matchingGroups = saved.filter((g) => g.category === cat);
    const allowedSubs = (subCategoriesMap?.[cat] ?? subCategoriesForCategory(cat)).filter((s) => !hiddenSet.has(s));
    const savedItems: BudgetRequestItem[] = matchingGroups.flatMap((g) =>
      (g.items ?? []).map((it) => ({
        ...it,
        ...(it.subCategory ?? g.subCategory ? { subCategory: it.subCategory ?? g.subCategory } : {}),
        extras: { quantity: "", specification: "", justification: "", ...(it.extras ?? {}) } as Record<string, string>,
      }))
    );

    if (allowedSubs.length > 0) {
      const mergedItems: BudgetRequestItem[] = [];
      const consumedIds = new Set<string>();

      for (const sub of allowedSubs) {
        const subItems = savedItems.filter((it) => it.subCategory === sub);
        if (sub === "Staff Salaries" && subItems.length > 0) {
          const alreadyConsolidated = subItems.find((it) => it.extras?.consolidatedStaff === "1");
          if (alreadyConsolidated) {
            consumedIds.add(alreadyConsolidated.id);
            for (const it of subItems) consumedIds.add(it.id);
            mergedItems.push(alreadyConsolidated);
          } else {
            // Collapse legacy per-faculty saved items into one consolidated department total row.
            const legacyMonthlySum = subItems.reduce((s, it) => s + (Number(it.price) || 0), 0);
            const hasIndividualPeople = subItems.some((it) => !!it.extras?.facultyId);
            if (hasIndividualPeople) {
              for (const it of subItems) consumedIds.add(it.id);
              mergedItems.push({
                id: "staff_salary_consolidated",
                subCategory: "Staff Salaries",
                title: "Department Staff Salaries",
                description: `${subItems.length} active staff (12 months combined)`,
                price: legacyMonthlySum,
                extras: {
                  consolidatedStaff: "1",
                  staffCount: String(subItems.length),
                  headcount: "1",
                  payBasis: legacyMonthlySum > 0 ? "PAYROLL" : "MANUAL",
                  specification:
                    legacyMonthlySum > 0
                      ? `${subItems.length} active staff in dept`
                      : `${subItems.length} active staff in dept · No pay recorded - enter combined monthly salary`,
                  quantity: `${subItems.length} staff`,
                  justification: "Annual department staff salaries",
                  salaryStructureId: "",
                },
                customFields: [],
              });
            } else {
              for (const it of subItems) {
                consumedIds.add(it.id);
                mergedItems.push(it);
              }
            }
          }
        } else if (subItems.length > 0) {
          for (const it of subItems) {
            consumedIds.add(it.id);
            mergedItems.push(it);
          }
        } else if (sub === "Staff Salaries") {
          mergedItems.push({
            ...emptyTemplateItem(sub),
            title: "Department Staff Salaries",
            description: "All active department staff (12 months combined)",
            extras: {
              consolidatedStaff: "1",
              staffCount: "0",
              headcount: "1",
              payBasis: "MANUAL",
              quantity: "",
              specification: "Combined monthly department payroll",
              justification: "Annual department staff salaries",
            },
          });
        } else {
          mergedItems.push(emptyTemplateItem(sub));
        }
      }

      for (const it of savedItems) {
        if (consumedIds.has(it.id)) continue;
        if (it.subCategory && hiddenSet.has(it.subCategory)) continue;
        mergedItems.push(it);
      }

      result.push({
        id: matchingGroups[0]?.id ?? crypto.randomUUID(),
        category: cat,
        priority: matchingGroups[0]?.priority ?? "NORMAL",
        items: mergedItems,
      });
    } else {
      result.push({
        id: matchingGroups[0]?.id ?? crypto.randomUUID(),
        category: cat,
        priority: matchingGroups[0]?.priority ?? "NORMAL",
        items: savedItems.length > 0 ? savedItems : [emptyTemplateItem()],
      });
    }
  }

  for (const g of saved) {
    if (standardSet.has(g.category)) continue;
    const filteredItems = (g.items ?? [])
      .filter((it) => !(it.subCategory && hiddenSet.has(it.subCategory)))
      .map((it) => ({
        ...it,
        ...(it.subCategory ?? g.subCategory ? { subCategory: it.subCategory ?? g.subCategory } : {}),
        extras: { quantity: "", specification: "", justification: "", ...(it.extras ?? {}) },
      }));
    if (filteredItems.length === 0) continue;
    result.push({
      id: g.id ?? crypto.randomUUID(),
      category: g.category,
      priority: g.priority ?? "NORMAL",
      items: filteredItems,
    });
  }

  return result;
}

/** Filters template groups down to only rows where the user entered data. */
export function cleanStartedGroups(groups: BudgetCategoryGroup[]): BudgetCategoryGroup[] {
  return groups
    .map((g) => ({
      ...g,
      items: (g.items ?? []).filter((it) => isBudgetItemStarted(it)),
    }))
    .filter((g) => g.items.length > 0);
}

/** Validates started rows before submission; returns first validation error or null. */
export function validateStartedGroups(
  groups: BudgetCategoryGroup[],
  options: { requireManualDetails?: boolean } = {}
): string | null {
  const { requireManualDetails = false } = options;

  for (const group of groups) {
    if (!group.category.trim()) {
      return "Select or enter a category for every filled row.";
    }
    for (const item of group.items ?? []) {
      if (!item.title.trim()) {
        return `Enter an Item name under "${group.category}".`;
      }
      if (requireManualDetails && !isStaffSalariesItem(group.category, item, group.subCategory)) {
        const isZeroQty = item.extras.quantity?.trim() === "0";
        if (!item.description.trim()) {
          return `Enter a Description for "${item.title}" (${group.category}).`;
        }
        if (!isZeroQty && !(item.price > 0)) {
          return `Enter Unit Price (greater than 0) for "${item.title}" (${group.category}).`;
        }
        if (!(item.extras.justification ?? "").trim()) {
          return `Enter Justification for "${item.title}" (${group.category}).`;
        }
      }
    }
  }
  return null;
}

interface BudgetCategorySectionProps {
  label: string;
  categories: readonly string[];
  groups: BudgetCategoryGroup[];
  onChange?: (groups: BudgetCategoryGroup[]) => void;
  readOnly?: boolean;
  department?: string;
  // Finance's review view only - checkboxes + per-item return reasons.
  selectable?: boolean;
  selectedIds?: Set<string>;
  onToggleItem?: (itemId: string, label: string) => void;
  itemReasons?: Record<string, string>;
  onReasonChange?: (itemId: string, reason: string) => void;
  // Preserved on API callers; kept for signature compatibility.
  showPriority?: boolean;
  // Auto-fill suggestions (Staff Salaries from Payroll, or previous year's lines).
  suggestions?: BudgetSuggestions | null;
  hiddenSubCategories?: readonly string[];
  subCategoriesMap?: Record<string, readonly string[]>;
}

export function BudgetCategorySection({
  label,
  categories,
  groups,
  onChange,
  readOnly = false,
  department,
  selectable,
  selectedIds,
  onToggleItem,
  itemReasons,
  onReasonChange,
  suggestions,
  hiddenSubCategories,
  subCategoriesMap,
}: BudgetCategorySectionProps) {
  const [note, setNote] = useState("");
  const hiddenSet = new Set(hiddenSubCategories ?? []);
  const allowSalaryQuickLoad =
    !readOnly &&
    categories.includes("FACULTY/STAFF DEVELOPMENT") &&
    !hiddenSet.has("Staff Salaries") &&
    !!suggestions &&
    suggestions.staffSalaries.length > 0;
  const hasPrevious = !readOnly && !!suggestions?.previous;

  function handleLoadPayrollSalaries() {
    if (!suggestions || suggestions.staffSalaries.length === 0 || !onChange) return;
    const [y, m] = suggestions.payMonth.split("-");
    const salaryItems: BudgetRequestItem[] = suggestions.staffSalaries.map((i) => ({
      ...i,
      subCategory: "Staff Salaries",
      extras: { ...i.extras },
    }));

    const existingIdx = groups.findIndex((g) => g.category === "FACULTY/STAFF DEVELOPMENT");
    if (existingIdx >= 0) {
      const target = groups[existingIdx];
      const keptOtherSubs = target.items.filter(
        (it) => !isStaffSalariesItem(target.category, it, target.subCategory)
      );
      const updated = {
        ...target,
        items: [...salaryItems, ...keptOtherSubs],
      };
      onChange(groups.map((g, gi) => (gi === existingIdx ? updated : g)));
    } else {
      onChange([
        ...groups,
        {
          id: crypto.randomUUID(),
          category: "FACULTY/STAFF DEVELOPMENT",
          priority: "NORMAL",
          items: salaryItems,
        },
      ]);
    }
    const staffCount = salaryItems[0]?.extras.staffCount ?? String(salaryItems.length);
    setNote(
      `Loaded combined 12-month salaries for ${staffCount} active faculty (pay as of ${m}/${y}).`
    );
  }

  function handleFillFromLastYear() {
    if (!suggestions?.previous || !onChange) return;
    const prev = suggestions.previous;
    const prevGroups = categories.some((c) => c === "Infrastructure Builtup")
      ? prev.nonRecurring
      : prev.recurring;
    if (prevGroups.length === 0) return;

    const copied = prevGroups.map((g) => ({
      ...g,
      id: crypto.randomUUID(),
      items: g.items.map((it) => ({
        ...it,
        id: crypto.randomUUID(),
        subCategory: it.subCategory ?? g.subCategory,
        extras: { ...it.extras },
        customFields: (it.customFields ?? []).map((f) => ({ ...f })),
      })),
    }));
    onChange(buildTemplateGroups(categories, copied, hiddenSubCategories));
    setNote(`Filled from "${prev.title}" (${prev.academicYear}). Review quantities and unit prices.`);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{label}</h3>
          <span className="text-sm font-semibold">{formatCurrency(sectionTotal(groups))}</span>
        </div>
        {(allowSalaryQuickLoad || hasPrevious) && (
          <div className="flex flex-wrap items-center gap-2">
            {allowSalaryQuickLoad && (
              <Button type="button" variant="outline" size="sm" onClick={handleLoadPayrollSalaries}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" />
                Load Staff Salaries from Payroll
              </Button>
            )}
            {hasPrevious && (
              <Button type="button" variant="outline" size="sm" onClick={handleFillFromLastYear}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" />
                Fill from Last Year
              </Button>
            )}
          </div>
        )}
      </div>

      {note && (
        <p className="text-xs text-muted-foreground rounded-md border bg-muted/30 px-3 py-2">{note}</p>
      )}

      <BudgetSectionTable
        label={label}
        categories={categories}
        groups={groups}
        onChange={onChange}
        readOnly={readOnly}
        department={department}
        hiddenSubCategories={hiddenSubCategories}
        subCategoriesMap={subCategoriesMap}
        selectable={selectable}
        selectedIds={selectedIds}
        onToggleItem={onToggleItem}
        itemReasons={itemReasons}
        onReasonChange={onReasonChange}
      />
    </div>
  );
}

export function BudgetTotalsSummary({
  nonRecurring,
  recurring,
  income,
  isCollegeOffice = false,
}: {
  nonRecurring: BudgetCategoryGroup[];
  recurring: BudgetCategoryGroup[];
  income?: BudgetCategoryGroup[];
  isCollegeOffice?: boolean;
}) {
  const nonRecurringTotal = sectionTotal(nonRecurring);
  const recurringTotal = sectionTotal(recurring);
  const incTotal = incomeTotal(income);
  const grandTotal = nonRecurringTotal + recurringTotal;
  const showIncomeBreakdown = isCollegeOffice || (income && income.length > 0);

  if (showIncomeBreakdown) {
    const recSub = collegeOfficeRecurringSubtotals(recurring);
    const surplusBeforeCapex = incTotal - recSub.recurringTotal;
    const netSurplus = surplusBeforeCapex - nonRecurringTotal;

    return (
      <div className="flex justify-end">
        <div className="w-full sm:max-w-md rounded-lg border bg-card p-5 space-y-2 shadow-xs">
          <div className="flex items-center justify-between gap-6 text-sm">
            <span className="text-muted-foreground font-medium">Total Income</span>
            <span className="font-semibold text-emerald-700 tabular-nums">{formatCurrency(incTotal)}</span>
          </div>
          {isCollegeOffice && (
            <>
              <div className="border-t pt-2 space-y-1 text-xs text-muted-foreground">
                <div className="flex items-center justify-between gap-6">
                  <span>Physical Expenditure (Total A)</span>
                  <span className="tabular-nums text-foreground font-medium">{formatCurrency(recSub.physicalTotal)}</span>
                </div>
                <div className="flex items-center justify-between gap-6">
                  <span>Academic Expenditure (Total B)</span>
                  <span className="tabular-nums text-foreground font-medium">{formatCurrency(recSub.academicTotal)}</span>
                </div>
                <div className="flex items-center justify-between gap-6">
                  <span>Personnel Expenses (Total C)</span>
                  <span className="tabular-nums text-foreground font-medium">{formatCurrency(recSub.personnelTotal)}</span>
                </div>
              </div>
            </>
          )}
          <div className="flex items-center justify-between gap-6 text-sm border-t pt-2">
            <span className="text-muted-foreground font-medium">
              {isCollegeOffice ? "Total Recurring (D = A+B+C)" : "Recurring"}
            </span>
            <span className="font-semibold tabular-nums">{formatCurrency(recurringTotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-6 text-sm">
            <span className="text-muted-foreground font-medium">Surplus before CapEx (E = Income − D)</span>
            <span className={`font-semibold tabular-nums ${surplusBeforeCapex < 0 ? "text-red-600" : "text-emerald-700"}`}>
              {formatCurrency(surplusBeforeCapex)}
            </span>
          </div>
          <div className="flex items-center justify-between gap-6 text-sm">
            <span className="text-muted-foreground font-medium">
              {isCollegeOffice ? "Non Recurring / CapEx (F)" : "Non Recurring"}
            </span>
            <span className="font-semibold tabular-nums">{formatCurrency(nonRecurringTotal)}</span>
          </div>
          <div className="border-t pt-2.5 mt-1 flex items-baseline justify-between gap-6">
            <span className="text-sm font-bold text-foreground">Total Expenditure (Allocated)</span>
            <span className="text-xl font-bold text-primary tabular-nums">{formatCurrency(grandTotal)}</span>
          </div>
          <div className="flex items-baseline justify-between gap-6 text-sm pt-1">
            <span className="font-semibold text-foreground">Net Surplus / Deficit after CapEx (E − F)</span>
            <span className={`text-base font-bold tabular-nums ${netSurplus < 0 ? "text-red-600" : "text-emerald-700"}`}>
              {formatCurrency(netSurplus)}
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-end">
      <div className="w-full sm:max-w-sm rounded-lg border bg-card p-5 space-y-2.5 shadow-xs">
        <div className="flex items-center justify-between gap-6 text-sm">
          <span className="text-muted-foreground font-medium">Recurring</span>
          <span className="font-semibold tabular-nums">{formatCurrency(recurringTotal)}</span>
        </div>
        <div className="flex items-center justify-between gap-6 text-sm">
          <span className="text-muted-foreground font-medium">Non Recurring</span>
          <span className="font-semibold tabular-nums">{formatCurrency(nonRecurringTotal)}</span>
        </div>
        <div className="border-t pt-3 mt-1 flex items-baseline justify-between gap-6">
          <span className="text-base sm:text-lg font-bold text-foreground">Total</span>
          <span className="text-2xl font-bold text-primary tabular-nums">{formatCurrency(grandTotal)}</span>
        </div>
      </div>
    </div>
  );
}
