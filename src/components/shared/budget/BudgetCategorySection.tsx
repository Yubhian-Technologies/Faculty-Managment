"use client";

import { useState } from "react";
import { Plus, RefreshCw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency } from "@/lib/utils";
import { BudgetItemsTable } from "@/components/shared/budget/BudgetItemsTable";
import { isStaffSalariesItem, reconcileExtrasForCategory, sectionTotal, subCategoriesForCategory, BUDGET_PRIORITY_LABELS, type BudgetCategoryGroup, type BudgetPriority, type BudgetRequestItem, type BudgetSuggestions } from "@/types";

// The lines a category starts with, when the form can fill them in by itself: Staff Salaries from Payroll (one line
// per faculty member), anything else from the department's last approved budget. Fresh ids so a copy never clashes.
function suggestedLines(category: string, suggestions: BudgetSuggestions | null | undefined): { items: BudgetRequestItem[]; note: string } | null {
  if (!suggestions || !category) return null;
  if (category === "Staff Salaries") {
    if (suggestions.staffSalaries.length === 0) return null;
    const [y, m] = suggestions.payMonth.split("-");
    return {
      items: suggestions.staffSalaries.map((i) => ({ ...i, extras: { ...i.extras } })),
      note: `Generated for ${suggestions.staffSalaries.length} active faculty from Payroll (pay as of ${m}/${y}), monthly salary x 12. Remove anyone who should not be budgeted.`,
    };
  }
  const prev = suggestions.previous;
  const group = prev ? [...prev.nonRecurring, ...prev.recurring].find((g) => g.category === category) : undefined;
  if (!prev || !group || group.items.length === 0) return null;
  return {
    items: group.items.map((i) => ({
      ...i,
      id: crypto.randomUUID(),
      subCategory: i.subCategory ?? group.subCategory,
      extras: { ...i.extras },
      customFields: (i.customFields ?? []).map((f) => ({ ...f })),
    })),
    note: `Filled from the approved budget "${prev.title}" (${prev.academicYear}). Review the quantities and prices.`,
  };
}

const BUDGET_PRIORITY_OPTIONS = Object.keys(BUDGET_PRIORITY_LABELS) as BudgetPriority[];

function emptyItem(): BudgetRequestItem {
  return { id: crypto.randomUUID(), title: "", description: "", price: 0, extras: {}, customFields: [] };
}

function emptyGroup(): BudgetCategoryGroup {
  return { id: crypto.randomUUID(), category: "", items: [emptyItem()], priority: "NORMAL" };
}

interface CategoryGroupCardProps {
  group: BudgetCategoryGroup;
  categories: readonly string[];
  onChange: (group: BudgetCategoryGroup) => void;
  onRemove: () => void;
  removable: boolean;
  department?: string;
  // HOD's own Create Budget Request form only - see BudgetCategorySection.
  showPriority?: boolean;
  suggestions?: BudgetSuggestions | null;
  hiddenSubCategories?: readonly string[];
}

