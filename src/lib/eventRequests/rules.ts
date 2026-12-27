import { z } from "zod";
import { receiptShape, travelBillInputSchema } from "./travelBill";
import { MAX_PHOTOS,type EventRequest, type EventRequestStage } from "./types";

// Pure rules for an event request: the input shape, who may decide at each stage, and when the
// report may be submitted. No I/O - the service feeds these with what it loaded, so each rule is unit-tested alone.

const isRealDate = (s: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};
const dateKey = z.string().refine(isRealDate, "Use a valid date (YYYY-MM-DD)");
const text = (max: number) => z.string().trim().min(1).max(max);

const optionalText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || undefined);
const wholeNumber = z.number().int("Enter a whole number").min(0).max(1_000_000);

// The profile's Professional Development entry (see EventTraining). Same choices as the faculty profile form.
const trainingSchema = z.object({
  type: z.enum(["FDP", "WORKSHOP", "MOOC", "CERTIFICATION", "SKILL_DEVELOPMENT", "SEMINAR", "WEBINAR", "GUEST_LECTURE", "ALUMNI_TALK", "PLACEMENT_TRAINING", "ERP", "OFFICE_AUTOMATION", "OTHER"], { message: "Choose the type of program" }),
  pleaseSpecifyType: optionalText(100),
  participatedOrConducted: z.enum(["PARTICIPATED", "CONDUCTED"]).optional(),
  certificationType: z.enum(["INDUSTRY", "VEDIC"]).optional(),
  numberOfWeeks: z.number().min(0).max(520).optional(),
  modeOfTheProgram: z.enum(["ONLINE", "OFFLINE", "HYBRID"], { message: "Choose the mode of the program" }),
  beneficiaries: z.enum(["STUDENTS", "FACULTY"]).optional(),
  totalCount: wholeNumber.optional(),
  internalCount: wholeNumber.optional(),
  externalCount: wholeNumber.optional(),
  beneficiaryDepartments: z.array(z.object({
    courseId: text(120), courseName: text(200), departmentId: text(120), department: text(200), year: z.number().int().min(1).max(10),
    sections: z.array(z.object({ sectionId: text(120), sectionName: text(120), count: wholeNumber })).max(60),
  })).max(60).optional(),
  coConductingFaculty: z.array(z.object({ order: z.number().int().min(2).max(100), facultyId: text(120), name: text(200), department: z.string().trim().max(200) })).max(50).optional(),
  remark: optionalText(2000),
  otherDetails: optionalText(3000),
  numberOfResourcePersons: wholeNumber.optional(),
  resourcePersonsDetails: z.array(z.string().trim().max(300)).max(100).optional(),
}).superRefine((t, ctx) => {
  const need = (ok: boolean, message: string, path: string) => { if (!ok) ctx.addIssue({ code: "custom", message, path: [path] }); };
  need(t.type !== "OTHER" || !!t.pleaseSpecifyType, "Specify the type of program", "pleaseSpecifyType");
  // Every type has a role except NPTEL/MOOCs and certifications; Placement Training and Alumni Talks are always Conducted.
  need(["MOOC", "CERTIFICATION", "PLACEMENT_TRAINING", "ALUMNI_TALK"].includes(t.type) || !!t.participatedOrConducted, "Choose Participated or Conducted", "participatedOrConducted");
  need(t.type !== "CERTIFICATION" || !!t.certificationType, "Choose the certification type", "certificationType");
  need((t.type !== "MOOC" && t.type !== "CERTIFICATION") || t.numberOfWeeks !== undefined, "Enter the number of weeks", "numberOfWeeks");
});


