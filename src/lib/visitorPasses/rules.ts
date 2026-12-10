// Visitor passes - pure rules (no I/O; "now" is always passed in, in IST). Server code: server.ts.
import {
  VISITOR_APPLICANT_ROLES, VISITOR_COMING_VIA, VISITOR_OFFICE_ROLES, hasOwnVehicle, type VisitorComingVia,
  type VisitorApplicantRole, type VisitorApprovalStage, type VisitorMovement, type VisitorOfficeRole, type VisitorPass,
  type VisitorPassSettings, type VisitorPassStatus, type PublicVisitorPass,
} from "@/types/visitorPass";

export class VisitorPassError extends Error {
  constructor(message: string, public status = 400, public code = "INVALID") { super(message); }
}

// ---------- settings ----------

export const STAGES: VisitorApprovalStage[] = ["NONE", "HOD", "VICE_PRINCIPAL", "PRINCIPAL"];
export const STAGE_LABEL: Record<VisitorApprovalStage, string> = { NONE: "No Approval", HOD: "HOD or Department Office", VICE_PRINCIPAL: "Vice Principal", PRINCIPAL: "Principal" };
export const APPLICANT_LABEL: Record<VisitorApplicantRole, string> = { PRINCIPAL: "Principal", VICE_PRINCIPAL: "Vice Principal", HOD: "HOD", COLLEGE_OFFICE: "College Office", PANEL_MEMBER: "Faculty" };
/** Who each applicant may be sent to: never to themselves or below them. */
export const ALLOWED_STAGES: Record<VisitorApplicantRole, VisitorApprovalStage[]> = {
  PANEL_MEMBER: ["NONE", "HOD", "VICE_PRINCIPAL", "PRINCIPAL"],
  COLLEGE_OFFICE: ["NONE", "VICE_PRINCIPAL", "PRINCIPAL"],
  HOD: ["NONE", "VICE_PRINCIPAL", "PRINCIPAL"],
  VICE_PRINCIPAL: ["NONE", "PRINCIPAL"],
  PRINCIPAL: ["NONE"],
};
export const DEFAULT_SETTINGS: VisitorPassSettings = {
  routing: { PANEL_MEMBER: "HOD", HOD: "PRINCIPAL", COLLEGE_OFFICE: "PRINCIPAL", VICE_PRINCIPAL: "NONE", PRINCIPAL: "NONE" },
  gates: ["Main Gate"],
  maxDays: 1,
  whatsapp: true,
};

/** Settings as stored (or sent by the College Admin), checked; anything missing takes the default. */
export function cleanSettings(raw: unknown): VisitorPassSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<VisitorPassSettings>;
  const routing = { ...DEFAULT_SETTINGS.routing };
  for (const role of VISITOR_APPLICANT_ROLES) {
    const v = (r.routing as Record<string, unknown> | undefined)?.[role];
    if (v === undefined) continue;
    if (!ALLOWED_STAGES[role].includes(v as VisitorApprovalStage)) throw new VisitorPassError(`Select who approves a ${APPLICANT_LABEL[role]}'s pass.`);
    routing[role] = v as VisitorApprovalStage;
  }
  const gates = Array.isArray(r.gates) ? [...new Set(r.gates.map((g) => String(g).trim()).filter(Boolean))] : DEFAULT_SETTINGS.gates;
  if (!gates.length) throw new VisitorPassError("Enter at least one gate.");
  if (gates.length > 20 || gates.some((g) => g.length > 40)) throw new VisitorPassError("Enter up to 20 gates, each up to 40 characters.");
  const maxDays = r.maxDays === undefined ? DEFAULT_SETTINGS.maxDays : Number(r.maxDays);
  if (!Number.isInteger(maxDays) || maxDays < 1 || maxDays > 7) throw new VisitorPassError("A pass can run for 1 to 7 days.");
  return { routing, gates, maxDays, whatsapp: r.whatsapp === undefined ? DEFAULT_SETTINGS.whatsapp : r.whatsapp === true };
}