function CategoryGroupCard({ group, categories, onChange, onRemove, removable, department, showPriority, suggestions, hiddenSubCategories }: CategoryGroupCardProps) {
  const isCustom = !!group.category && !(categories as readonly string[]).includes(group.category);
  const [selectValue, setSelectValue] = useState(isCustom ? "Other" : group.category);
  const [customCategory, setCustomCategory] = useState(isCustom ? group.category : "");
  const [note, setNote] = useState("");

  const isBlank = group.items.every((i) => !i.title.trim() && !i.price);
  const available = suggestedLines(group.category, suggestions);
  const hiddenSet = new Set(hiddenSubCategories ?? []);
  const allowSalarySub = group.category === "FACULTY/STAFF DEVELOPMENT" && !hiddenSet.has("Staff Salaries");
  const payrollAvailable = allowSalarySub ? suggestedLines("Staff Salaries", suggestions) : null;

  // Picking a category on an empty group fills it in by itself; a group the HOD has already typed in is never overwritten.
  function applyCategory(category: string) {
    const allowedSubs = subCategoriesForCategory(category).filter((s) => !hiddenSet.has(s));
    const fill = isBlank ? suggestedLines(category, suggestions) : null;
    if (fill) {
      const items = fill.items.map((it) => {
        const currentSub = it.subCategory ?? group.subCategory;
        if (allowedSubs.length > 0) {
          return { ...it, subCategory: currentSub && allowedSubs.includes(currentSub) ? currentSub : "" };
        }
        return { ...it, subCategory: undefined };
      });
      onChange({ ...group, category, subCategory: undefined, items });
      setNote(fill.note);
      return;
    }
    setNote("");
    const items = group.items.map((it) => {
      const currentSub = it.subCategory ?? group.subCategory;
      const nextSub = allowedSubs.length > 0 ? (currentSub && allowedSubs.includes(currentSub) ? currentSub : "") : undefined;
      const [reconciled] = reconcileExtrasForCategory([{ ...it, subCategory: nextSub }], category, nextSub);
      return reconciled;
    });
    onChange({ ...group, category, subCategory: undefined, items });
  }

  // The button: regenerate / reload on purpose (replaces the lines).
  function reload() {
    const fill = suggestedLines(group.category, suggestions);
    if (!fill) return;
    onChange({ ...group, subCategory: undefined, items: fill.items });
    setNote(fill.note);
  }

  function loadPayrollSalaries() {
    if (!payrollAvailable) return;
    const kept = group.items.filter(
      (i) => (i.title.trim() || i.price) && !isStaffSalariesItem(group.category, i, group.subCategory)
    );
    const salaryItems = payrollAvailable.items.map((i) => ({ ...i, subCategory: "Staff Salaries" }));
    onChange({ ...group, subCategory: undefined, items: [...kept, ...salaryItems] });
    setNote(payrollAvailable.note);
  }

  function handleSelectChange(value: string) {
    setSelectValue(value);
    applyCategory(value !== "Other" ? value : customCategory);
  }

  function handleCustomChange(value: string) {
    setCustomCategory(value);
    applyCategory(value);
  }

  function handlePriorityChange(value: string) {
    onChange({ ...group, priority: value as BudgetPriority });
  }

  return (
    <div className="rounded-lg border p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className={`flex-1 grid grid-cols-1 gap-3 ${showPriority ? "sm:grid-cols-3" : "sm:grid-cols-2"}`}>
          <div className="space-y-2">
            <Label>Category <span className="text-destructive">*</span></Label>
            <Select value={selectValue} onValueChange={handleSelectChange}>
              <SelectTrigger>
                <SelectValue placeholder="Select category..." />
              </SelectTrigger>
              <SelectContent>
                {categories.map((c) => (
                  <SelectItem key={c} value={c}>{c}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {showPriority && (
            <div className="space-y-2">
              <Label>Priority</Label>
              <Select value={group.priority ?? "NORMAL"} onValueChange={handlePriorityChange}>
                <SelectTrigger>
                  <SelectValue placeholder="Select priority..." />
                </SelectTrigger>
                <SelectContent>
                  {BUDGET_PRIORITY_OPTIONS.map((p) => (
                    <SelectItem key={p} value={p}>{BUDGET_PRIORITY_LABELS[p]}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {selectValue === "Other" && (
            <div className="space-y-2">
              <Label>Specify Category <span className="text-destructive">*</span></Label>
              <Input
                value={customCategory}
                onChange={(e) => handleCustomChange(e.target.value)}
                placeholder="Enter category..."
              />
            </div>
          )}
        </div>
        {removable && (
          <Button type="button" variant="ghost" size="sm" onClick={onRemove} aria-label="Remove category">
            <Trash2 className="h-4 w-4 text-destructive" />
          </Button>
        )}
      </div>
      {(note || available || payrollAvailable) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted/30 px-3 py-2">
          <p className="text-xs text-muted-foreground">
            {note || (group.category === "Staff Salaries" ? "Generate the faculty list from Payroll." : "Start from last year's approved lines or Payroll.")}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            {payrollAvailable && (
              <Button type="button" variant="outline" size="sm" onClick={loadPayrollSalaries}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" />
                Load Staff Salaries from Payroll
              </Button>
            )}
            {available && (
              <Button type="button" variant="outline" size="sm" onClick={reload}>
                <RefreshCw className="h-3.5 w-3.5 mr-1" />
                {group.category === "Staff Salaries" ? "Refresh from Payroll" : "Fill from Last Year"}
              </Button>
            )}
          </div>
        </div>
      )}
      <BudgetItemsTable
        items={group.items}
        onChange={(items) => onChange({ ...group, items })}
        category={group.category}
        groupSubCategory={group.subCategory}
        hiddenSubCategories={hiddenSubCategories}
        department={department}
      />
    </div>
  );
}

function CategoryGroupReadOnly({
  group,
  selectable,
  selectedIds,
  onToggleItem,
  itemReasons,
  onReasonChange,
  showPriority,
}: {
  group: BudgetCategoryGroup;
  selectable?: boolean;
  selectedIds?: Set<string>;
  onToggleItem?: (itemId: string, label: string) => void;
  itemReasons?: Record<string, string>;
  onReasonChange?: (itemId: string, reason: string) => void;
  showPriority?: boolean;
}) {
  return (
    <div className="rounded-lg border p-4 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-semibold">
          {group.category}
          {group.subCategory && (
            <span className="font-normal text-muted-foreground"> · {group.subCategory}</span>
          )}
        </p>
        {showPriority && (
          <span className="text-xs font-medium text-muted-foreground">
            {BUDGET_PRIORITY_LABELS[group.priority ?? "NORMAL"]}
          </span>
        )}
      </div>
      <BudgetItemsTable
        items={group.items}
        readOnly
        category={group.category}
        groupSubCategory={group.subCategory}
        selectable={selectable}
        selectedIds={selectedIds}
        onToggleItem={onToggleItem}
        itemReasons={itemReasons}
        onReasonChange={onReasonChange}
      />
    </div>
  );
}

interface BudgetCategorySectionProps {
  label: string;
  categories: readonly string[];
  groups: BudgetCategoryGroup[];
  onChange?: (groups: BudgetCategoryGroup[]) => void;
  readOnly?: boolean;
  department?: string;
  // Finance's review view only - see BudgetItemsTable.
  selectable?: boolean;
  selectedIds?: Set<string>;
  onToggleItem?: (itemId: string, label: string) => void;
  itemReasons?: Record<string, string>;
  onReasonChange?: (itemId: string, reason: string) => void;
  // HOD's own Create Budget Request form/view only - see CategoryGroupCard.
  showPriority?: boolean;
  // Lines the form fills in by itself when a category is picked (Staff Salaries from Payroll, the rest from last year).
  suggestions?: BudgetSuggestions | null;
  hiddenSubCategories?: readonly string[];
}

export function BudgetCategorySection({ label, categories, groups, onChange, readOnly = false, department, selectable, selectedIds, onToggleItem, itemReasons, onReasonChange, showPriority, suggestions, hiddenSubCategories }: BudgetCategorySectionProps) {
  function updateGroup(id: string, updated: BudgetCategoryGroup) {
    onChange?.(groups.map((g) => (g.id === id ? updated : g)));
  }

  function addGroup() {
    onChange?.([...groups, emptyGroup()]);
  }

  function removeGroup(id: string) {
    onChange?.(groups.filter((g) => g.id !== id));
  }

  const total = sectionTotal(groups);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold">{label}</h3>
        <span className="text-sm font-medium text-muted-foreground">{formatCurrency(total)}</span>
      </div>

      {groups.length === 0 && readOnly && (
        <p className="text-sm text-muted-foreground">No items in this section.</p>
      )}

      <div className="space-y-3">
        {groups.map((group) =>
          readOnly ? (
            <CategoryGroupReadOnly
              key={group.id}
              group={group}
              selectable={selectable}
              selectedIds={selectedIds}
              onToggleItem={onToggleItem}
              itemReasons={itemReasons}
              onReasonChange={onReasonChange}
              showPriority={showPriority}
            />
          ) : (
            <CategoryGroupCard
              key={group.id}
              group={group}
              categories={categories}
              onChange={(updated) => updateGroup(group.id, updated)}
              onRemove={() => removeGroup(group.id)}
              removable={groups.length > 1}
              department={department}
              showPriority={showPriority}
              suggestions={suggestions}
              hiddenSubCategories={hiddenSubCategories}
            />
          )
        )}
      </div>

      {!readOnly && (
        <Button type="button" variant="outline" size="sm" onClick={addGroup}>
          <Plus className="h-4 w-4 mr-1" />
          Add Category
        </Button>
      )}
    </div>
  );
}

export function BudgetTotalsSummary({
  nonRecurring,
  recurring,
}: {
  nonRecurring: BudgetCategoryGroup[];
  recurring: BudgetCategoryGroup[];
}) {
  const nonRecurringTotal = sectionTotal(nonRecurring);
  const recurringTotal = sectionTotal(recurring);
  const grandTotal = nonRecurringTotal + recurringTotal;

  return (
    <div className="rounded-lg border bg-muted/30 p-4">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-md border bg-background px-4 py-3">
          <p className="text-xs text-muted-foreground">Non Recurring</p>
          <p className="text-lg font-semibold mt-0.5">{formatCurrency(nonRecurringTotal)}</p>
        </div>
        <div className="rounded-md border bg-background px-4 py-3">
          <p className="text-xs text-muted-foreground">Recurring</p>
          <p className="text-lg font-semibold mt-0.5">{formatCurrency(recurringTotal)}</p>
        </div>
        <div className="rounded-md border border-primary/40 bg-primary/5 px-4 py-3">
          <p className="text-xs font-medium text-primary">Grand Total</p>
          <p className="text-lg font-bold text-primary mt-0.5">{formatCurrency(grandTotal)}</p>
        </div>
      </div>
    </div>
  );
}

export { emptyGroup as emptyBudgetCategoryGroup };