// What an event request holds: the profile's Professional Development entry (trainingSchema) plus the dates, place and
// National / International it needs for approval. Internal = the faculty member runs it, External = they attend it.
const requestShape = {
  title: text(150),
  startDate: dateKey,
  endDate: dateKey,
  venue: text(200),
  brochureUrl: z.string().trim().max(2000).optional().transform((v) => v || undefined),
  eventScope: z.enum(["NATIONAL", "INTERNATIONAL"], { message: "Choose National or International" }),
  training: trainingSchema,
  /** Whether the event is added to the faculty profile once its closure is verified. Missing = yes. */
  addToProfile: z.boolean().optional(),
  /** Does the event need a budget? Missing = Internal yes (it always had one), External no. */
  budgetNeeded: z.boolean().optional(),
  /** External events: the estimated budget, in rupees. (An Internal event's is the total of its items.) */
  estimatedBudget: z.number().positive("Enter the estimated budget").max(100_000_000).optional(),
  /** The Sundry / Salary Advance Requisition: only when a budget is needed in advance. */
  advance: z.object({ amount: z.number().positive("Enter the advance required").max(100_000_000), purpose: text(500) }).optional(),
};

export const eventInputSchema = z.discriminatedUnion("eventType", [
  z.object({
    ...requestShape, eventType: z.literal("INTERNAL"),
    budgetItems: z.array(z.object({ particulars: text(300), amount: z.number().min(0).max(100_000_000) })).max(50).optional(),
  }),
  z.object({ ...requestShape, eventType: z.literal("EXTERNAL") }),
])
  .refine((v) => v.endDate >= v.startDate, { message: "The end date can't be before the start date", path: ["endDate"] })
  .superRefine((v, ctx) => {
    const issue = (message: string, path: string) => ctx.addIssue({ code: "custom", message, path: [path] });
    const total = estimatedTotal(v);
    if (!budgetIsNeeded(v)) { if (v.advance) issue("An advance needs a budget", "advance"); return; }
    if (v.eventType === "INTERNAL" && !v.budgetItems?.length) issue("Add at least one budget item", "budgetItems");
    if (v.eventType === "EXTERNAL" && !v.estimatedBudget) issue("Enter the estimated budget", "estimatedBudget");
    if (v.advance && total !== undefined && v.advance.amount > total) issue("The advance can't be more than the estimated budget", "advance");
  });

type BudgetFields = { eventType: EventInput["eventType"]; budgetNeeded?: boolean; budgetItems?: { amount: number }[]; estimatedBudget?: number };

/** Older requests have no answer: an Internal event always carried a budget, an External one never did. */
export const budgetIsNeeded = (v: Pick<BudgetFields, "eventType" | "budgetNeeded">) => v.budgetNeeded ?? v.eventType === "INTERNAL";

/** The estimated budget in rupees: the items' total (Internal) or the amount entered (External). */
export const estimatedTotal = (v: BudgetFields): number | undefined =>
  v.eventType === "INTERNAL" ? (v.budgetItems?.length ? v.budgetItems.reduce((n, b) => n + b.amount, 0) : undefined) : v.estimatedBudget;

export type EventInput = z.infer<typeof eventInputSchema>;

export const reportInputSchema = z.object({
  summary: text(3000),
  keyLearnings: text(3000),
  connections: text(2000),
  outcomes: text(2000),
  photos: z.array(z.string().trim().max(2000)).min(1, "Add at least one photograph").max(MAX_PHOTOS, `Add at most ${MAX_PHOTOS} photographs`),
});

