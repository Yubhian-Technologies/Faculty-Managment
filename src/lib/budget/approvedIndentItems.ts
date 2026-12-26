import {
  defaultIndentRequestType,
  fieldConfigForCategory,
  isStaffSalariesItem,
  normalizeBudgetRequest,
  type BudgetCategoryGroup,
  type BudgetRequest,
  type BudgetRequestItem,
  type FinanceBudget,
  type IndentItem,
  type IndentRequest,
  type IndentRequestType,
} from "@/types";

const EXCLUDED_INDENT_CATEGORIES = new Set(["staff salaries"]);
const RELEASED_INDENT_STATUSES = new Set([
  "PRINCIPAL_REJECTED",
  "REJECTED_BY_PURCHASE",
  "REJECTED",
]);

export interface ApprovedIndentItemOption {
  /** Composite key `${budgetRequestId}::${budgetItemId}` */
  key: string;
  budgetRequestId: string;
  budgetTitle: string;
  academicYear: string;
  department: string;
  budgetItemId: string;
  category: string;
  requestType: IndentRequestType;
  title: string;
  specification: string;
  approvedUnitPrice: number;
  approvedQty: number;
  usedQty: number;
  remainingQty: number;
}

export function resolveApprovedItemQty(item: BudgetRequestItem, category: string): number {
  const customMult = (item.customFields ?? []).find((f) => f.isMultiplier);
  if (customMult) {
    const raw = Number(item.extras?.[customMult.key]);
    return Number.isFinite(raw) && raw > 0 ? raw : 1;
  }
  const cfg = fieldConfigForCategory(category);
  if (cfg.fixedTotalMultiplier) return 1;
  const multField = cfg.extraFields.find((f) => f.isMultiplier);
  const rawStr = multField ? item.extras?.[multField.key] : item.extras?.quantity;
  if (rawStr === undefined || rawStr.trim() === "") return 1;
  const raw = Number(rawStr);
  return Number.isFinite(raw) && raw >= 0 ? raw : 1;
}

function itemSpecificationText(item: BudgetRequestItem): string {
  const spec = item.extras?.specification?.trim() || item.extras?.justification?.trim() || "";
  if (spec) return spec;
  return item.description?.trim() ?? "";
}

export function computeApprovedIndentItems(params: {
  budgetRequests: BudgetRequest[];
  financeBudgets?: Array<Pick<FinanceBudget, "id" | "status" | "sourceRequestId">>;
  indentRequests: IndentRequest[];
  departments?: string[];
  excludeIndentId?: string;
}): ApprovedIndentItemOption[] {
  const { budgetRequests, financeBudgets = [], indentRequests, departments, excludeIndentId } = params;
  const allowedDepts = departments && departments.length > 0 ? new Set(departments) : null;

  const budgetById = new Map(financeBudgets.map((b) => [b.id, b]));
  const budgetBySourceId = new Map(
    financeBudgets
      .filter((b) => !!b.sourceRequestId)
      .map((b) => [b.sourceRequestId as string, b])
  );

  // Track cumulative quantity consumed across active + completed indents
  const usedByKey = new Map<string, number>();
  const usedByLegacySig = new Map<string, number>();

  for (const ind of indentRequests) {
    if (excludeIndentId && ind.id === excludeIndentId) continue;
    if (ind.isEmergency) continue;
    if (RELEASED_INDENT_STATUSES.has(ind.status)) continue;
    if (allowedDepts && !allowedDepts.has(ind.department)) continue;

    for (const item of ind.items ?? []) {
      const qty = Number(item.quantity) || 0;
      if (qty <= 0) continue;
      if (item.budgetRequestId && item.budgetItemId) {
        const key = `${item.budgetRequestId}::${item.budgetItemId}`;
        usedByKey.set(key, (usedByKey.get(key) ?? 0) + qty);
      } else {
        const sig = `${ind.department}|${ind.category}|${item.description.trim().toLowerCase()}`;
        usedByLegacySig.set(sig, (usedByLegacySig.get(sig) ?? 0) + qty);
      }
    }
  }

  const options: ApprovedIndentItemOption[] = [];

  for (const rawReq of budgetRequests) {
    const req = normalizeBudgetRequest(rawReq);
    if (req.status !== "FINANCE_APPROVED") continue;
    if (allowedDepts && !allowedDepts.has(req.department)) continue;

    const linkedBudget =
      (req.financeBudgetId ? budgetById.get(req.financeBudgetId) : undefined) ??
      budgetBySourceId.get(req.id);
    if (linkedBudget && linkedBudget.status === "CLOSED") continue;

    const groups: BudgetCategoryGroup[] = [...req.nonRecurring, ...req.recurring];
    for (const group of groups) {
      const category = (group.category ?? "").trim();
      if (!category || EXCLUDED_INDENT_CATEGORIES.has(category.toLowerCase()) || group.subCategory === "Staff Salaries") continue;

      const reqType = defaultIndentRequestType(category);
      for (const bItem of group.items ?? []) {
        if (isStaffSalariesItem(category, bItem, group.subCategory)) continue;
        const title = (bItem.title ?? "").trim();
        if (!title) continue;

        const key = `${req.id}::${bItem.id}`;
        const approvedQty = resolveApprovedItemQty(bItem, category);
        if (approvedQty <= 0) continue;
        const legacySig = `${req.department}|${category}|${title.toLowerCase()}`;
        const usedQty = (usedByKey.get(key) ?? 0) + (usedByLegacySig.get(legacySig) ?? 0);
        const remainingQty = Math.max(0, Math.round((approvedQty - usedQty) * 100) / 100);

        options.push({
          key,
          budgetRequestId: req.id,
          budgetTitle: req.title,
          academicYear: req.academicYear,
          department: req.department,
          budgetItemId: bItem.id,
          category,
          requestType: reqType,
          title,
          specification: itemSpecificationText(bItem),
          approvedUnitPrice: Number(bItem.price) || 0,
          approvedQty,
          usedQty,
          remainingQty,
        });
      }
    }
  }

  return options;
}

