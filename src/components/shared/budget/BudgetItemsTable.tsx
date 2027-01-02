"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Flag, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency, stripLeadingZeros } from "@/lib/utils";
import { designationLabel } from "@/lib/designations/config";
import {
  isStaffSalariesItem,
  itemTotal,
  sectionTotal,
  subCategoriesForCategory,
  EMPLOYMENT_TYPE_LABELS,
  type BudgetCategoryGroup,
  type BudgetExtraFieldType,
  type BudgetRequestItem,
  type FacultyMember,
  type SalaryStructure,
} from "@/types";

const CUSTOM_SALARY_OPTION = "none";

function salaryStructureLabel(s: SalaryStructure): string {
  return `${designationLabel(s.designation)} · ${EMPLOYMENT_TYPE_LABELS[s.employmentType]}`;
}

function headcountKey(designation: string, employmentType: string): string {
  return `${designation}|${employmentType}`;
}

function toLegacyEmploymentType(employeeCategory: string): string {
  return employeeCategory === "REGULAR" ? "PERMANENT" : employeeCategory;
}

function AutoGrowText({
  value,
  onChange,
  placeholder,
  className = "",
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(el.scrollHeight, 38)}px`;
  }, [value]);

  return (
    <textarea
      ref={ref}
      rows={1}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      style={{ overflowWrap: "anywhere" }}
      className={`w-full min-h-10 sm:min-h-[38px] resize-none overflow-hidden rounded-md border border-input bg-background px-2.5 py-1.5 text-sm leading-snug whitespace-pre-wrap placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 ${className}`}
    />
  );
}

export function emptyTemplateItem(subCategory?: string): BudgetRequestItem {
  return {
    id: crypto.randomUUID(),
    ...(subCategory !== undefined ? { subCategory } : {}),
    title: "",
    description: "",
    price: 0,
    extras: { quantity: "", specification: "", justification: "" },
    customFields: [],
  };
}

export function isBudgetItemStarted(item: BudgetRequestItem): boolean {
  if (item.extras.consolidatedStaff === "1") {
    return item.price > 0;
  }
  return (
    item.title.trim() !== "" ||
    item.description.trim() !== "" ||
    (item.extras.specification ?? "").trim() !== "" ||
    (item.extras.justification ?? "").trim() !== "" ||
    (item.extras.salaryStructureId ?? "").trim() !== "" ||
    (item.extras.facultyId ?? "").trim() !== "" ||
    item.price > 0
  );
}

interface BuiltRow {
  key: string;
  groupIndex: number;
  group: BudgetCategoryGroup;
  categorySerial: number;
  categoryRowSpan: number;
  isFirstInCategory: boolean;
  isCustomCategoryGroup: boolean;
  item: BudgetRequestItem;
  itemIndex: number;
  effectiveSubCategory: string;
  subRowSpan: number;
  isFirstInSubBlock: boolean;
  isLastInSubBlock: boolean;
  itemNumberInBlock: number;
  blockLength: number;
}

function buildTableRows(
  groups: BudgetCategoryGroup[],
  categories: readonly string[],
  readOnly: boolean
): BuiltRow[] {
  const templateCategories = new Set(categories.filter((c) => c !== "Other"));
  const seenTemplate = new Set<string>();
  const result: BuiltRow[] = [];

  for (let gi = 0; gi < groups.length; gi++) {
    const group = groups[gi];
    const items = group.items ?? [];
    if (items.length === 0) continue;

    const isTemplateMatch = templateCategories.has(group.category) && !seenTemplate.has(group.category);
    if (isTemplateMatch) seenTemplate.add(group.category);
    const isCustomCategoryGroup = !readOnly && !isTemplateMatch;
    const categorySerial = gi + 1;
    const categoryRowSpan = items.length;

    // Group items into contiguous sub-category spans (matching by effective subCategory)
    for (let ii = 0; ii < items.length; ii++) {
      const item = items[ii];
      const sub = item.subCategory ?? group.subCategory ?? "";
      const prevSub = ii > 0 ? (items[ii - 1].subCategory ?? group.subCategory ?? "") : null;
      const nextSub = ii < items.length - 1 ? (items[ii + 1].subCategory ?? group.subCategory ?? "") : null;

      const isFirstInSubBlock = ii === 0 || sub !== prevSub;
      const isLastInSubBlock = ii === items.length - 1 || sub !== nextSub;

      let startIdx = ii;
      while (startIdx > 0 && (items[startIdx - 1].subCategory ?? group.subCategory ?? "") === sub) {
        startIdx--;
      }
      let endIdx = ii;
      while (endIdx < items.length - 1 && (items[endIdx + 1].subCategory ?? group.subCategory ?? "") === sub) {
        endIdx++;
      }

      const subRowSpan = endIdx - startIdx + 1;
      const itemNumberInBlock = ii - startIdx + 1;

      result.push({
        key: `${group.id}_${item.id}`,
        groupIndex: gi,
        group,
        categorySerial,
        categoryRowSpan,
        isFirstInCategory: ii === 0,
        isCustomCategoryGroup,
        item,
        itemIndex: ii,
        effectiveSubCategory: sub,
        subRowSpan,
        isFirstInSubBlock,
        isLastInSubBlock,
        itemNumberInBlock,
        blockLength: subRowSpan,
      });
    }
  }

  return result;
}

interface BudgetSectionTableProps {
  label: string;
  categories: readonly string[];
  groups: BudgetCategoryGroup[];
  onChange?: (groups: BudgetCategoryGroup[]) => void;
  readOnly?: boolean;
  department?: string;
  hiddenSubCategories?: readonly string[];
  subCategoriesMap?: Record<string, readonly string[]>;
  selectable?: boolean;
  selectedIds?: Set<string>;
  onToggleItem?: (itemId: string, label: string) => void;
  itemReasons?: Record<string, string>;
  onReasonChange?: (itemId: string, reason: string) => void;
}

export function BudgetSectionTable({
  label,
  categories,
  groups,
  onChange,
  readOnly = false,
  department,
  hiddenSubCategories,
  subCategoriesMap,
  selectable = false,
  selectedIds,
  onToggleItem,
  itemReasons,
  onReasonChange,
}: BudgetSectionTableProps) {
  const hiddenSet = new Set(hiddenSubCategories ?? []);
  const rows = buildTableRows(groups, categories, readOnly);
  const subsFor = (cat: string) => subCategoriesMap?.[cat] ?? subCategoriesForCategory(cat);

  // Show the merged Sub-Category column whenever any group in this section uses sub-categories.
  const hasAnySubCategories = readOnly
    ? rows.some((r) => !!r.effectiveSubCategory)
    : categories.some((c) => subsFor(c).filter((s) => !hiddenSet.has(s)).length > 0) ||
      rows.some((r) => !!r.effectiveSubCategory);

  const hasStaffSalaryRow = rows.some((r) =>
    isStaffSalariesItem(r.group.category, r.item, r.group.subCategory)
  );
  const canPickStaffSalaries =
    !readOnly &&
    categories.some((c) =>
      subsFor(c).some((sub) => sub === "Staff Salaries" && !hiddenSet.has(sub))
    );

  const shouldLoadStructures = hasStaffSalaryRow || canPickStaffSalaries;
  const [salaryStructures, setSalaryStructures] = useState<SalaryStructure[]>([]);
  useEffect(() => {
    if (!shouldLoadStructures) return;
    let cancelled = false;
    fetch("/api/college/salary-structures?activeOnly=true")
      .then((r) => r.json() as Promise<{ salaryStructures: SalaryStructure[] }>)
      .then((data) => {
        if (!cancelled) setSalaryStructures(data.salaryStructures ?? []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [shouldLoadStructures]);

  const shouldLoadHeadcounts = !readOnly && (hasStaffSalaryRow || canPickStaffSalaries);
  const [headcountByKey, setHeadcountByKey] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (!shouldLoadHeadcounts) return;
    let cancelled = false;
    const params = new URLSearchParams({ availableOnly: "true", includeOfficeGroups: "true" });
    if (department) params.set("department", department);
    fetch(`/api/college/faculty?${params.toString()}`)
      .then((r) => r.json() as Promise<{ faculty: FacultyMember[] }>)
      .then((data) => {
        if (cancelled) return;
        const map = new Map<string, number>();
        for (const f of data.faculty ?? []) {
          const key = headcountKey(
            f.designation,
            f.employeeCategory ? toLegacyEmploymentType(f.employeeCategory) : ""
          );
          map.set(key, (map.get(key) ?? 0) + 1);
        }
        setHeadcountByKey(map);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [shouldLoadHeadcounts, department]);

  function updateItem(groupIndex: number, itemId: string, patch: Partial<BudgetRequestItem>) {
    onChange?.(
      groups.map((g, gi) =>
        gi === groupIndex
          ? { ...g, items: g.items.map((it) => (it.id === itemId ? { ...it, ...patch } : it)) }
          : g
      )
    );
  }

  function updateCustomCategoryName(groupIndex: number, nextCategory: string) {
    onChange?.(
      groups.map((g, gi) => (gi === groupIndex ? { ...g, category: nextCategory } : g))
    );
  }

  function addItemToBlock(groupIndex: number, afterItemIndex: number, subCategory?: string) {
    onChange?.(
      groups.map((g, gi) => {
        if (gi !== groupIndex) return g;
        const nextItems = [...g.items];
        nextItems.splice(afterItemIndex + 1, 0, emptyTemplateItem(subCategory || undefined));
        return { ...g, items: nextItems };
      })
    );
  }

  function removeRow(groupIndex: number, itemId: string, isCustomGroup: boolean) {
    const target = groups[groupIndex];
    if (!target) return;
    if (isCustomGroup && target.items.length <= 1) {
      onChange?.(groups.filter((_, gi) => gi !== groupIndex));
      return;
    }
    if (target.items.length <= 1) return;
    onChange?.(
      groups.map((g, gi) =>
        gi === groupIndex ? { ...g, items: g.items.filter((it) => it.id !== itemId) } : g
      )
    );
  }

  function addCustomCategoryRow() {
    onChange?.([
      ...groups,
      {
        id: crypto.randomUUID(),
        category: "",
        items: [emptyTemplateItem()],
        priority: "NORMAL",
      },
    ]);
  }

  const totalAmount = sectionTotal(groups);
  const baseCols = hasAnySubCategories ? 10 : 9;
  const colCount = baseCols + (readOnly ? 0 : 1) + (selectable ? 1 : 0);

  return (
    <div className="space-y-3">
      <div className="rounded-lg border overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead className="bg-muted/60 border-b">
              <tr>
                <th className="px-2.5 py-2 text-center font-medium text-muted-foreground w-12 min-w-[48px] border-r">S.No</th>
                <th className="px-2.5 py-2 text-left font-medium text-muted-foreground min-w-[190px] border-r">
                  Category
                </th>
                {hasAnySubCategories && (
                  <th className="px-2.5 py-2 text-left font-medium text-muted-foreground min-w-[185px] border-r">
                    Sub-Category
                  </th>
                )}
                <th className="px-2.5 py-2 text-left font-medium text-muted-foreground min-w-[200px]">Item</th>
                <th className="px-2.5 py-2 text-left font-medium text-muted-foreground min-w-[210px]">Description</th>
                <th className="px-2.5 py-2 text-left font-medium text-muted-foreground min-w-[200px]">Specifications</th>
                <th className="px-2.5 py-2 text-left font-medium text-muted-foreground min-w-[115px]">Quantity</th>
                <th className="px-2.5 py-2 text-left font-medium text-muted-foreground min-w-[135px]">Unit Price</th>
                <th className="px-2.5 py-2 text-right font-medium text-muted-foreground min-w-[120px]">Amount</th>
                <th className="px-2.5 py-2 text-left font-medium text-muted-foreground min-w-[210px]">Justification</th>
                {!readOnly && <th className="relative px-2 py-2 w-10 min-w-[40px]"><span className="sr-only">Remove</span></th>}
                {selectable && (
                  <th className="px-2.5 py-2 w-20 min-w-[80px] text-center font-medium text-muted-foreground">Approved</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.length === 0 ? (
                <tr>
                  <td colSpan={colCount} className="px-4 py-6 text-center text-sm text-muted-foreground">
                    No {label.toLowerCase()} items added.
                  </td>
                </tr>
              ) : (
                rows.map((entry) => (
                  <TemplateTableRow
                    key={entry.key}
                    entry={entry}
                    hasAnySubCategories={hasAnySubCategories}
                    readOnly={readOnly}
                    colCount={colCount}
                    salaryStructures={salaryStructures}
                    headcountByKey={headcountByKey}
                    onUpdateItem={(patch) => updateItem(entry.groupIndex, entry.item.id, patch)}
                    onUpdateCustomCategoryName={(name) => updateCustomCategoryName(entry.groupIndex, name)}
                    onAddItem={() =>
                      addItemToBlock(
                        entry.groupIndex,
                        entry.itemIndex + (entry.subRowSpan - entry.itemNumberInBlock),
                        entry.effectiveSubCategory || undefined
                      )
                    }
                    onRemoveRow={() =>
                      removeRow(entry.groupIndex, entry.item.id, entry.isCustomCategoryGroup)
                    }
                    selectable={selectable}
                    isFlagged={selectedIds?.has(entry.item.id) ?? false}
                    onToggleFlag={() =>
                      onToggleItem?.(
                        entry.item.id,
                        `${entry.item.title || "Untitled item"} (${entry.group.category || "Custom"})`
                      )
                    }
                    reason={itemReasons?.[entry.item.id]}
                    onReasonChange={(reason) => onReasonChange?.(entry.item.id, reason)}
                  />
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div>
          {!readOnly && (
            <Button type="button" variant="outline" size="sm" onClick={addCustomCategoryRow}>
              <Plus className="h-4 w-4 mr-1" />
              Add More
            </Button>
          )}
        </div>
        <div className="flex items-center gap-3 ml-auto">
          <span className="text-sm font-medium text-muted-foreground">{label} Total</span>
          <div className="min-w-[140px] rounded-md border bg-muted/50 px-3 py-1.5 text-right text-sm font-semibold tabular-nums">
            {formatCurrency(totalAmount)}
          </div>
        </div>
      </div>
    </div>
  );
}

interface TemplateTableRowProps {
  entry: BuiltRow;
  hasAnySubCategories: boolean;
  readOnly: boolean;
  colCount: number;
  salaryStructures: SalaryStructure[];
  headcountByKey: Map<string, number>;
  onUpdateItem: (patch: Partial<BudgetRequestItem>) => void;
  onUpdateCustomCategoryName: (nextCategory: string) => void;
  onAddItem: () => void;
  onRemoveRow: () => void;
  selectable?: boolean;
  isFlagged?: boolean;
  onToggleFlag?: () => void;
  reason?: string;
  onReasonChange?: (reason: string) => void;
}

function TemplateTableRow({
  entry,
  hasAnySubCategories,
  readOnly,
  colCount,
  salaryStructures,
  headcountByKey,
  onUpdateItem,
  onUpdateCustomCategoryName,
  onAddItem,
  onRemoveRow,
  selectable = false,
  isFlagged = false,
  onToggleFlag,
  reason,
  onReasonChange,
}: TemplateTableRowProps) {
  const {
    group,
    categorySerial,
    categoryRowSpan,
    isFirstInCategory,
    isCustomCategoryGroup,
    item,
    effectiveSubCategory,
    subRowSpan,
    isFirstInSubBlock,
    itemNumberInBlock,
    blockLength,
  } = entry;

  const [reasonOpen, setReasonOpen] = useState(!!reason?.trim());

  const isStaffSalaries = isStaffSalariesItem(group.category, item, group.subCategory);
  const isConsolidatedStaff = isStaffSalaries && item.extras.consolidatedStaff === "1";
  const isPerson = isStaffSalaries && !!item.extras.facultyId;
  const priceLocked =
    isStaffSalaries &&
    ((isConsolidatedStaff && item.extras.payBasis !== "MANUAL" && item.price > 0) ||
      !!item.extras.salaryStructureId ||
      (isPerson && item.extras.payBasis !== "MANUAL"));

  const staffCount = isConsolidatedStaff ? item.extras.staffCount : item.extras.headcount;
  const hikePercentNum = Number(item.extras.hikePercent ?? 0);
  const hasOfficeHike = isStaffSalaries && Number.isFinite(hikePercentNum) && hikePercentNum !== 0;
  const selectedSalaryStructure = salaryStructures.find((s) => s.id === item.extras.salaryStructureId);

  // Consolidated Staff Salaries stays a single total row per department (point 3).
  const canAddItemInBlock = !readOnly && !isStaffSalaries;
  const canRemove = isCustomCategoryGroup || blockLength > 1;
  const rowTotal = itemTotal(item, group.category, item.subCategory ?? group.subCategory);

  function updateExtra(key: string, value: string, type: BudgetExtraFieldType = "TEXT") {
    const normalized = type === "NUMBER" ? stripLeadingZeros(value) : value;
    onUpdateItem({ extras: { ...item.extras, [key]: normalized } });
  }

  function selectSalaryStructure(structureId: string) {
    if (!structureId) {
      onUpdateItem({ extras: { ...item.extras, salaryStructureId: "", headcount: "" } });
      return;
    }
    const structure = salaryStructures.find((s) => s.id === structureId);
    const headcount = structure
      ? headcountByKey.get(headcountKey(structure.designation, structure.employmentType)) ?? 0
      : 0;
    onUpdateItem({
      extras: { ...item.extras, salaryStructureId: structureId, headcount: String(headcount) },
      price: structure?.grossSalary ?? item.price,
    });
  }

  const categoryMergedCells = isFirstInCategory && (
    <Fragment>
      <td
        rowSpan={categoryRowSpan}
        className="px-2.5 py-2.5 text-center text-muted-foreground font-semibold align-top border-r bg-muted/15"
      >
        {categorySerial}
      </td>
      {!hasAnySubCategories || !effectiveSubCategory ? (
        <td
          rowSpan={categoryRowSpan}
          colSpan={hasAnySubCategories ? 2 : 1}
          className="px-2.5 py-2.5 align-top border-r bg-muted/10"
        >
          {readOnly ? (
            <p className="font-semibold text-sm leading-snug">{group.category}</p>
          ) : isCustomCategoryGroup ? (
            <div className="space-y-1.5">
              <AutoGrowText
                value={group.category}
                onChange={onUpdateCustomCategoryName}
                placeholder="Enter category name..."
                className="font-medium"
              />
              {canAddItemInBlock && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onAddItem}
                  className="h-6 px-1.5 text-[11px] text-primary hover:text-primary"
                >
                  <Plus className="h-3 w-3 mr-0.5" />
                  Add Item
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-1.5">
              <p className="text-xs font-semibold leading-snug">{group.category}</p>
              {canAddItemInBlock && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={onAddItem}
                  className="h-6 px-1.5 text-[11px] text-primary hover:text-primary"
                >
                  <Plus className="h-3 w-3 mr-0.5" />
                  Add Item
                </Button>
              )}
            </div>
          )}
        </td>
      ) : (
        <td
          rowSpan={categoryRowSpan}
          className="px-2.5 py-2.5 align-top border-r bg-muted/10"
        >
          <p className={readOnly ? "font-semibold text-sm leading-snug" : "text-xs font-semibold leading-snug"}>
            {group.category}
          </p>
        </td>
      )}
    </Fragment>
  );

  const subCategoryMergedCell =
    hasAnySubCategories && !!effectiveSubCategory && isFirstInSubBlock && (
      <td rowSpan={subRowSpan} className="px-2.5 py-2.5 align-top border-r bg-muted/5">
        <div className="space-y-1.5">
          <p className="text-xs font-medium leading-snug text-foreground">{effectiveSubCategory}</p>
          {canAddItemInBlock && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={onAddItem}
              className="h-6 px-1.5 text-[11px] text-primary hover:text-primary"
            >
              <Plus className="h-3 w-3 mr-0.5" />
              Add Item
            </Button>
          )}
        </div>
      </td>
    );

  if (readOnly) {
    const specDisplay = isStaffSalaries
      ? (isConsolidatedStaff
          ? (item.extras.specification || `${staffCount || 0} active staff in dept`)
          : isPerson
            ? designationLabel(item.extras.designation ?? "")
            : selectedSalaryStructure
              ? salaryStructureLabel(selectedSalaryStructure)
              : item.extras.salaryStructureId || item.extras.specification || "-")
      : item.extras.specification || "-";

    const qtyDisplay = isStaffSalaries
      ? (isConsolidatedStaff
          ? `${staffCount || 0} members × 12 mo`
          : isPerson
            ? "1 staff × 12 mo"
            : staffCount
              ? `${staffCount} staff × 12 mo`
              : "× 12 mo")
      : (item.extras.quantity !== undefined && item.extras.quantity !== "" ? item.extras.quantity : "1");

    return (
      <Fragment>
        <tr className="bg-background align-top">
          {categoryMergedCells}
          {subCategoryMergedCell}
          <td className="px-2.5 py-2">
            <div className="flex items-start gap-1.5">
              <span className="text-xs font-semibold text-muted-foreground shrink-0">{itemNumberInBlock}.</span>
              <span className="font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">{item.title || "-"}</span>
            </div>
          </td>
          <td className="px-2.5 py-2 text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">{item.description || "-"}</td>
          <td className="px-2.5 py-2 text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">
            <span>{specDisplay}</span>
            {(item.customFields ?? []).length > 0 && (
              <div className="mt-1 flex flex-wrap gap-1.5 text-[11px]">
                {(item.customFields ?? []).map((cf) => (
                  <span key={cf.key} className="rounded bg-muted px-1.5 py-0.5">
                    {cf.label}: {item.extras[cf.key] || "-"}
                  </span>
                ))}
              </div>
            )}
          </td>
          <td className="px-2.5 py-2 text-muted-foreground whitespace-nowrap">{qtyDisplay}</td>
          <td className="px-2.5 py-2 whitespace-nowrap">
            <span>{formatCurrency(item.price)}</span>
            {hasOfficeHike && (
              <span className="block text-[10px] font-medium text-emerald-700">
                incl. {hikePercentNum > 0 ? "+" : ""}
                {hikePercentNum}% office hike
              </span>
            )}
          </td>
          <td className="px-2.5 py-2 text-right font-semibold whitespace-nowrap">{formatCurrency(rowTotal)}</td>
          <td className="px-2.5 py-2 text-muted-foreground whitespace-pre-wrap [overflow-wrap:anywhere]">{item.extras.justification || "-"}</td>
          {selectable && (
            <td className="px-2.5 py-2 text-center">
              <Checkbox
                checked={!isFlagged}
                onCheckedChange={() => onToggleFlag?.()}
                aria-label={isFlagged ? `Approve ${item.title || "item"}` : `Mark ${item.title || "item"} as not approved`}
              />
            </td>
          )}
        </tr>
        {selectable && isFlagged && (
          <tr className="bg-red-50/60">
            <td colSpan={colCount} className="px-3 py-2">
              {reasonOpen ? (
                <Textarea
                  value={reason ?? ""}
                  onChange={(e) => onReasonChange?.(e.target.value)}
                  placeholder="Why can't this item be approved?"
                  rows={2}
                  autoFocus
                  className="resize-none text-xs bg-background"
                />
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 text-xs border-red-300 text-red-700 hover:bg-red-100"
                  onClick={() => setReasonOpen(true)}
                >
                  <Flag className="h-3 w-3 mr-1" />
                  Add Reason
                </Button>
              )}
            </td>
          </tr>
        )}
      </Fragment>
    );
  }

  return (
    <tr className="bg-background align-top">
      {categoryMergedCells}
      {subCategoryMergedCell}

      <td className="px-2.5 py-2">
        <div className="flex items-start gap-1.5">
          <span className="text-xs font-semibold text-muted-foreground w-5 shrink-0 pt-2">{itemNumberInBlock}.</span>
          {isConsolidatedStaff || isPerson ? (
            <span className="text-sm font-medium py-1.5">{item.title || "Department Staff Salaries"}</span>
          ) : (
            <AutoGrowText
              value={item.title}
              onChange={(val) => onUpdateItem({ title: val })}
              placeholder="Enter item name..."
            />
          )}
        </div>
      </td>

      <td className="px-2.5 py-2">
        {isConsolidatedStaff || isPerson ? (
          <span className="text-sm text-muted-foreground block py-1.5">
            {item.description || `${staffCount || 0} active staff (12 months combined)`}
          </span>
        ) : (
          <AutoGrowText
            value={item.description}
            onChange={(val) => onUpdateItem({ description: val })}
            placeholder="Description..."
          />
        )}
      </td>

      <td className="px-2.5 py-2">
        {isStaffSalaries ? (
          isConsolidatedStaff ? (
            <span className="text-sm text-muted-foreground block py-1.5">
              {item.extras.specification || `${staffCount || 0} active staff in dept`}
            </span>
          ) : isPerson ? (
            <span className="text-sm text-muted-foreground block py-1.5">
              {designationLabel(item.extras.designation ?? "")}
            </span>
          ) : (
            <Select
              value={item.extras.salaryStructureId || CUSTOM_SALARY_OPTION}
              onValueChange={(v) => selectSalaryStructure(v === CUSTOM_SALARY_OPTION ? "" : v)}
            >
              <SelectTrigger className="h-10 sm:h-[38px] text-sm">
                <SelectValue placeholder="Combined / Designation..." />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={CUSTOM_SALARY_OPTION}>- Enter monthly total manually -</SelectItem>
                {salaryStructures.map((s) => (
                  <SelectItem key={s.id} value={s.id}>{salaryStructureLabel(s)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )
        ) : (
          <AutoGrowText
            value={item.extras.specification ?? ""}
            onChange={(val) => updateExtra("specification", val)}
            placeholder="Specifications..."
          />
        )}
      </td>

      <td className="px-2.5 py-2">
        {isStaffSalaries ? (
          <span className="text-sm text-muted-foreground whitespace-nowrap block py-1.5">
            {isConsolidatedStaff
              ? `${staffCount || 0} members × 12 mo`
              : isPerson
                ? "1 × 12 mo"
                : staffCount
                  ? `${staffCount} × 12 mo`
                  : selectedSalaryStructure
                    ? "0 × 12 mo"
                    : "× 12 mo"}
          </span>
        ) : (
          <Input
            type="number"
            min={0}
            value={item.extras.quantity ?? ""}
            onChange={(e) => updateExtra("quantity", e.target.value, "NUMBER")}
            placeholder="0"
            className="h-10 sm:h-[38px] text-sm"
          />
        )}
      </td>

      <td className="px-2.5 py-2">
        <div className="space-y-1">
          <Input
            type="number"
            min={0}
            disabled={priceLocked}
            value={item.price === 0 ? "" : item.price}
            onChange={(e) => {
              const raw = e.target.value;
              onUpdateItem({ price: raw === "" ? 0 : Math.max(0, Number(raw)) });
            }}
            placeholder={isStaffSalaries ? "Monthly total" : "0"}
            className="h-10 sm:h-[38px] text-sm min-w-[115px]"
          />
          {priceLocked && (
            <p className="text-[10px] text-muted-foreground">Auto from Payroll</p>
          )}
          {hasOfficeHike && (
            <p className="text-[10px] font-medium text-emerald-700">
              Includes {hikePercentNum > 0 ? "+" : ""}
              {hikePercentNum}% Office Hike
            </p>
          )}
        </div>
      </td>

      <td className="px-2.5 py-2 text-right font-semibold whitespace-nowrap align-middle tabular-nums">
        {formatCurrency(rowTotal)}
      </td>

      <td className="px-2.5 py-2">
        <AutoGrowText
          value={item.extras.justification ?? ""}
          onChange={(val) => updateExtra("justification", val)}
          placeholder="Justification..."
        />
      </td>

      <td className="px-2 py-2 text-center">
        {canRemove && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={onRemoveRow}
            className="h-8 w-8 p-0"
            aria-label="Remove item row"
          >
            <Trash2 className="h-3.5 w-3.5 text-destructive" />
          </Button>
        )}
      </td>
    </tr>
  );
}
