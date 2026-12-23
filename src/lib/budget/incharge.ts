import type { BudgetRequest, BudgetRequestStatus } from "@/types";

// Budget In-charge: a faculty member the HOD names to ENTER the department's budget for ONE budget request.
// The in-charge fills and edits the items (save draft); only the HOD submits it to the Principal.
// One rule set, shared by the API routes and the pages, so they cannot drift apart.

// The two stages in which a department is still preparing its budget (same stages the HOD can edit in).
const PREPARING: ReadonlySet<BudgetRequestStatus> = new Set(["PENDING_SUBMISSION", "RETURNED_TO_HOD"]);

type InchargeFields = Pick<BudgetRequest, "status" | "budgetInchargeUid" | "isEmergency">;

/** The department is still preparing this budget (nothing has gone up to the Principal, or it came back). */
export function isBudgetBeingPrepared(req: Pick<BudgetRequest, "status" | "isEmergency">): boolean {
  return !req.isEmergency && PREPARING.has(req.status);
}

/** This login is the budget in-charge named on the request. */
export function isBudgetIncharge(req: Pick<BudgetRequest, "budgetInchargeUid">, uid: string): boolean {
  return !!uid && req.budgetInchargeUid === uid;
}

/** The in-charge may enter / edit / remove items now (never after the HOD has submitted it). */
export function canInchargeEdit(req: InchargeFields, uid: string): boolean {
  return isBudgetIncharge(req, uid) && isBudgetBeingPrepared(req);
}

/** The HOD may name, change or clear the in-charge now. */
export function canAssignIncharge(req: Pick<BudgetRequest, "status" | "isEmergency">): boolean {
  return isBudgetBeingPrepared(req);
}

/** Groups kept in a saved draft: a group with no named items is dropped; an empty draft is allowed. */
export function cleanDraftGroups<T extends { items?: { title?: string }[] }>(groups: unknown): T[] {
  if (!Array.isArray(groups)) return [];
  return (groups as T[])
    .map((g) => ({ ...g, items: (g.items ?? []).filter((i) => (i.title ?? "").trim()) }))
    .filter((g) => g.items.length > 0);
}
