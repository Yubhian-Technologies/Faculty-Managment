// Plain wording for the Needs Cover list (client and server). Who may name cover is decided by the server: only an
// approved leave or one waiting for the HOD (PROPOSE_COVERAGE refuses the others), so the rest are view only.

export const COVER_ASSIGNABLE = ["APPROVED", "PENDING_HOD"] as const;

export const COVER_STATUS_LABELS: Record<string, string> = {
  APPROVED: "Approved",
  PENDING_HOD: "Waiting for HOD approval",
  PENDING_ACCEPTANCE: "Waiting for substitutes to accept",
  PENDING_PRINCIPAL: "Waiting for Principal approval",
  PENDING_VICE_PRINCIPAL: "Waiting for Vice Principal approval",
  PENDING_MANAGEMENT: "Waiting for Management approval",
};

export const isCoverAssignable = (status: string): boolean => (COVER_ASSIGNABLE as readonly string[]).includes(status);
