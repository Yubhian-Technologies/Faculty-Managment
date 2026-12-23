"use client";

import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { formatCurrency } from "@/lib/utils";
import type { ApprovedIndentItemOption } from "@/lib/budget/approvedIndentItems";
import { indentItemTotal, indentItemsTotal, type IndentItem, type IndentRequestType } from "@/types";

function emptyItem(): IndentItem {
  return { id: crypto.randomUUID(), description: "", quantity: 1, estimatedUnitPrice: 0 };
}

interface IndentItemsTableProps {
  items: IndentItem[];
  onChange?: (items: IndentItem[]) => void;
  readOnly?: boolean;
  approvedOptions?: ApprovedIndentItemOption[];
  requestType?: IndentRequestType | "";
  loadingApproved?: boolean;
  onOptionSelected?: (opt: ApprovedIndentItemOption) => void;
}

export function IndentItemsTable({
  items,
  onChange,
  readOnly = false,
  approvedOptions,
  requestType,
  loadingApproved = false,
  onOptionSelected,
}: IndentItemsTableProps) {
  const restrictToBudget = Array.isArray(approvedOptions);
  const eligibleOptions = restrictToBudget
    ? requestType
      ? approvedOptions.filter((o) => o.requestType === requestType)
      : approvedOptions
    : [];
  const optionByKey = new Map((approvedOptions ?? []).map((o) => [o.key, o]));

  function itemOptionKey(it: IndentItem): string {
    if (it.budgetRequestId && it.budgetItemId) {
      return `${it.budgetRequestId}::${it.budgetItemId}`;
    }
    if (it.budgetItemId) {
      const match = (approvedOptions ?? []).find((o) => o.budgetItemId === it.budgetItemId);
      if (match) return match.key;
    }
    return "";
  }

  function remainingForRow(opt: ApprovedIndentItemOption, rowId: string): number {
    const usedByOtherRows = items.reduce((sum, other) => {
      if (other.id === rowId) return sum;
      return itemOptionKey(other) === opt.key ? sum + (Number(other.quantity) || 0) : sum;
    }, 0);
    return Math.max(0, Math.round((opt.remainingQty - usedByOtherRows) * 100) / 100);
  }

  function updateItem(id: string, patch: Partial<IndentItem>) {
    onChange?.(items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
  }

  function selectApprovedOption(row: IndentItem, key: string) {
    const opt = optionByKey.get(key);
    if (!opt) return;
    const maxAvail = remainingForRow(opt, row.id);
    const currentQty = Number(row.quantity) || 1;
    const nextQty = maxAvail > 0 ? Math.min(Math.max(1, currentQty), maxAvail) : 1;
    const nextDesc = opt.specification ? `${opt.title} (${opt.specification})` : opt.title;
    onChange?.(
      items.map((it) =>
        it.id === row.id
          ? {
              ...it,
              budgetRequestId: opt.budgetRequestId,
              budgetCategory: opt.category,
              budgetItemId: opt.budgetItemId,
              description: nextDesc,
              estimatedUnitPrice: opt.approvedUnitPrice,
              quantity: nextQty,
            }
          : it
      )
    );
    onOptionSelected?.(opt);
  }

  function addItem() {
    onChange?.([...items, emptyItem()]);
  }

  function removeItem(id: string) {
    onChange?.(items.filter((item) => item.id !== id));
  }

  const grandTotal = indentItemsTotal(items);

  return (
    <div className="space-y-3">
      <div className="rounded-lg border overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-muted/50">
              <tr>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground">
                  {restrictToBudget ? "Approved Budget Item" : "Description"}
                </th>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground w-36">Quantity</th>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground w-36">Est. Unit Price</th>
                <th className="px-3 py-2 text-left font-medium text-muted-foreground w-36">Total</th>
                {!readOnly && <th className="px-3 py-2 w-10" />}
              </tr>
            </thead>
            <tbody className="divide-y">
              {items.map((item) => {
                const selectedKey = itemOptionKey(item);
                const selectedOpt = selectedKey ? optionByKey.get(selectedKey) : undefined;
                const maxAvail = selectedOpt ? remainingForRow(selectedOpt, item.id) : undefined;
                const exceedsBudget =
                  maxAvail !== undefined && (Number(item.quantity) || 0) > maxAvail + 1e-6;

                return (
                  <tr key={item.id} className="bg-background align-top">
                    {readOnly ? (
                      <>
                        <td className="px-3 py-2">{item.description}</td>
                        <td className="px-3 py-2">{item.quantity}</td>
                        <td className="px-3 py-2">{formatCurrency(item.estimatedUnitPrice)}</td>
                        <td className="px-3 py-2 font-medium">{formatCurrency(indentItemTotal(item))}</td>
                      </>
                    ) : (
                      <>
                        <td className="px-3 py-2 space-y-1">
                          {restrictToBudget ? (
                            <>
                              <Select
                                value={selectedKey}
                                onValueChange={(v) => selectApprovedOption(item, v)}
                                disabled={loadingApproved || eligibleOptions.length === 0}
                              >
                                <SelectTrigger>
                                  <SelectValue
                                    placeholder={
                                      loadingApproved
                                        ? "Loading approved items..."
                                        : eligibleOptions.length === 0
                                          ? "No approved items available"
                                          : "Select approved budget item..."
                                    }
                                  />
                                </SelectTrigger>
                                <SelectContent>
                                  {eligibleOptions.map((opt) => {
                                    const avail = remainingForRow(opt, item.id);
                                    const isCurrent = selectedKey === opt.key;
                                    return (
                                      <SelectItem
                                        key={opt.key}
                                        value={opt.key}
                                        disabled={avail <= 0 && !isCurrent}
                                      >
                                        {opt.title} · {opt.category} ({avail} of {opt.approvedQty} left)
                                      </SelectItem>
                                    );
                                  })}
                                </SelectContent>
                              </Select>
                              {selectedOpt && (
                                <p className="text-[11px] text-muted-foreground">
                                  Budget: {selectedOpt.budgetTitle} ({selectedOpt.academicYear})
                                  {selectedOpt.specification ? ` · ${selectedOpt.specification}` : ""}
                                </p>
                              )}
                            </>
                          ) : (
                            <Input
                              value={item.description}
                              onChange={(e) => updateItem(item.id, { description: e.target.value })}
                              placeholder="A4 printer paper"
                            />
                          )}
                        </td>
                        <td className="px-3 py-2 space-y-1">
                          <Input
                            type="number"
                            min={1}
                            max={maxAvail !== undefined && maxAvail > 0 ? maxAvail : undefined}
                            value={item.quantity}
                            onChange={(e) =>
                              updateItem(item.id, { quantity: Math.max(0, Number(e.target.value)) })
                            }
                          />
                          {selectedOpt && maxAvail !== undefined && (
                            <p
                              className={`text-[11px] ${
                                exceedsBudget ? "text-destructive font-medium" : "text-muted-foreground"
                              }`}
                            >
                              {exceedsBudget
                                ? `Exceeds budget limit (max ${maxAvail} left)`
                                : `${maxAvail} of ${selectedOpt.approvedQty} remaining`}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          <Input
                            type="number"
                            min={0}
                            value={item.estimatedUnitPrice === 0 ? "" : item.estimatedUnitPrice}
                            onChange={(e) => {
                              const raw = e.target.value;
                              updateItem(item.id, {
                                estimatedUnitPrice: raw === "" ? 0 : Math.max(0, Number(raw)),
                              });
                            }}
                          />
                        </td>
                        <td className="px-3 py-2 whitespace-nowrap font-medium">
                          {formatCurrency(indentItemTotal(item))}
                        </td>
                        <td className="px-3 py-2">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => removeItem(item.id)}
                            disabled={items.length <= 1}
                            aria-label="Remove item"
                          >
                            <Trash2 className="h-4 w-4 text-destructive" />
                          </Button>
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {!readOnly && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={addItem}
          disabled={restrictToBudget && (loadingApproved || eligibleOptions.length === 0)}
        >
          <Plus className="h-4 w-4 mr-1" />
          Add Item
        </Button>
      )}

      <div className="flex items-center justify-end gap-3 pt-2 border-t">
        <span className="text-sm font-medium text-muted-foreground">Estimated Total</span>
        <Input value={formatCurrency(grandTotal)} disabled className="w-40 bg-muted font-semibold text-right" />
      </div>
    </div>
  );
}
