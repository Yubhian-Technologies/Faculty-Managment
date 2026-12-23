import type { RequestAction } from "./api";

// What each action says in its confirm dialog: title, button, the success toast, the note label and an optional warning.
export interface ActionCopy { title: string; confirm: string; done: string; remarkLabel: string; warning?: string }

export const ACTION_COPY: Record<RequestAction, ActionCopy> = {
  APPROVE: {
    title: "Approve this request?",
    confirm: "Approve",
    done: "Approved",
    remarkLabel: "Note (optional)",
  },
  REJECT: {
    title: "Reject this request?",
    confirm: "Reject",
    done: "Rejected",
    remarkLabel: "Reason (required)",
    warning: "The requester will be notified with your reason.",
  },
  CANCEL: {
    title: "Withdraw this request?",
    confirm: "Withdraw",
    done: "Request withdrawn",
    remarkLabel: "Note (optional)",
    warning: "If this is not your own request, the student is told it was withdrawn and why.",
  },
  REVOKE: {
    title: "Revoke this approval?",
    confirm: "Revoke",
    done: "Approval revoked",
    remarkLabel: "Reason (optional)",
    warning:
      "Later days and periods are always given back.",
  },
  RETRY: {
    title: "Retry the attendance update?",
    confirm: "Retry",
    done: "Attendance updated",
    remarkLabel: "",
  },
  SUBMIT_PROOF: {
    title: "Upload post-event proof",
    confirm: "Submit Proof",
    done: "Proof submitted for review",
    remarkLabel: "",
    warning: "Upload your certificate or participation proof (PDF, PNG, or JPEG).",
  },
  VERIFY_PROOF: {
    title: "Verify proof & mark Present?",
    confirm: "Verify & Mark Present",
    done: "Proof verified — attendance marked Present",
    remarkLabel: "Note (optional)",
    warning: "Covered periods will be marked Present (counting toward attendance percentage).",
  },
  RETURN_PROOF: {
    title: "Return proof to student?",
    confirm: "Return Proof",
    done: "Proof returned for re-upload",
    remarkLabel: "Reason (required)",
    warning: "The student will be asked to upload the correct document. Attendance stays On Duty.",
  },
  REJECT_PROOF: {
    title: "Reject proof & mark Absent?",
    confirm: "Reject & Mark Absent",
    done: "Proof rejected — attendance marked Absent",
    remarkLabel: "Reason (required)",
    warning: "Removes On Duty permission and marks covered periods Absent.",
  },
  EDIT: {
    title: "Edit this request",
    confirm: "Save Changes",
    done: "Request updated",
    remarkLabel: "Reason for the change (optional)",
    warning: "The requester is told, and the change is recorded with the values before and after.",
  },
  RETURN_FOR_CORRECTION: {
    title: "Send back for correction?",
    confirm: "Send Back",
    done: "Request sent back",
    remarkLabel: "What needs to be corrected (required)",
    warning: "Nobody can decide the request until the requester resubmits it.",
  },
  RESUBMIT: {
    title: "Correct and resubmit",
    confirm: "Resubmit",
    done: "Request resubmitted",
    remarkLabel: "Note (optional)",
  },
  ADD_DOCUMENTS: {
    title: "Add documents",
    confirm: "Add Documents",
    done: "Documents added",
    remarkLabel: "",
    warning: "Documents are added to the request; earlier ones are kept (PDF, PNG, or JPEG).",
  },
  MARK_DOCS_RECEIVED: {
    title: "Mark documents as received?",
    confirm: "Mark Received & Present",
    done: "Documents marked received — attendance marked Present",
    remarkLabel: "Note (optional)",
    warning: "Closes proof collection without an upload and marks covered periods Present.",
  },
};
