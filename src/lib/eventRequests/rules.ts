import { z } from "zod";
import { MAX_PHOTOS, type EventRequest } from "./types";

// Pure rules for an event request: the input shape, who may decide at each stage, and when the plan and the
// report may be submitted. No I/O - the service feeds these with what it loaded, so each rule is unit-tested alone.

const isRealDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const dateKey = z.string().refine(isRealDate, "Use a valid date (YYYY-MM-DD)");
const text = (max: number) => z.string().trim().min(1).max(max);

// What both kinds share; each kind then adds its own fields.
const common = {
  title: text(150),
  startDate: dateKey,
  endDate: dateKey,
  venue: text(200),
  description: text(2000),
  brochureUrl: z.string().trim().max(2000).optional().transform((v) => v || undefined),
  expectedOutcomes: text(1000),
};

export const eventInputSchema = z.discriminatedUnion("eventType", [
  z.object({ ...common, eventType: z.literal("INTERNAL"), targetAudience: text(500), accommodation: z.boolean(), budget: z.number().min(0, "Enter the budget for the event").max(100_000_000) }),
  z.object({ ...common, eventType: z.literal("EXTERNAL"), purpose: text(1000), registrationFee: z.number().min(0).max(10_000_000).optional() }),
]).refine((v) => v.endDate >= v.startDate, { message: "The end date can't be before the start date", path: ["endDate"] });

export type EventInput = z.infer<typeof eventInputSchema>;

export const reportInputSchema = z.object({
  summary: text(3000),
  keyLearnings: text(3000),
  connections: text(2000),
  outcomes: text(2000),
  photos: z.array(z.string().trim().max(2000)).min(1, "Add at least one photograph").max(MAX_PHOTOS, `Add at most ${MAX_PHOTOS} photographs`),
});

export const planInputSchema = z.object({
  entries: z.array(z.object({
    date: dateKey,
    timetableSlotId: text(120),
    substituteFacultyId: text(120),
  })).max(200),
  note: z.string().trim().max(500).optional().transform((v) => v || undefined),
});

/** Where an uploaded brochure or photo lives (see api/upload/event-doc and event-photo): only links to our own uploads are accepted. */
export function isOwnUploadUrl(url: string, collegeId: string): boolean {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.hostname !== "firebasestorage.googleapis.com") return false;
    const object = decodeURIComponent(u.pathname.split("/o/")[1] ?? "");
    return object.startsWith(`external-events/${collegeId}/`) && !object.includes("..");
  } catch { return false; }
}

export interface DecisionFacts {
  stage: string;
  actorUid: string;
  requesterUid: string;
  /** Every role the acting login holds (primary + seats). */
  actorRoles: readonly string[];
  /** For the HOD stage: the actor heads (or manages) the request's department. */
  headsRequestDepartment: boolean;
  /** The actor already approved an earlier stage of this request. */
  alreadyApproved?: boolean;
}

/** Has this login already approved a stage of the request? */
export const hasApproved = (req: Pick<EventRequest, "history">, uid: string) => req.history.some((h) => h.action === "APPROVE" && h.actorUid === uid);

/** Who may decide a request at its current stage. Nobody decides their own, and nobody skips a stage. */
export function canDecideStage(f: DecisionFacts): boolean {
  if (f.actorUid === f.requesterUid) return false;
  // One person approves one stage: a login that holds more than one approving role (an HOD who is also Principal) can't
  // approve the request twice and so stand in for the next level.
  if (f.alreadyApproved) return false;
  switch (f.stage) {
    case "HOD": return f.actorRoles.includes("HOD") && f.headsRequestDepartment;
    case "PRINCIPAL": return f.actorRoles.includes("PRINCIPAL") || f.actorRoles.includes("VICE_PRINCIPAL");
    case "ACCOUNTS":
    case "COLLEGE_OFFICE": return f.actorRoles.includes("ACCOUNTS"); // an older request's last stage is Accounts too
    default: return false;
  }
}

/** Still waiting at the HOD with nobody having acted: the faculty member may then still edit or delete it. */
export function isEditable(req: Pick<EventRequest, "status" | "stageIndex" | "history">): boolean {
  return req.status === "PENDING" && req.stageIndex === 0 && req.history.every((h) => h.action === "SUBMIT");
}

/** Why a work adjustment plan can't be submitted now, or null. `today` is the IST date (YYYY-MM-DD). */
export function planBlockedReason(req: Pick<EventRequest, "status" | "payload">, today: string): string | null {
  if (req.status !== "APPROVED") return "The plan can be added once the request has been fully approved.";
  if (req.payload.endDate < today) return "The event has ended, so a work adjustment plan can no longer be added.";
  return null;
}

/** Why the participation report can't be submitted now, or null. `today` is the IST date (YYYY-MM-DD). */
export function reportBlockedReason(req: Pick<EventRequest, "status" | "payload">, today: string): string | null {
  if (req.status !== "APPROVED") return "The report can be added once the request is approved.";
  if (today <= req.payload.endDate) return "The report can be submitted after the event ends.";
  return null;
}
