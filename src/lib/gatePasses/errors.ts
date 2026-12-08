export type GatePassErrorCode = "INVALID" | "NOT_ELIGIBLE" | "NO_APPROVER" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "EXPIRED";

const STATUS: Record<GatePassErrorCode, number> = {
  INVALID: 400, NOT_ELIGIBLE: 400, NO_APPROVER: 400, FORBIDDEN: 403, NOT_FOUND: 404, CONFLICT: 409, EXPIRED: 409,
};

/** The one error this module throws; http.ts is the only place that turns it into a response. */
export class GatePassError extends Error {
  readonly status: number;
  constructor(public readonly code: GatePassErrorCode, message: string) {
    super(message);
    this.name = "GatePassError";
    this.status = STATUS[code];
  }
}
