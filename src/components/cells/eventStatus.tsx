import { Badge } from "@/components/ui/badge";
import type { RequestStatus } from "@/lib/approvals/types";
import type { CellEventPayload, CellEventRequest } from "@/lib/cells/types";
import { cn } from "@/lib/utils";

// One place that says how an event's state looks, so the same state is the same badge on every screen of Event Management.
// Colour only ever carries meaning and always comes with a text label (DESIGN.md: tinted -50 background, -200 border, -800 text;
// "info" is the app's own primary).

export type EventPhase = "PENDING" | "UPCOMING" | "ONGOING" | "COMPLETED" | "CLOSED";

/** Where an event is: waiting for approval, upcoming / ongoing / completed once approved, or closed (rejected or withdrawn). */
export function phaseOf(r: Pick<CellEventRequest, "status" | "payload">, nowKey: string): EventPhase {
  if (r.status === "PENDING") return "PENDING";
  if (r.status !== "APPROVED") return "CLOSED";
  return phaseOfPayload(r.payload, nowKey);
}

/** An approved event is upcoming, ongoing or completed by the clock. */
export function phaseOfPayload(p: Pick<CellEventPayload, "startAt" | "endAt">, nowKey: string): EventPhase {
  if (p.endAt < nowKey) return "COMPLETED";
  return p.startAt > nowKey ? "UPCOMING" : "ONGOING";
}

/** The IST wall clock as "YYYY-MM-DDTHH:mm", the shape event times are stored in. */
export const istNow = () => new Date().toLocaleString("sv-SE", { timeZone: "Asia/Kolkata" }).slice(0, 16).replace(" ", "T");

export const TONE = {
  info: "border-primary/20 bg-primary/10 text-primary",
  amber: "border-amber-200 bg-amber-50 text-amber-800",
  green: "border-green-200 bg-green-50 text-green-800",
  red: "border-red-200 bg-red-50 text-red-800",
  muted: "border-border bg-muted text-muted-foreground",
} as const;
export type Tone = keyof typeof TONE;

export const PHASE_LABEL: Record<EventPhase, { text: string; tone: Tone }> = {
  PENDING: { text: "Awaiting Approval", tone: "amber" },
  UPCOMING: { text: "Upcoming", tone: "info" },
  ONGOING: { text: "Ongoing", tone: "amber" },
  COMPLETED: { text: "Completed", tone: "muted" },
  CLOSED: { text: "Closed", tone: "muted" },
};

export const REQUEST_LABEL: Record<RequestStatus, { text: string; tone: Tone }> = {
  PENDING: { text: "Pending", tone: "amber" },
  APPROVED: { text: "Approved", tone: "green" },
  REJECTED: { text: "Rejected", tone: "red" },
  CANCELLED: { text: "Withdrawn", tone: "muted" },
  REVOKED: { text: "Revoked", tone: "muted" },
};

/** A small tinted status label. */
export function Pill({ tone, children, className }: { tone: Tone; children: React.ReactNode; className?: string }) {
  return <Badge variant="outline" className={cn("gap-1 px-2 py-0.5 text-xs font-medium", TONE[tone], className)}>{children}</Badge>;
}

/** A quiet label for the kind or mode of an event (Workshop, Offline). */
export const Tag = ({ children }: { children: React.ReactNode }) => <Badge variant="outline" className="px-2 py-0.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{children}</Badge>;

export const MONTHS_SHORT = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
