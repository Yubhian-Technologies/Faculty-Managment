import { dmy } from "@/lib/utils";

// The change trail in words: the stored field names and values, said the way the form says them. Pure.

const ACTIONS: Record<string, string> = {
  EDITED: "Edited", RETURNED: "Sent Back", RESUBMITTED: "Resubmitted", DOCUMENTS_ADDED: "Documents Added", REVOKED: "Revoked",
  HIERARCHY_CHANGED: "Approval Route Changed", PROOF_SUBMITTED: "Proof Submitted", PROOF_VERIFIED: "Proof Verified",
  PROOF_RETURNED: "Proof Returned", PROOF_REJECTED: "Proof Rejected",
};

const FIELDS: Record<string, string> = {
  title: "Title", description: "Reason", venue: "Place", otherCategory: "Permission Type", eventLocation: "Event Location",
  guideName: "Faculty Guide", fromDate: "From", toDate: "To", periods: "Periods", periodsByDate: "Periods per Day",
  coverageDates: "Class Days", proof: "Documents", pastAttendance: "Attendance Already Recorded",
};

const WORDS: Record<string, string> = { INTERNAL: "Internal", EXTERNAL: "External", KEEP: "Kept", REMOVE: "Removed", ALL: "All periods" };

export const auditActionText = (action: string) => ACTIONS[action] ?? action.toLowerCase().replace(/_/g, " ");
export const auditFieldText = (field: string) => FIELDS[field] ?? field;

const periodList = (p: unknown) => (Array.isArray(p) ? p.join(", ") : p === "ALL" ? "all" : String(p));

export function auditValueText(field: string, value: unknown): string {
  if (value === null || value === undefined || value === "") return "None";
  if (field === "coverageDates" && Array.isArray(value)) return `${value.length} day${value.length === 1 ? "" : "s"}`;
  if (field === "proof" && Array.isArray(value)) return value.map((f) => (f as { name?: string }).name ?? "file").join(", ") || "None";
  if (field === "periods") return Array.isArray(value) ? value.join(", ") : WORDS[String(value)] ?? String(value);
  if (field === "periodsByDate" && typeof value === "object") return Object.entries(value as Record<string, unknown>).map(([d, p]) => `${dmy(d)}: ${periodList(p)}`).join("; ");
  if (typeof value === "string") return WORDS[value] ?? dmy(value);
  return "Changed";
}