export function validateIndentItemsAgainstBudget(
  items: IndentItem[],
  requestType: IndentRequestType,
  approvedOptions: ApprovedIndentItemOption[]
): { ok: true; items: IndentItem[] } | { ok: false; error: string } {
  if (approvedOptions.length === 0) {
    return {
      ok: false,
      error:
        "No Finance-approved budget items are available for your department. Submit and get a department budget approved by Finance before raising an indent.",
    };
  }

  const byKey = new Map(approvedOptions.map((o) => [o.key, o]));
  const byItemId = new Map<string, ApprovedIndentItemOption[]>();
  for (const o of approvedOptions) {
    const list = byItemId.get(o.budgetItemId) ?? [];
    list.push(o);
    byItemId.set(o.budgetItemId, list);
  }

  const requestedTotalsByKey = new Map<string, number>();
  const normalized: IndentItem[] = [];

  for (const raw of items) {
    const opt =
      (raw.budgetRequestId && raw.budgetItemId
        ? byKey.get(`${raw.budgetRequestId}::${raw.budgetItemId}`)
        : undefined) ??
      (raw.budgetItemId && (byItemId.get(raw.budgetItemId)?.length ?? 0) === 1
        ? byItemId.get(raw.budgetItemId)![0]
        : undefined);

    if (!opt) {
      return {
        ok: false,
        error:
          "Every indent item must be chosen from your department's Finance-approved budget items (Staff Salaries cannot be indented).",
      };
    }

    if (opt.requestType !== requestType) {
      return {
        ok: false,
        error: `"${opt.title}" (${opt.category}) is a ${opt.requestType === "GOODS" ? "Goods" : "Non-Goods"} budget item and cannot be added to a ${requestType === "GOODS" ? "Goods" : "Non-Goods"} indent.`,
      };
    }

    const qty = Number(raw.quantity) || 0;
    if (qty <= 0) {
      return { ok: false, error: `Quantity for "${opt.title}" must be greater than 0.` };
    }

    const nextTotal = (requestedTotalsByKey.get(opt.key) ?? 0) + qty;
    requestedTotalsByKey.set(opt.key, nextTotal);

    if (nextTotal > opt.remainingQty + 1e-6) {
      return {
        ok: false,
        error: `"${opt.title}" only has ${opt.remainingQty} remaining out of ${opt.approvedQty} approved in the budget (requested ${nextTotal}).`,
      };
    }

    normalized.push({
      id: raw.id,
      description: raw.description.trim() || opt.title,
      quantity: qty,
      estimatedUnitPrice: Number(raw.estimatedUnitPrice) >= 0 ? Number(raw.estimatedUnitPrice) : opt.approvedUnitPrice,
      budgetRequestId: opt.budgetRequestId,
      budgetCategory: opt.category,
      budgetItemId: opt.budgetItemId,
    });
  }

  return { ok: true, items: normalized };
}
