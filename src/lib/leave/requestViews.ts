// Which of a person's leave requests still need attention ("Active") and which are over ("History").
import { evaluateLeaveCertificate } from "./leaveCertificate";
import { evaluateODProof } from "./odProof";
import { PENDING_LEAVE_STATUSES } from "./expiry";
import { leaveDateKey } from "./leaveDayParts";
import type { LeaveRequest } from "@/types/leave";

/** Waiting for a decision, approved and not over yet, or still owing a proof / required certificate. */
export function isActiveLeave(r: LeaveRequest, todayISO: string): boolean {
  if ((PENDING_LEAVE_STATUSES as readonly string[]).includes(r.status)) return true;
  if (r.status !== "APPROVED" || r.isLateAttendancePenalty) return false;
  if ((leaveDateKey(r.toDate) ?? "") >= todayISO) return true;
  const proof = evaluateODProof(r);
  if (proof.canUpload && !proof.awaitingVerification) return true;
  const certificate = evaluateLeaveCertificate(r);
  return certificate.required && certificate.canUpload && !certificate.awaitingVerification;
}