/** The applicant role of a login (highest held), or null when they may not apply. */
export function applicantRoleOf(roles: string[]): VisitorApplicantRole | null {
  const held = new Set(roles.map((r) => (r === "COLLEGE_ADMIN" || r === "DIRECTOR" ? "PRINCIPAL" : r === "DEPARTMENT_OFFICE" ? "HOD" : r)));
  return VISITOR_APPLICANT_ROLES.find((r) => held.has(r)) ?? null;
}

// ---------- the pass ----------

const MOBILE = /^[6-9]\d{9}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function normalizeMobile(raw: unknown): string | null {
  let d = String(raw ?? "").replace(/[\s-]/g, "");
  if (d.startsWith("+91")) d = d.slice(3); else if (d.length === 12 && d.startsWith("91")) d = d.slice(2); else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return MOBILE.test(d) ? d : null;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

export interface VisitorInput { name: string; mobile: string; purpose: string; people: number; vehicle: string | null; about: string | null; comingVia: VisitorComingVia }
export interface WindowInput { validFrom: string; validTo: string; fromTime: string; toTime: string }

/** The visitor's details, cleaned; the mobile stored as 10 digits. */
export function cleanVisitor(raw: Record<string, unknown>): VisitorInput {
  const name = String(raw.name ?? "").trim().replace(/\s+/g, " ");
  if (name.length < 2 || name.length > 80) throw new VisitorPassError("Enter the visitor's name.");
  const mobile = normalizeMobile(raw.mobile);
  if (!mobile) throw new VisitorPassError("Enter the visitor's 10-digit mobile number.");
  const purpose = String(raw.purpose ?? "").trim().replace(/\s+/g, " ");
  if (purpose.length < 3 || purpose.length > 300) throw new VisitorPassError("Enter the reason of the visit (3 to 300 characters).");
  // Accompanying visitors (0-49) when given, else the older `people` (the visitor included).
  const people = raw.accompanying !== undefined && raw.accompanying !== ""
    ? Number(raw.accompanying) + 1
    : raw.people === undefined || raw.people === "" ? 1 : Number(raw.people);
  if (!Number.isInteger(people) || people < 1 || people > 50) throw new VisitorPassError("Accompanying visitors must be 0 to 49.");
  const about = String(raw.about ?? "").trim().replace(/\s+/g, " ");
  if (about.length > 300) throw new VisitorPassError("Enter up to 300 characters about the visitor.");
  const comingVia = raw.comingVia === undefined || raw.comingVia === "" ? "WALK" : String(raw.comingVia);
  if (!(VISITOR_COMING_VIA as readonly string[]).includes(comingVia)) throw new VisitorPassError("Select how the visitor is coming.");
  // A vehicle number only for the visitor's own 2- / 4-wheeler.
  const vehicle = hasOwnVehicle(comingVia as VisitorComingVia) || raw.comingVia === undefined
    ? String(raw.vehicle ?? "").trim().toUpperCase().replace(/\s+/g, " ") : "";
  if (vehicle.length > 20) throw new VisitorPassError("Enter a vehicle number of up to 20 characters.");
  return { name, mobile, purpose, people, vehicle: vehicle || null, about: about || null, comingVia: comingVia as VisitorComingVia };
}

/** The visit window: dates today or later (up to 60 days ahead), at most `maxDays` long, from < to. */
export function cleanWindow(raw: Record<string, unknown>, maxDays: number, today: string): WindowInput {
  const validFrom = String(raw.validFrom ?? ""), validTo = String(raw.validTo || raw.validFrom || "");
  const fromTime = String(raw.fromTime ?? ""), toTime = String(raw.toTime ?? "");
  if (!DATE.test(validFrom) || !DATE.test(validTo)) throw new VisitorPassError("Select the visit date.");
  if (!HHMM.test(fromTime) || !HHMM.test(toTime)) throw new VisitorPassError("Select the from and to time.");
  if (validFrom < today) throw new VisitorPassError("The visit date can't be in the past.");
  if (daysBetween(today, validFrom) > 60) throw new VisitorPassError("A pass can be made up to 60 days ahead.");
  if (validTo < validFrom) throw new VisitorPassError("The last date can't be before the first date.");
  if (daysBetween(validFrom, validTo) + 1 > maxDays) throw new VisitorPassError(maxDays === 1 ? "A pass is for one day only." : `A pass can run for at most ${maxDays} days.`);
  if (toTime <= fromTime) throw new VisitorPassError("The to time must be after the from time.");
  return { validFrom, validTo, fromTime, toTime };
}

export function cleanRemark(raw: unknown, required: boolean, what = "a reason"): string | null {
  const t = String(raw ?? "").trim();
  if (!t) { if (required) throw new VisitorPassError(`Enter ${what}.`); return null; }
  if (t.length < 3 || t.length > 300) throw new VisitorPassError(`Enter ${what} of 3 to 300 characters.`);
  return t;
}

export function isOfficeRole(r: unknown): r is VisitorOfficeRole {
  return (VISITOR_OFFICE_ROLES as readonly string[]).includes(String(r));
}

// ---------- time ----------

const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
/** Minutes before the from time the gate may let a visitor in. */
export const EARLY_MINUTES = 30;

export type WindowState = "NOT_YET" | "OPEN" | "EXPIRED";
/** Where `now` (IST date + HH:MM) is against the pass: open on each date in range, fromTime - 30 min .. toTime. */
export function windowState(p: Pick<VisitorPass, "validFrom" | "validTo" | "fromTime" | "toTime">, date: string, time: string): WindowState {
  if (date < p.validFrom) return "NOT_YET";
  if (date > p.validTo) return "EXPIRED";
  const m = minutes(time);
  if (m < minutes(p.fromTime) - EARLY_MINUTES) return "NOT_YET";
  if (m > minutes(p.toTime)) return date === p.validTo ? "EXPIRED" : "NOT_YET";
  return "OPEN";
}

// ---------- approval ----------

export type DecisionAction = "APPROVE" | "REJECT" | "CANCEL" | "REVOKE";
export function nextStatus(status: VisitorPassStatus, movement: VisitorMovement, action: DecisionAction): VisitorPassStatus {
  if (action === "APPROVE" && status === "PENDING") return "APPROVED";
  if (action === "REJECT" && status === "PENDING") return "REJECTED";
  if (action === "CANCEL" && (status === "PENDING" || (status === "APPROVED" && movement === "NONE"))) return "CANCELLED";
  if (action === "REVOKE" && status === "APPROVED" && movement !== "EXITED") return "REVOKED";
  const why: Record<DecisionAction, string> = {
    APPROVE: "This pass is no longer waiting for approval.", REJECT: "This pass is no longer waiting for approval.",
    CANCEL: "This pass can't be cancelled: the visitor has already entered, or it was already closed.",
    REVOKE: "Only an issued pass whose visitor hasn't left can be revoked.",
  };
  throw new VisitorPassError(why[action], 409, "CONFLICT");
}

// ---------- scanning ----------

export type ScanStep = "IN" | "MET" | "OUT";
export type ScanVerdict =
  | "OK" | "NOT_APPROVED" | "REJECTED" | "CANCELLED" | "REVOKED" | "NOT_YET" | "EXPIRED"
  | "ALREADY_INSIDE" | "ALREADY_MET" | "ALREADY_LEFT" | "NOT_INSIDE" | "NOT_HOST";

export const VERDICT_TEXT: Record<Exclude<ScanVerdict, "OK">, string> = {
  NOT_APPROVED: "This pass is still waiting for approval.",
  REJECTED: "This pass was rejected.",
  CANCELLED: "This pass was cancelled.",
  REVOKED: "This pass was revoked.",
  NOT_YET: "This pass is not valid yet.",
  EXPIRED: "This pass has expired.",
  ALREADY_INSIDE: "This visitor is already inside.",
  ALREADY_MET: "This visitor has already met their host.",
  ALREADY_LEFT: "This visitor has already left.",
  NOT_INSIDE: "This visitor hasn't been let in at the gate yet.",
  NOT_HOST: "This visitor is not here to meet you.",
};

/** May this scan go ahead? `asHost` = the scanner is one of the pass's hosts; `onBehalf` = the desk marking MET
 *  for the host (needs a reason, checked by the caller). Exit is allowed whatever the time. */
export function scanVerdict(p: Pick<VisitorPass, "status" | "movement" | "validFrom" | "validTo" | "fromTime" | "toTime">, step: ScanStep, date: string, time: string, opts: { asHost?: boolean; onBehalf?: boolean } = {}): ScanVerdict {
  if (p.status === "PENDING") return "NOT_APPROVED";
  if (p.status === "REJECTED") return "REJECTED";
  if (p.status === "CANCELLED") return "CANCELLED";
  if (p.status === "REVOKED") return step === "OUT" && (p.movement === "ENTERED" || p.movement === "MET") ? "OK" : "REVOKED";
  if (p.movement === "EXITED") return "ALREADY_LEFT";
  if (step === "IN") {
    if (p.movement !== "NONE") return "ALREADY_INSIDE";
    const w = windowState(p, date, time);
    return w === "OPEN" ? "OK" : w;
  }
  if (step === "MET") {
    if (!opts.asHost && !opts.onBehalf) return "NOT_HOST";
    if (p.movement === "NONE") return "NOT_INSIDE";
    if (p.movement === "MET") return "ALREADY_MET";
    return "OK";
  }
  return p.movement === "NONE" ? "NOT_INSIDE" : "OK";
}

/** The visitor's link state (what their phone shows). */
export function publicState(p: Pick<VisitorPass, "status" | "movement" | "validFrom" | "validTo" | "fromTime" | "toTime">, date: string, time: string): PublicVisitorPass["state"] {
  if (p.status !== "APPROVED") return p.status;
  if (p.movement === "EXITED") return "LEFT";
  if (p.movement === "MET") return "MET";
  if (p.movement === "ENTERED") return "INSIDE";
  const w = windowState(p, date, time);
  return w === "OPEN" ? "VALID_NOW" : w;
}

// ---------- codes ----------

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const CODE_LENGTH = 20;
export const CODE_RE = new RegExp(`^[${CODE_ALPHABET}]{${CODE_LENGTH}}$`);
/** A link code from random bytes (crypto, passed in so this stays pure): 20 characters, ~100 bits. */
export function codeFromBytes(bytes: Uint8Array): string {
  if (bytes.length < CODE_LENGTH) throw new Error("need 20 random bytes");
  let out = "";
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}
/** The code inside whatever was scanned / typed: the pass link, the bare code, or a pass number (returned as such). */
export function readScanned(raw: string): { code: string } | { passNumber: string } | null {
  const t = String(raw ?? "").trim();
  const m = t.match(/visitor-pass\/([A-Za-z0-9]{20})/);
  const c = (m?.[1] ?? t).toUpperCase();
  if (CODE_RE.test(c)) return { code: c };
  const n = t.toUpperCase().replace(/\s+/g, "");
  if (/^([A-Z0-9]{1,12}-)?VP-\d{8}-\d{3,4}$/.test(n)) return { passNumber: n };
  return null;
}

/** <COLLEGE CODE>-VP-YYYYMMDD-NNN: the code keeps two colleges of one campus apart at the gate. */
export const formatPassNumber = (date: string, n: number, prefix = "") => `${prefix ? `${prefix}-` : ""}VP-${date.replace(/-/g, "")}-${String(n).padStart(3, "0")}`;

export const hostLabel = (p: Pick<VisitorPass, "host">) => (p.host.kind === "PERSON" ? p.host.name : p.host.label);
