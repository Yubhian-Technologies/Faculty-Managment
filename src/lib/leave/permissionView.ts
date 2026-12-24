// What a permission request means to the person who raised it. Pure (no Firestore), shared by the API and the screens.
import { isPendingPermission, type PermissionRequest, type PermissionRequestStatus } from "@/types/permission";

export type PermissionView = "current" | "history";

export const DECIDED_PERMISSION_STATUSES: PermissionRequestStatus[] = ["APPROVED", "REJECTED", "CANCELLED"];

const APPROVER_LABEL: Record<PermissionRequest["approverStage"], string> = {
  HOD: "HOD",
  PRINCIPAL: "Principal",
  VICE_PRINCIPAL: "Vice Principal",
  MANAGEMENT: "Management",
};

/** The same request sent again: same person, day and times. The reason is not part of it. */
export function permissionKey(uid: string, date: string, fromTime: string, toTime: string): string {
  return `${uid}_${date}_${fromTime}_${toTime}`.replace(/\//g, "-");
}

/** Does an existing request with the same key still stand? A rejected or cancelled one may be raised again. */
export const blocksResubmission = (status: PermissionRequestStatus): boolean => status !== "REJECTED" && status !== "CANCELLED";

export function describePermission(r: Pick<PermissionRequest, "status" | "approverStage" | "approverStages" | "decidedByName">) {
  const approver = (r.approverStages ?? [r.approverStage]).map((s) => APPROVER_LABEL[s] ?? "Approver").join(" or ");
  if (isPendingPermission(r.status)) {
    return { approver, lastAction: "Submitted", nextAction: `${approver} to decide` };
  }
  const by = r.decidedByName ? ` by ${r.decidedByName}` : "";
  const lastAction = r.status === "APPROVED" ? `Approved${by}` : r.status === "REJECTED" ? `Rejected${by}` : "Cancelled by you";
  return { approver, lastAction, nextAction: "None" };
}

/** The statuses a view asks the database for; `status` narrows it, and one outside the view is ignored. */
export function statusesFor(view: PermissionView, status: string | null, pending: PermissionRequestStatus[]): PermissionRequestStatus[] {
  const all = view === "current" ? pending : DECIDED_PERMISSION_STATUSES;
  return status && (all as string[]).includes(status) ? [status as PermissionRequestStatus] : all;
}
