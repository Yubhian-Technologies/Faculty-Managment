"use client";

import { useRaiserBase } from "@/hooks/useRaiserBase";

import { useEffect, useMemo, useState } from "react";
import { AlertCircle, AlertTriangle } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { toast } from "@/hooks/useToast";
import { IndentItemsTable } from "@/components/shared/indent/IndentItemsTable";
import {
  validateIndentItemsAgainstBudget,
  type ApprovedIndentItemOption,
} from "@/lib/budget/approvedIndentItems";
import {
  defaultIndentRequestType,
  INDENT_CATEGORIES,
  INDENT_REQUEST_TYPE_LABELS,
  type IndentItem,
  type IndentRequest,
  type IndentRequestType,
} from "@/types";

function emptyItem(): IndentItem {
  return { id: crypto.randomUUID(), description: "", quantity: 1, estimatedUnitPrice: 0 };
}

type IndentMode = "NORMAL" | "EMERGENCY";

interface IndentFormProps {
  editingRequest?: IndentRequest | null;
  onCancel: () => void;
  onSaved: () => void;
}

export function IndentForm({ editingRequest, onCancel, onSaved }: IndentFormProps) {
  const base = useRaiserBase();
  const lastRemarks = [...(editingRequest?.history ?? [])].reverse().find((h) => h.remarks)?.remarks;
  const [indentMode, setIndentMode] = useState<IndentMode>(
    editingRequest?.isEmergency ? "EMERGENCY" : "NORMAL"
  );
  const [emergencyReason, setEmergencyReason] = useState(editingRequest?.emergencyReason ?? "");
  const [title, setTitle] = useState(editingRequest?.title ?? "");
  const [category, setCategory] = useState(editingRequest?.category ?? "");
  const [requestType, setRequestType] = useState<IndentRequestType | "">(editingRequest?.requestType ?? "");
  const [items, setItems] = useState<IndentItem[]>(
    editingRequest?.items?.length ? editingRequest.items : [emptyItem()]
  );
  const [approvedItems, setApprovedItems] = useState<ApprovedIndentItemOption[]>([]);
  const [loadingApproved, setLoadingApproved] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const isEmergency = indentMode === "EMERGENCY";

  useEffect(() => {
    let cancelled = false;
    const qs = editingRequest
      ? `?excludeIndentId=${encodeURIComponent(editingRequest.id)}`
      : "";
    void (async () => {
      try {
        const res = await fetch(`/api/college/indent-requests/approved-items${qs}`);
        const d = (await res.json()) as { items?: ApprovedIndentItemOption[]; error?: string };
        if (!cancelled) setApprovedItems(d.items ?? []);
      } catch {
        if (!cancelled) {
          toast({ variant: "destructive", title: "Unable to load approved budget items" });
        }
      } finally {
        if (!cancelled) setLoadingApproved(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [editingRequest]);

  const approvedCategories = useMemo(
    () => Array.from(new Set(approvedItems.map((i) => i.category))).sort(),
    [approvedItems]
  );

  const availableCategories = isEmergency ? INDENT_CATEGORIES : approvedCategories;

  const hasGoodsItems = useMemo(
    () => isEmergency || approvedItems.some((i) => i.requestType === "GOODS"),
    [isEmergency, approvedItems]
  );
  const hasNonGoodsItems = useMemo(
    () => isEmergency || approvedItems.some((i) => i.requestType === "NON_GOODS"),
    [isEmergency, approvedItems]
  );

  function handleModeChange(nextMode: IndentMode) {
    if (nextMode === indentMode) return;
    setIndentMode(nextMode);
    setCategory("");
    setRequestType("");
    setItems([emptyItem()]);
    if (nextMode === "NORMAL") {
      setEmergencyReason("");
    }
  }

  function handleCategoryChange(value: string) {
    const nextType = defaultIndentRequestType(value);
    setCategory(value);
    setRequestType(nextType);
    if (!isEmergency) {
      setItems((prev) => {
        const kept = prev.filter((it) => {
          if (!it.budgetItemId) return false;
          const opt = approvedItems.find(
            (o) =>
              o.budgetItemId === it.budgetItemId &&
              (!it.budgetRequestId || o.budgetRequestId === it.budgetRequestId)
          );
          return opt ? opt.requestType === nextType : false;
        });
        return kept.length > 0 ? kept : [emptyItem()];
      });
    }
  }

  function handleRequestTypeChange(nextType: IndentRequestType) {
    setRequestType(nextType);
    if (!isEmergency) {
      if (category && defaultIndentRequestType(category) !== nextType) {
        const firstMatchingCat =
          approvedItems.find((o) => o.requestType === nextType)?.category ?? "";
        setCategory(firstMatchingCat);
      }
      setItems((prev) => {
        const kept = prev.filter((it) => {
          if (!it.budgetItemId) return false;
          const opt = approvedItems.find(
            (o) =>
              o.budgetItemId === it.budgetItemId &&
              (!it.budgetRequestId || o.budgetRequestId === it.budgetRequestId)
          );
          return opt ? opt.requestType === nextType : false;
        });
        return kept.length > 0 ? kept : [emptyItem()];
      });
    }
  }

  function handleOptionSelected(opt: ApprovedIndentItemOption) {
    if (!category) setCategory(opt.category);
    if (!requestType) setRequestType(opt.requestType);
  }

  function resetForm() {
    setIndentMode("NORMAL");
    setEmergencyReason("");
    setTitle("");
    setCategory("");
    setRequestType("");
    setItems([emptyItem()]);
  }

  function handleCancel() {
    resetForm();
    onCancel();
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    const cleanedItems = items.filter((i) => i.description.trim() || i.budgetItemId);
    if (!title.trim() || !category || !requestType || cleanedItems.length === 0) {
      toast({
        variant: "destructive",
        title: "Fill in all required fields",
        description: isEmergency
          ? "Choose a budget category, Goods/Non-Goods, emergency reason, and add at least one item."
          : "Choose a budget category, Goods/Non-Goods, and select at least one approved item.",
      });
      return;
    }

    if (isEmergency) {
      if (!emergencyReason.trim()) {
        toast({
          variant: "destructive",
          title: "Emergency reason required",
          description: "Explain why this emergency indent is needed outside the approved budget.",
        });
        return;
      }
      if (cleanedItems.some((i) => !(Number(i.quantity) > 0))) {
        toast({ variant: "destructive", title: "Every item needs a quantity greater than 0" });
        return;
      }
    } else {
      const validation = validateIndentItemsAgainstBudget(cleanedItems, requestType, approvedItems);
      if (!validation.ok) {
        toast({ variant: "destructive", title: "Invalid indent item or quantity", description: validation.error });
        return;
      }
    }

    setIsSaving(true);
    try {
      const finalItems = isEmergency
        ? cleanedItems.map((i) => ({
            id: i.id,
            description: i.description.trim(),
            quantity: Number(i.quantity),
            estimatedUnitPrice: Number(i.estimatedUnitPrice) || 0,
          }))
        : (validateIndentItemsAgainstBudget(cleanedItems, requestType, approvedItems) as { ok: true; items: IndentItem[] }).items;

      const payload = {
        title: title.trim(),
        category,
        requestType,
        items: finalItems,
        isEmergency,
        ...(isEmergency ? { emergencyReason: emergencyReason.trim() } : {}),
      };

      const res = editingRequest
        ? await fetch(`/api/college/indent-requests/${editingRequest.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          })
        : await fetch("/api/college/indent-requests", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });

      if (!res.ok) {
        const err = (await res.json()) as { error?: string };
        throw new Error(err.error ?? "Unable to submit indent request");
      }

      toast({
        variant: "success",
        title: editingRequest
          ? "Indent resubmitted"
          : isEmergency
            ? "Emergency Budget Indent submitted"
            : "Indent submitted",
      });
      resetForm();
      onSaved();
    } catch (err) {
      toast({ variant: "destructive", title: "Unable to submit", description: err instanceof Error ? err.message : undefined });
    } finally {
      setIsSaving(false);
    }
  }

  const noApprovedItems = !isEmergency && !loadingApproved && approvedItems.length === 0;

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="space-y-5">
      {lastRemarks && (
        <div className="rounded-md border border-orange-300/60 bg-orange-50 p-3 text-sm">
          <p className="font-medium text-orange-800">Returned for correction</p>
          <p className="mt-1 text-orange-700">{lastRemarks}</p>
        </div>
      )}

      <Card className={isEmergency ? "border-red-300 bg-red-50/30" : undefined}>
        <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">Indent Mode</CardTitle>
          {isEmergency && (
            <Badge variant="destructive" className="text-xs gap-1">
              <AlertTriangle className="h-3 w-3" />
              Emergency Budget Indent
            </Badge>
          )}
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Indent Type / Source <span className="text-destructive">*</span></Label>
              <Select value={indentMode} onValueChange={(v) => handleModeChange(v as IndentMode)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="NORMAL">Normal Indent (Approved Budget Items Only)</SelectItem>
                  <SelectItem value="EMERGENCY">Emergency Budget Indent (Any Item + Management Approval)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-end">
              <p className="text-xs text-muted-foreground pb-1">
                {isEmergency
                  ? `Emergency indents go: ${base === "/library" ? "Librarian" : "HOD"} → Principal / VP → Management → Purchase Dept (Goods) or Finance (Non-Goods).`
                  : "Normal indents allow only Finance-approved budget items up to their remaining approved quantities."}
              </p>
            </div>
          </div>

          {isEmergency && (
            <div className="space-y-2">
              <Label>Emergency Reason <span className="text-destructive">*</span></Label>
              <Textarea
                value={emergencyReason}
                onChange={(e) => setEmergencyReason(e.target.value)}
                placeholder="Explain the urgency and why this item was not covered in the normal approved budget..."
                rows={2}
                className="bg-background"
              />
            </div>
          )}
        </CardContent>
      </Card>

      {noApprovedItems && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950 flex items-start gap-3">
          <AlertCircle className="h-4 w-4 text-amber-700 mt-0.5 shrink-0" />
          <div>
            <p className="font-semibold">No Finance-approved budget items available for Normal Indent</p>
            <p className="text-xs text-amber-900 mt-0.5">
              Normal indents only accept items approved by Finance in your department budget. Wait for Finance budget approval, or switch Indent Type above to <strong>Emergency Budget Indent</strong> if urgent.
            </p>
          </div>
        </div>
      )}

      {!isEmergency && !loadingApproved && approvedItems.length > 0 && (
        <Card className="border-emerald-200 bg-emerald-50/30">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">Approved Budget Items &amp; Remaining Quantities</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {approvedItems.map((o) => (
              <Badge
                key={o.key}
                variant="outline"
                className={
                  o.remainingQty > 0
                    ? "bg-background border-emerald-300 text-emerald-900 text-xs"
                    : "bg-muted text-muted-foreground text-xs"
                }
              >
                {o.title}: {o.remainingQty} / {o.approvedQty} left
              </Badge>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Indent Information</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="space-y-2">
            <Label>Title / Purpose <span className="text-destructive">*</span></Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Lab consumables restock" />
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label>Budget Category <span className="text-destructive">*</span></Label>
              <Select
                value={category}
                onValueChange={handleCategoryChange}
                disabled={!isEmergency && (loadingApproved || availableCategories.length === 0)}
              >
                <SelectTrigger>
                  <SelectValue
                    placeholder={
                      !isEmergency && loadingApproved
                        ? "Loading approved categories..."
                        : !isEmergency && availableCategories.length === 0
                          ? "No approved budget categories"
                          : "Select budget category"
                    }
                  />
                </SelectTrigger>
                <SelectContent>
                  {availableCategories.map((c) => (
                    <SelectItem key={c} value={c}>{c}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Goods / Non-Goods <span className="text-destructive">*</span></Label>
              <Select
                value={requestType}
                onValueChange={(v) => handleRequestTypeChange(v as IndentRequestType)}
                disabled={!isEmergency && (loadingApproved || approvedItems.length === 0)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Select type" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="GOODS" disabled={!hasGoodsItems}>
                    {INDENT_REQUEST_TYPE_LABELS.GOODS} - {isEmergency ? "Principal/VP → Management → Purchase Dept" : "Principal/VP review, then Purchase Dept"}
                  </SelectItem>
                  <SelectItem value="NON_GOODS" disabled={!hasNonGoodsItems}>
                    {INDENT_REQUEST_TYPE_LABELS.NON_GOODS} - {isEmergency ? "Principal/VP → Management → Finance" : "Principal/VP review, then Finance"}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">
            {isEmergency ? "Emergency Indent Items" : "Items (From Approved Budget Only)"}
          </CardTitle>
        </CardHeader>
        <CardContent>
          <IndentItemsTable
            items={items}
            onChange={setItems}
            approvedOptions={isEmergency ? undefined : approvedItems}
            requestType={requestType}
            loadingApproved={!isEmergency && loadingApproved}
            onOptionSelected={isEmergency ? undefined : handleOptionSelected}
          />
        </CardContent>
      </Card>

      <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end md:sticky md:bottom-4 bg-background/80 backdrop-blur py-3 -mx-4 px-4 sm:-mx-6 sm:px-6 border-t">
        <Button type="button" variant="outline" onClick={handleCancel} disabled={isSaving}>
          Cancel
        </Button>
        <Button type="submit" loading={isSaving} disabled={noApprovedItems || (!isEmergency && loadingApproved)}>
          {editingRequest
            ? "Resubmit Indent"
            : isEmergency
              ? "Submit Emergency Indent"
              : "Submit Indent"}
        </Button>
      </div>
    </form>
  );
}
