import type { IndentRequest, IndentStatus } from "@/types";

const PRE_PURCHASE_STATUSES = new Set<IndentStatus>([
  "PENDING_PRINCIPAL_VERIFICATION",
  "RETURNED_TO_HOD",
  "PRINCIPAL_REJECTED",
  "PENDING_MANAGEMENT_APPROVAL",
  "MANAGEMENT_REJECTED",
]);

const PRE_FINANCE_GOODS_STATUSES = new Set<IndentStatus>([
  "PENDING_PRINCIPAL_VERIFICATION",
  "RETURNED_TO_HOD",
  "PRINCIPAL_REJECTED",
  "PENDING_MANAGEMENT_APPROVAL",
  "MANAGEMENT_REJECTED",
  "PENDING_PURCHASE_REVIEW",
  "PURCHASE_ACCEPTED",
  "REJECTED_BY_PURCHASE",
]);

/**
 * Enforces role-scoped visibility for Indents:
 * - HOD, PRINCIPAL, VICE_PRINCIPAL, MANAGEMENT, SUPER_ADMIN: full access (HOD scoped to dept elsewhere).
 * - PURCHASE_DEPT: GOODS only, and ONLY once Principal/VP has accepted & forwarded to Purchase
 *   (or if returned to Principal after having already reached Purchase).
 * - FINANCE: only once an indent has reached Finance (GOODS via Purchase quotations, NON_GOODS via Principal).
 */
export function isIndentVisibleToRole(
  req: Pick<IndentRequest, "requestType" | "status" | "history">,
  role: string
): boolean {
  if (role === "PURCHASE_DEPT") {
    if (req.requestType !== "GOODS") return false;
    if (PRE_PURCHASE_STATUSES.has(req.status)) return false;
    if (req.status === "RETURNED_TO_PRINCIPAL") {
      return (req.history ?? []).some((h) => h.action === "PENDING_PURCHASE_REVIEW");
    }
    return true;
  }

  if (role === "FINANCE") {
    if (req.requestType === "GOODS") {
      if (PRE_FINANCE_GOODS_STATUSES.has(req.status)) return false;
      if (req.status === "RETURNED_TO_PRINCIPAL") {
        return (req.history ?? []).some((h) => h.action === "PENDING_FINANCE_REVIEW");
      }
      return true;
    }

    // NON_GOODS
    if (PRE_PURCHASE_STATUSES.has(req.status)) return false;
    if (req.status === "RETURNED_TO_PRINCIPAL") {
      return (req.history ?? []).some((h) => h.action === "PENDING_FINANCE_REVIEW");
    }
    return true;
  }

  return true;
}