export const closureInputSchema = z.object({
  certificateUrl: text(2000),
  outcomes: text(3000),
  travelAllowance: z.number().min(0).max(10_000_000).optional(),
  dailyAllowance: z.number().min(0).max(10_000_000).optional(),
  bills: z.array(z.object({ particulars: text(300), amount: z.number().min(0).max(100_000_000), proofUrl: z.string().trim().max(2000).optional(), receipt: receiptShape.optional() }).superRefine((b, ctx) => {
    if (!b.proofUrl && !b.receipt) ctx.addIssue({ code: "custom", message: "Upload the bill image or fill the receipt", path: ["proofUrl"] });
    if (b.receipt && Math.abs(b.receipt.amount - b.amount) >= 0.005) ctx.addIssue({ code: "custom", message: "The receipt amount must match the bill amount", path: ["receipt"] });
  })).max(50).optional(),
  /** External: the Travelling Expenses Bill. */
  travelBill: travelBillInputSchema.optional(),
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
  /** Optional: refuse a login that already approved an earlier stage (not used: one login with several roles may decide each stage). */
  alreadyApproved?: boolean;
}

/** The events of the current round of approvals: everything after the latest SUBMIT (a Re-Request starts a new round). */
const currentRound = (history: EventRequest["history"]) => history.slice(history.map((h) => h.action).lastIndexOf("SUBMIT") + 1);

/**
 * The approval route of an event request, following Settings > Leave Approval Routing for the requester's role: the tier
 * the college routes their leave to is where the request starts (HOD, or the Principal / Vice Principal), then it goes up
 * the same way as before and Accounts always decides last. A role whose leave goes to Management (the Principal) starts at
 * Management, as their leave does.
 */
export function eventChainFor(stage: "HOD" | "PRINCIPAL" | "VICE_PRINCIPAL" | "MANAGEMENT"): EventRequestStage[] {
  return stage === "HOD" ? ["HOD", "PRINCIPAL", "ACCOUNTS"] : stage === "MANAGEMENT" ? ["MANAGEMENT", "ACCOUNTS"] : ["PRINCIPAL", "ACCOUNTS"];
}

/** Has this login already approved a stage of the request, in the current round? (An earlier round doesn't count.) */
export const hasApproved = (req: Pick<EventRequest, "history">, uid: string) => currentRound(req.history).some((h) => h.action === "APPROVE" && h.actorUid === uid);

/** Who may decide a request at its current stage. Nobody decides their own, and nobody skips a stage. */
export function canDecideStage(f: DecisionFacts): boolean {
  if (f.actorUid === f.requesterUid) return false;
  // One person approves one stage: a login that holds more than one approving role (an HOD who is also Principal) can't
  // approve the request twice and so stand in for the next level.
  if (f.alreadyApproved) return false;
  switch (f.stage) {
    case "HOD": return f.actorRoles.includes("HOD") && f.headsRequestDepartment;
    case "PRINCIPAL": return f.actorRoles.includes("PRINCIPAL") || f.actorRoles.includes("VICE_PRINCIPAL");
    case "MANAGEMENT": return f.actorRoles.includes("MANAGEMENT");
    case "ACCOUNTS":
    case "COLLEGE_OFFICE": return f.actorRoles.includes("ACCOUNTS"); // an older request's last stage is Accounts too
    default: return false;
  }
}

/** Still waiting at the HOD with nobody having acted this round: the faculty member may then still edit it in place. */
export function isEditable(req: Pick<EventRequest, "status" | "stageIndex" | "history">): boolean {
  return req.status === "PENDING" && req.stageIndex === 0 && currentRound(req.history).length === 0;
}

/** Fully approved and not yet closed: the requester may still change it. Saving it is a Re-Request. Closure is the final step. */
export const isReRequestable = (req: Pick<EventRequest, "status" | "payload">): boolean => req.status === "APPROVED" && !req.payload.closure;

/** The requester may delete their own request at any stage, except once Accounts has verified its closure; it disappears from every dashboard. */
export const isDeletable = (req?: Pick<EventRequest, "payload">): boolean => req?.payload?.closure?.status !== "VERIFIED";


/** Earliest allowed startDate when raising a new event request: at least one day after `today` (IST YYYY-MM-DD). */
export function minEventStartDate(today: string): string {
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** Why a new event request can't be raised for `startDate` on `today` (IST YYYY-MM-DD), or null. */
export function startDateBlockedReason(startDate: string, today: string): string | null {
  if (startDate <= today) return "Event requests must be raised at least one day before the event date.";
  return null;
}

/** Why the event can't be closed now, or null: only an approved request, after its last day. `today` is the IST date (YYYY-MM-DD). */
export function closureBlockedReason(req: Pick<EventRequest, "status" | "payload">, today: string): string | null {
  if (req.payload.closure && req.payload.closure.status !== "RETURNED") return "This event is already closed.";
  if (req.status !== "APPROVED") return "The event can be closed once the request is approved.";
  if (today <= req.payload.endDate) return "The event can be closed after it ends.";
  return null;
}

/** Why the participation report can't be submitted now, or null. `today` is the IST date (YYYY-MM-DD). */
export function reportBlockedReason(req: Pick<EventRequest, "status" | "payload">, today: string): string | null {
  if (req.status !== "APPROVED") return "The report can be added once the request is approved.";
  if (today <= req.payload.endDate) return "The report can be submitted after the event ends.";
  return null;
}
