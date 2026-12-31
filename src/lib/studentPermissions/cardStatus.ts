// What a permission card says about a request, as TWO separate answers: does the student have On Duty (Permission), and
// has the proof been accepted (Verification). Pure; the card only draws it. States come from lifecycle.ts.
import { dmy } from "@/lib/utils";
import { lifecycleOf, type LifecycleState, type PermissionView, type Tone } from "./lifecycle";

export interface StatusLine { value: string; detail: string; tone: Tone }
export interface Requirement { title: string; detail: string; status: string; tone: Tone; dueDate?: string; overdue: boolean; daysLeft?: number }
export interface CardStatus {
  state: LifecycleState;
  permission: StatusLine;
  /** null = this request has no proof step after the event. */
  verification: StatusLine | null;
  /** The proof still to be collected or decided; null when nothing is outstanding. */
  requirement: Requirement | null;
}

type Input = Pick<PermissionView, "status"> & {
  payload: Pick<PermissionView["payload"], "proofLater" | "afterProof" | "correction" | "fromDate" | "toDate" | "revokedFrom">;
};

const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
const line = (value: string, detail: string, tone: Tone): StatusLine => ({ value, detail, tone });

/** An approved permission reads by where today falls in its dates. */
function granted(from: string, to: string, today: string): StatusLine {
  if (today < from) return line("On Duty (Granted)", `Starts on ${dmy(from)}.`, "success");
  if (today > to) return line("On Duty (Granted)", `Ended on ${dmy(to)}. The approved periods stay On Duty.`, "success");
  return line("On Duty (Granted)", `Active now, until ${dmy(to)}.`, "success");
}

/** `mine`: the viewer raised the request, so the words speak to them. `waitingFor`: the approver's level, while pending. */
export function cardStatus(r: Input, opts: { today: string; mine: boolean; waitingFor?: string }): CardStatus {
  const p = r.payload;
  const { today, mine } = opts;
  const state = lifecycleOf(r);
  const after = p.afterProof;
  const who = after?.decidedBy?.name ?? "the approver";
  const note = after?.remark ? ` Note: "${after.remark}"` : "";
  const out: CardStatus = { state, permission: granted(p.fromDate, p.toDate, today), verification: null, requirement: null };

  const need = (title: string, detail: string, status: string, tone: Tone): Requirement => {
    const dueDate = after?.dueDate;
    const overdue = !!dueDate && dueDate < today && state !== "PROOF_SUBMITTED";
    return { title, detail, status: overdue ? "Overdue" : status, tone: overdue ? "danger" : tone, dueDate, overdue, ...(dueDate && !overdue ? { daysLeft: days(today, dueDate) } : {}) };
  };

  switch (state) {
    case "PENDING": {
      const waiting = opts.waitingFor ? `Waiting for ${opts.waitingFor} to decide.` : "Waiting for a decision.";
      out.permission = today > p.toDate
        ? line("Not Yet Granted", `The dates have passed (${dmy(p.toDate)}). ${waiting}`, "danger")
        : line("Not Yet Granted", waiting, "warning");
      break;
    }
    case "SENT_BACK":
      out.permission = line("Not Yet Granted", mine ? "Sent back to you. Correct it and resubmit." : "Sent back to the requester for correction.", "warning");
      break;
    case "REJECTED":
      out.permission = line("Not Granted", "The application was rejected.", "danger");
      break;
    case "WITHDRAWN":
      out.permission = line("Withdrawn", "The application was withdrawn.", "neutral");
      break;
    case "REVOKED":
      out.permission = line("Revoked", !p.revokedFrom ? "The permission was revoked."
        : p.revokedFrom.pastAttendance === "REMOVE" ? `Revoked on ${dmy(p.revokedFrom.date)}. On Duty was removed for every date.`
          : `Revoked on ${dmy(p.revokedFrom.date)}. Periods before that stay On Duty.`, "neutral");
      break;
    case "PROOF_PENDING":
      out.verification = line("Post-Event Proof Pending", "Permission is granted. Verification is not complete.", "warning");
      out.requirement = need("Post-Event Proof Required", mine ? "Upload the proof to complete verification." : "The requester has not uploaded the proof yet.", "Pending", "warning");
      break;
    case "PROOF_RETURNED":
      out.verification = line("Proof Returned", `Returned by ${who}.${note}`, "warning");
      out.requirement = need("Corrected Proof Required", mine ? "Upload a new document to complete verification." : "Waiting for the requester to upload a new document.", "Returned", "warning");
      break;
    case "PROOF_SUBMITTED":
      out.verification = line("Proof Under Review", "Uploaded. Waiting for review.", "info");
      out.requirement = need("Proof Awaiting Review", mine ? "Nothing to do now. You can replace the file until it is reviewed." : "Check the submitted proof, then verify, return or reject it.", "Submitted", "info");
      break;
    case "PROOF_VERIFIED":
      out.permission = line("Present", "The approved periods are marked Present.", "success");
      out.verification = line("Verified", `${after?.markedReceived ? "Documents marked received by" : "Verified by"} ${who}.${note}`, "success");
      break;
    case "PROOF_REJECTED":
      out.permission = line("Marked Absent", "The approved periods are marked Absent.", "danger");
      out.verification = line("Proof Rejected", `Rejected by ${who}.${note}`, "danger");
      break;
  }
  return out;
}
