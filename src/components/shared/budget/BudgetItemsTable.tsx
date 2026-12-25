"use client";

import { useEffect, useState } from "react";
import { Plus, Trash2, X, Flag } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency, stripLeadingZeros } from "@/lib/utils";
import { designationLabel } from "@/lib/designations/config";
import {
  effectiveBudgetCategory,
  fieldConfigForCategory,
  isStaffSalariesItem,
  itemTitleOptionsForCategory,
  itemTotal,
  reconcileExtrasForCategory,
  subCategoriesForCategory,
  EMPLOYMENT_TYPE_LABELS,
  type BudgetCategoryFieldConfig,
  type BudgetExtraFieldDef,
  type BudgetExtraFieldType,
  type BudgetRequestItem,
  type SalaryStructure,
  type FacultyMember,
} from "@/types";

// Radix Select disallows an empty-string item value, so "none" is the sentinel
// for "no salary structure selected / enter price manually" and is translated
// to/from "" (the actual stored extras value) at the read/write boundary.
const CUSTOM_SALARY_OPTION = "none";
const CUSTOM_TITLE_OPTION = "__custom__";

function salaryStructureLabel(s: SalaryStructure): string {
  return `${designationLabel(s.designation)} · ${EMPLOYMENT_TYPE_LABELS[s.employmentType]}`;
}

function headcountKey(designation: string, employmentType: string): string {
  return `${designation}|${employmentType}`;
}

// Salary Structures still key on the legacy EmploymentType spelling
// (PERMANENT/CONTRACT/VISITING/PART_TIME) - faculty records now have
// employeeCategory (REGULAR/VISITING/CONTRACT/PART_TIME) instead. Only the
// first spelling differs; the other 3 are unchanged. Keeps this table's
// headcount keys in the same (legacy) space as salaryStructureLabel above.
function toLegacyEmploymentType(employeeCategory: string): string {
  return employeeCategory === "REGULAR" ? "PERMANENT" : employeeCategory;
}

function emptyItem(category: string, defaultSubCategory?: string): BudgetRequestItem {
  const effectiveCategory = effectiveBudgetCategory(category, defaultSubCategory);
  const cfg = fieldConfigForCategory(effectiveCategory);
  const hasSubCategories = subCategoriesForCategory(category).length > 0;
  return {
    id: crypto.randomUUID(),
    ...(hasSubCategories ? { subCategory: defaultSubCategory ?? "" } : {}),
    title: "",
    description: "",
    price: 0,
    extras: Object.fromEntries(cfg.extraFields.map((f) => [f.key, ""])),
    customFields: [],
  };
}

interface BudgetItemsTableProps {
  items: BudgetRequestItem[];
  onChange?: (items: BudgetRequestItem[]) => void;
  readOnly?: boolean;
  category: string;
  groupSubCategory?: string;
  hiddenSubCategories?: readonly string[];
  // HOD's own department is resolved server-side, so this is only needed for
  // the Principal/VP emergency-request form where department is free text.
  department?: string;
  // Finance's read-only review view only: every item starts ticked (approved).
  // Un-ticking an item marks it as not approved and requires a reason attached
  // to that specific item before the request can be returned to the HOD.
  selectable?: boolean;
  selectedIds?: Set<string>;
  onToggleItem?: (itemId: string, label: string) => void;
  itemReasons?: Record<string, string>;
  onReasonChange?: (itemId: string, reason: string) => void;
}

export function BudgetItemsTable({
  items,
  onChange,
  readOnly = false,
  category,
  groupSubCategory,
  hiddenSubCategories,
  department,
  selectable = false,
  selectedIds,
  onToggleItem,
  itemReasons,
  onReasonChange,
}: BudgetItemsTableProps) {
  const cfg = fieldConfigForCategory(category);
  const hiddenSet = new Set(hiddenSubCategories ?? []);
  const allSubCategories = subCategoriesForCategory(category);
  const allowedSubCategories = allSubCategories.filter((s) => !hiddenSet.has(s));
  const hasSubCategoryColumn =
    allSubCategories.length > 0 || !!groupSubCategory || items.some((i) => !!i.subCategory);

  const hasStaffSalaryRow =
    category === "Staff Salaries" || items.some((i) => isStaffSalariesItem(category, i, groupSubCategory));
  const allStaffSalaries =
    hasStaffSalaryRow &&
    (category === "Staff Salaries" ||
      (items.length > 0 && items.every((i) => isStaffSalariesItem(category, i, groupSubCategory))));

  const staffFields = fieldConfigForCategory("Staff Salaries").extraFields;
  const tableExtraFields =
    hasStaffSalaryRow && category !== "Staff Salaries"
      ? [
          ...cfg.extraFields,
          ...staffFields.filter((sf) => !cfg.extraFields.some((cf) => cf.key === sf.key)),
        ]
      : cfg.extraFields;

  const effectiveTableCfg = allStaffSalaries ? fieldConfigForCategory("Staff Salaries") : cfg;
  const hasMultiplier =
    effectiveTableCfg.extraFields.some((f) => f.isMultiplier) || !!effectiveTableCfg.fixedTotalMultiplier;
  const priceLabel =
    hasStaffSalaryRow && !allStaffSalaries
      ? "Amount / Monthly Salary"
      : (effectiveTableCfg.priceLabel ?? (hasMultiplier ? "Unit Price" : "Amount"));
  const totalLabel =
    hasStaffSalaryRow && !allStaffSalaries
      ? "Total"
      : (effectiveTableCfg.totalLabel ?? "Total");

  const colCount =
    4 +
    (hasSubCategoryColumn ? 1 : 0) +
    tableExtraFields.length +
    (hasStaffSalaryRow ? 1 : 0) +
    (readOnly ? 0 : 1) +
    (selectable ? 1 : 0);

  const shouldLoadSalaryStructures =
    category === "Staff Salaries" ||
    hasStaffSalaryRow ||
    (!readOnly && allowedSubCategories.includes("Staff Salaries"));

  const [salaryStructures, setSalaryStructures] = useState<SalaryStructure[]>([]);
  useEffect(() => {
    if (!shouldLoadSalaryStructures) return;
    let cancelled = false;
    fetch("/api/college/salary-structures?activeOnly=true")
      .then((r) => r.json() as Promise<{ salaryStructures: SalaryStructure[] }>)
      .then((data) => { if (!cancelled) setSalaryStructures(data.salaryStructures ?? []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [shouldLoadSalaryStructures]);

  // Headcount per designation+employmentType, used to auto-total a Staff
  // Salaries line item across every active faculty member at that designation
  // rather than just one - only needed while editing (read-only views render
  // the count already frozen into extras.headcount by the server).
  const shouldLoadHeadcounts =
    !readOnly && (hasStaffSalaryRow || allowedSubCategories.includes("Staff Salaries"));
  const [headcountByKey, setHeadcountByKey] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (!shouldLoadHeadcounts) return;
    let cancelled = false;
    const params = new URLSearchParams({ availableOnly: "true" });
    if (department) params.set("department", department);
    fetch(`/api/college/faculty?${params.toString()}`)
      .then((r) => r.json() as Promise<{ faculty: FacultyMember[] }>)
      .then((data) => {
        if (cancelled) return;
        const map = new Map<string, number>();
        for (const f of data.faculty ?? []) {
          const key = headcountKey(f.designation, f.employeeCategory ? toLegacyEmploymentType(f.employeeCategory) : "");
          map.set(key, (map.get(key) ?? 0) + 1);
        }
        setHeadcountByKey(map);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [shouldLoadHeadcounts, department]);

  function updateItem(id: string, patch: Partial<BudgetRequestItem>) {
    onChange?.(items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function addItem() {
    onChange?.([...items, emptyItem(category, groupSubCategory)]);
  }

  function removeItem(id: string) {
    onChange?.(items.filter((item) => item.id !== id));
  }

  const grandTotal = items.reduce(
    (sum, item) => sum + itemTotal(item, category, item.subCategory ?? groupSubCategory),
    0
  );

  return (
    <div className="space-y-3">
      <div className="rounded-lg border overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                {hasSubCategoryColumn && (
                  <th className="px-3 py-2 text-left font-medium text-muted-foreground min-w-[200px]">
                    Sub-Category {!readOnly && <span className="text-destructive">*</span>}
                  </th>
                )}
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">Title</th>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">Description</th>
                {tableExtraFields.map((f) => (
                  <th key={f.key} className="px-3 py-2 text-left font-medium text-muted-foreground w-32">{f.label}</th>
                ))}
                {hasStaffSalaryRow && <th className="px-3 py-2 text-left font-medium text-muted-foreground w-24">Staff Count</th>}
                <th className="px-3 py-2 text-left font-medium text-muted-foreground w-36">{priceLabel}</th>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground w-36">{totalLabel}</th>
                {!readOnly && <th className="px-3 py-2 w-10" />}
                {selectable && <th className="px-3 py-2 w-16 text-center font-medium text-muted-foreground">Approved</th>}
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((item) => (
                <ItemRows
                  key={item.id}
                  item={item}
                  category={category}
                  groupSubCategory={groupSubCategory}
                  hasSubCategoryColumn={hasSubCategoryColumn}
                  allowedSubCategories={allowedSubCategories}
                  tableExtraFields={tableExtraFields}
                  hasStaffSalaryRow={hasStaffSalaryRow}
                  readOnly={readOnly}
                  colCount={colCount}
                  removable={items.length > 1}
                  salaryStructures={salaryStructures}
                  headcountByKey={headcountByKey}
                  onUpdate={(patch) => updateItem(item.id, patch)}
                  onRemove={() => removeItem(item.id)}
                  selectable={selectable}
                  isFlagged={selectedIds?.has(item.id) ?? false}
                  onToggleFlag={() => onToggleItem?.(item.id, `${item.title || "Untitled item"} (${category})`)}
                  reason={itemReasons?.[item.id]}
                  onReasonChange={(reason) => onReasonChange?.(item.id, reason)}
                />
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {!readOnly && (
        <Button type="button" variant="outline" size="sm" onClick={addItem}>
          <Plus className="h-4 w-4 mr-1" />
          Add Item
        </Button>
      )}

      <div className="flex items-center justify-end gap-3 pt-2 border-t">
        <span className="text-sm font-medium text-muted-foreground">Grand Total</span>
        <Input
          value={formatCurrency(grandTotal)}
          disabled
          className="w-40 bg-muted font-semibold text-right"
        />
      </div>
    </div>
  );
}

interface ItemRowsProps {
  item: BudgetRequestItem;
  category: string;
  groupSubCategory?: string;
  hasSubCategoryColumn: boolean;
  allowedSubCategories: readonly string[];
  tableExtraFields: BudgetCategoryFieldConfig["extraFields"];
  hasStaffSalaryRow: boolean;
  readOnly: boolean;
  colCount: number;
  removable: boolean;
  salaryStructures: SalaryStructure[];
  headcountByKey: Map<string, number>;
  onUpdate: (patch: Partial<BudgetRequestItem>) => void;
  onRemove: () => void;
  selectable?: boolean;
  isFlagged?: boolean;
  onToggleFlag?: () => void;
  reason?: string;
  onReasonChange?: (reason: string) => void;
}

function ItemRows({
  item,
  category,
  groupSubCategory,
  hasSubCategoryColumn,
  allowedSubCategories,
  tableExtraFields,
  hasStaffSalaryRow,
  readOnly,
  colCount,
  removable,
  salaryStructures,
  headcountByKey,
  onUpdate,
  onRemove,
  selectable = false,
  isFlagged = false,
  onToggleFlag,
  reason,
  onReasonChange,
}: ItemRowsProps) {
  const [adding, setAdding] = useState(false);
  const [draftLabel, setDraftLabel] = useState("");
  const [draftType, setDraftType] = useState<"TEXT" | "NUMBER">("TEXT");
  const [draftMultiplier, setDraftMultiplier] = useState(false);
  const [reasonOpen, setReasonOpen] = useState(!!reason?.trim());

  const customFields = item.customFields ?? [];
  const effectiveItemSub = item.subCategory ?? groupSubCategory;
  const effectiveItemCategory = effectiveBudgetCategory(category, effectiveItemSub);
  const itemCfg = fieldConfigForCategory(effectiveItemCategory);
  const isStaffSalaries = isStaffSalariesItem(category, item, groupSubCategory);
  // A generated line: one faculty member, priced from Payroll by the server (see lib/budget/staffSalaryLines.ts).
  const isPerson = isStaffSalaries && !!item.extras.facultyId;
  const titleOptions = itemTitleOptionsForCategory(effectiveItemCategory);
  const isCustomTitle = !titleOptions.includes(item.title);

  function handleSubCategoryChange(nextSub: string) {
    const nextIsStaff = isStaffSalariesItem(category, { subCategory: nextSub });
    const [reconciled] = reconcileExtrasForCategory([{ ...item, subCategory: nextSub }], category, nextSub);
    onUpdate({
      subCategory: nextSub,
      extras: reconciled.extras,
      price: isStaffSalaries && !nextIsStaff ? 0 : item.price,
    });
  }

  function updateExtra(key: string, value: string, type: BudgetExtraFieldType = "TEXT") {
    const normalized = type === "NUMBER" ? stripLeadingZeros(value) : value;
    onUpdate({ extras: { ...item.extras, [key]: normalized } });
  }

  function selectSalaryStructure(structureId: string) {
    if (!structureId) {
      onUpdate({ extras: { ...item.extras, salaryStructureId: "", headcount: "" } });
      return;
    }
    const structure = salaryStructures.find((s) => s.id === structureId);
    const headcount = structure ? headcountByKey.get(headcountKey(structure.designation, structure.employmentType)) ?? 0 : 0;
    onUpdate({
      extras: { ...item.extras, salaryStructureId: structureId, headcount: String(headcount) },
      price: structure?.grossSalary ?? item.price,
    });
  }

  const selectedSalaryStructure = salaryStructures.find((s) => s.id === item.extras.salaryStructureId);
  // Locked: a designation scale, or a person's Payroll pay. Only "no pay recorded" (MANUAL) is typed by the HOD.
  const priceLocked = isStaffSalaries && (!!item.extras.salaryStructureId || (isPerson && item.extras.payBasis !== "MANUAL"));
  const staffCount = item.extras.headcount;

  function resetDraft() {
    setAdding(false);
    setDraftLabel("");
    setDraftType("TEXT");
    setDraftMultiplier(false);
  }

  function commitField() {
    if (!draftLabel.trim()) return;
    const newField: BudgetExtraFieldDef = {
      key: `custom_${crypto.randomUUID()}`,
      label: draftLabel.trim(),
      type: draftType,
      isMultiplier: draftType === "NUMBER" && draftMultiplier,
    };
    onUpdate({
      customFields: [...customFields, newField],
      extras: { ...item.extras, [newField.key]: "" },
    });
    resetDraft();
  }

  function removeCustomField(key: string) {
    const restExtras = { ...item.extras };
    delete restExtras[key];
    onUpdate({
      customFields: customFields.filter((f) => f.key !== key),
      extras: restExtras,
    });
  }

  return (
    <>
      {readOnly ? (
        <tr className="bg-background">
          {hasSubCategoryColumn && (
            <td className="px-3 py-2 text-muted-foreground">{effectiveItemSub || "-"}</td>
          )}
          <td className="px-3 py-2">{item.title}</td>
          <td className="px-3 py-2">{item.description}</td>
          {tableExtraFields.map((f) => {
            const supportsField = itemCfg.extraFields.some((ef) => ef.key === f.key);
            if (!supportsField) {
              return <td key={f.key} className="px-3 py-2 text-muted-foreground">—</td>;
            }
            return (
              <td key={f.key} className="px-3 py-2">
                {f.key === "salaryStructureId"
                  ? (isPerson ? designationLabel(item.extras.designation ?? "") : selectedSalaryStructure ? salaryStructureLabel(selectedSalaryStructure) : item.extras[f.key] || "-")
                  : item.extras[f.key]}
              </td>
            );
          })}
          {hasStaffSalaryRow && (
            <td className="px-3 py-2 text-muted-foreground">{isStaffSalaries ? (staffCount || "-") : "—"}</td>
          )}
          <td className="px-3 py-2">{formatCurrency(item.price)}</td>
          <td className="px-3 py-2 font-medium">{formatCurrency(itemTotal(item, category, effectiveItemSub))}</td>
          {selectable && (
            <td className="px-3 py-2 text-center">
              <Checkbox
                checked={!isFlagged}
                onCheckedChange={() => onToggleFlag?.()}
                aria-label={isFlagged ? `Approve ${item.title || "item"}` : `Mark ${item.title || "item"} as not approved`}
              />
            </td>
          )}
        </tr>
      ) : (
        <tr className="bg-background">
          {hasSubCategoryColumn && (
            <td className="px-3 py-2 min-w-[200px]">
              {isPerson ? (
                <span className="text-xs font-medium text-muted-foreground">{effectiveItemSub || "Staff Salaries"}</span>
              ) : allowedSubCategories.length > 0 ? (
                <Select value={effectiveItemSub ?? ""} onValueChange={handleSubCategoryChange}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select sub-category..." />
                  </SelectTrigger>
                  <SelectContent>
                    {allowedSubCategories.map((sub) => (
                      <SelectItem key={sub} value={sub}>{sub}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="text-muted-foreground">{effectiveItemSub || "-"}</span>
              )}
            </td>
          )}
          <td className="px-3 py-2">
            {isPerson ? (
              <span className="font-medium">{item.title}</span>
            ) : titleOptions.length > 0 ? (
              <div className="space-y-1.5">
                <Select
                  value={isCustomTitle ? CUSTOM_TITLE_OPTION : item.title}
                  onValueChange={(v) => onUpdate({ title: v === CUSTOM_TITLE_OPTION ? "" : v })}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select item..." />
                  </SelectTrigger>
                  <SelectContent>
                    {titleOptions.map((t) => (
                      <SelectItem key={t} value={t}>{t}</SelectItem>
                    ))}
                    <SelectItem value={CUSTOM_TITLE_OPTION}>Other (specify)</SelectItem>
                  </SelectContent>
                </Select>
                {isCustomTitle && (
                  <Input value={item.title} onChange={(e) => onUpdate({ title: e.target.value })} placeholder="Custom item name" />
                )}
              </div>
            ) : (
              <Input value={item.title} onChange={(e) => onUpdate({ title: e.target.value })} placeholder="Oscilloscope" />
            )}
          </td>
          <td className="px-3 py-2">
            {isPerson ? (
              <span className="text-muted-foreground">{item.description}</span>
            ) : (
              <Input value={item.description} onChange={(e) => onUpdate({ description: e.target.value })} placeholder="Brief description" />
            )}
          </td>
          {tableExtraFields.map((f) => {
            const supportsField = itemCfg.extraFields.some((ef) => ef.key === f.key);
            if (!supportsField) {
              return <td key={f.key} className="px-3 py-2 text-muted-foreground">—</td>;
            }
            return (
              <td key={f.key} className="px-3 py-2">
                {isPerson && f.key === "salaryStructureId" ? (
                  <span>{designationLabel(item.extras.designation ?? "")}</span>
                ) : f.type === "SELECT" ? (
                  <Select
                    value={item.extras[f.key] || CUSTOM_SALARY_OPTION}
                    onValueChange={(v) => {
                      const stored = v === CUSTOM_SALARY_OPTION ? "" : v;
                      if (f.key === "salaryStructureId") selectSalaryStructure(stored);
                      else updateExtra(f.key, stored);
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder={`Select ${f.label.toLowerCase()}`} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={CUSTOM_SALARY_OPTION}>- Custom (enter manually) -</SelectItem>
                      {(f.key === "salaryStructureId" ? salaryStructures : []).map((s) => (
                        <SelectItem key={s.id} value={s.id}>{salaryStructureLabel(s)}</SelectItem>
                      ))}
                      {(f.options ?? []).map((o) => (
                        <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <Input
                    type={f.type === "NUMBER" ? "number" : "text"}
                    min={f.type === "NUMBER" ? 0 : undefined}
                    value={item.extras[f.key] ?? ""}
                    onChange={(e) => updateExtra(f.key, e.target.value, f.type)}
                    placeholder={f.placeholder}
                  />
                )}
              </td>
            );
          })}
          {hasStaffSalaryRow && (
            <td className="px-3 py-2 text-muted-foreground">
              {isStaffSalaries
                ? (isPerson ? "1" : staffCount ? `${staffCount} active` : selectedSalaryStructure ? "0 active" : "-")
                : "—"}
            </td>
          )}
          <td className="px-3 py-2">
            <Input
              type="number"
              min={0}
              disabled={priceLocked}
              value={item.price === 0 ? "" : item.price}
              onChange={(e) => {
                const raw = e.target.value;
                onUpdate({ price: raw === "" ? 0 : Math.max(0, Number(raw)) });
              }}
            />
          </td>
          <td className="px-3 py-2 whitespace-nowrap font-medium">
            {formatCurrency(itemTotal(item, category, effectiveItemSub))}
          </td>
          <td className="px-3 py-2">
            <Button type="button" variant="ghost" size="sm" onClick={onRemove} disabled={!removable} aria-label="Remove item">
              <Trash2 className="h-4 w-4 text-destructive" />
            </Button>
          </td>
        </tr>
      )}

      {readOnly && selectable && isFlagged && (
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

      {(customFields.length > 0 || (!readOnly && !isPerson)) && (
        <tr className="bg-muted/20">
          <td colSpan={colCount} className="px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              {customFields.map((f) => (
                <div key={f.key} className="flex items-center gap-1.5 rounded-md border bg-background px-2 py-1">
                  <span className="text-xs text-muted-foreground">{f.label}:</span>
                  {readOnly ? (
                    <span className="text-xs font-medium">{item.extras[f.key] || "-"}</span>
                  ) : (
                    <>
                      <Input
                        type={f.type === "NUMBER" ? "number" : "text"}
                        value={item.extras[f.key] ?? ""}
                        onChange={(e) => updateExtra(f.key, e.target.value, f.type)}
                        className="h-7 w-28 text-xs"
                      />
                      <button type="button" onClick={() => removeCustomField(f.key)} aria-label={`Remove ${f.label}`}>
                        <X className="h-3 w-3 text-muted-foreground hover:text-destructive" />
                      </button>
                    </>
                  )}
                </div>
              ))}

              {!readOnly && !adding && (
                <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={() => setAdding(true)}>
                  <Plus className="h-3 w-3 mr-1" />
                  Add Field
                </Button>
              )}

              {!readOnly && adding && (
                <div className="flex flex-wrap items-center gap-2 rounded-md border bg-background p-2">
                  <Input
                    value={draftLabel}
                    onChange={(e) => setDraftLabel(e.target.value)}
                    placeholder="Field name, for example Vendor Name"
                    className="h-7 w-40 text-xs"
                    autoFocus
                  />
                  <Select value={draftType} onValueChange={(v) => setDraftType(v as "TEXT" | "NUMBER")}>
                    <SelectTrigger className="h-7 w-24 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="TEXT">Text</SelectItem>
                      <SelectItem value="NUMBER">Number</SelectItem>
                    </SelectContent>
                  </Select>
                  {draftType === "NUMBER" && (
                    <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Checkbox checked={draftMultiplier} onCheckedChange={(v) => setDraftMultiplier(!!v)} />
                      Use for total
                    </label>
                  )}
                  <Button type="button" size="sm" className="h-7 text-xs" onClick={commitField}>Add</Button>
                  <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={resetDraft}>Cancel</Button>
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}
