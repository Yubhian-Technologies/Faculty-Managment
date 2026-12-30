// Visitor passes - Firestore side (pure rules: rules.ts). Every write that moves a pass runs in a transaction and
// re-checks the rule there; notifications, audit and WhatsApp run after the commit and never undo it.
//   colleges/{c}/visitorPasses/{id}            the pass (types/visitorPass.ts) - every pass belongs to one college
//   colleges/{c}/visitorPassCounters/{YYYYMMDD} {count} - <COLLEGE CODE>-VP-YYYYMMDD-NNN, given in the issuing transaction
//   visitorPassCodes/{code}                     {collegeId, passId} - the visitor's link / QR (top level, like
//                                               certificateVerifications, so the public page needs no college id)
//   colleges/{c}/settings/visitorPass           the College Admin's routing and WhatsApp on / off
//   locations/{l}/settings/visitorPass          the location Administration's gates and longest pass (the campus)
// The gate desk (VISITOR_PASS_ADMIN) is a LOCATION login: it works on every college of its location.
import { randomBytes } from "crypto";
import type { DocumentReference, Firestore, Transaction } from "firebase-admin/firestore";
import { istDateKey, istTimeHHMM } from "@/lib/attendance/istTime";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { batchNotify, getDepartmentHeadUids } from "@/lib/notify";
import { collegeReceiptCode } from "@/lib/payments/settle";
import { findUsersByRoles } from "@/lib/roles/findUsersByRoles";
import { ROLE_LABELS, type UserRole } from "@/types/core";
import type { VisitorHost, VisitorPass, VisitorPassSettings, VisitorApprovalStage, VisitorScan } from "@/types/visitorPass";
import {
  applicantRoleOf, cleanRemark, cleanSettings, cleanVisitor, cleanWindow, codeFromBytes, daysBetween, formatPassNumber,
  hostLabel, isOfficeRole, nextStatus, readScanned, scanVerdict, VERDICT_TEXT, VisitorPassError,
  type DecisionAction, type ScanStep, type ScanVerdict,
} from "./rules";
import { sendPassWhatsapp } from "./whatsapp";
import { isNonStaffRole } from "@/lib/roles/removedRoles";

type Db = Firestore;
const college = (db: Db, c: string) => db.collection("colleges").doc(c);
export const passesCol = (db: Db, c: string) => college(db, c).collection("visitorPasses");
export const codesCol = (db: Db) => db.collection("visitorPassCodes");
export const settingsRef = (db: Db, c: string) => college(db, c).collection("settings").doc("visitorPass");
export const locationSettingsRef = (db: Db, l: string) => db.collection("locations").doc(l).collection("settings").doc("visitorPass");

// ---------- who is acting ----------

export interface DeskCollege { id: string; name: string; code: string }
/** A staff login has its college; a gate desk has its location and that location's colleges (`deskColleges`). */
export interface Actor { uid: string; name: string; roles: string[]; department: string | null; collegeId: string; locationId?: string | null; deskColleges?: DeskCollege[] }
interface SessionLike { uid: string; role: string; realRole?: string; roles?: string[]; collegeId?: string; locationId?: string }

const collegesCache = new Map<string, { at: number; v: DeskCollege[] }>();
/** The colleges of a location (name + code for pass numbers), cached 5 minutes. */
export async function locationColleges(db: Db, locationId: string): Promise<DeskCollege[]> {
  const hit = collegesCache.get(locationId);
  if (hit && Date.now() - hit.at < 300_000) return hit.v;
  const snap = await db.collection("colleges").where("locationId", "==", locationId).get();
  const v = snap.docs.map((d) => { const x = d.data() as { name?: string; code?: string }; return { id: d.id, name: x.name ?? d.id, code: collegeReceiptCode(x) }; }).sort((a, b) => a.name.localeCompare(b.name));
  collegesCache.set(locationId, { at: Date.now(), v });
  return v;
}

export async function actorOf(db: Db, s: SessionLike): Promise<Actor> {
  const roles = [...new Set([s.role, s.realRole, ...(s.roles ?? [])].filter((r): r is string => !!r))];
  if (roles.includes("VISITOR_PASS_ADMIN") && s.locationId) {
    const u = (await db.collection("locations").doc(s.locationId).collection("locationUsers").doc(s.uid).get()).data() as { name?: string } | undefined;
    return { uid: s.uid, name: u?.name ?? "", roles, department: null, collegeId: "", locationId: s.locationId, deskColleges: await locationColleges(db, s.locationId) };
  }
  const c = s.collegeId ?? "";
  const u = c ? (await college(db, c).collection("users").doc(s.uid).get()).data() as { name?: string; department?: string } | undefined : undefined;
  return { uid: s.uid, name: u?.name ?? "", roles, department: u?.department ?? null, collegeId: c, locationId: s.locationId ?? null };
}
export const isDesk = (a: Actor) => a.roles.includes("VISITOR_PASS_ADMIN") && !!a.deskColleges;
export const isLeadership = (a: Actor) => a.roles.some((r) => r === "PRINCIPAL" || r === "VICE_PRINCIPAL" || r === "COLLEGE_ADMIN" || r === "DIRECTOR");
/** The colleges this actor works on: the desk's location's, else their own. */
export const collegesOf = (a: Actor): string[] => (a.deskColleges ? a.deskColleges.map((c) => c.id) : a.collegeId ? [a.collegeId] : []);
/** Staff-only actions (apply, decide, host lists) need a college login. */
export function ownCollege(a: Actor): string {
  if (!a.collegeId) throw new VisitorPassError("This is for college staff. The gate desk scans passes and lets in walk-ins.", 403, "FORBIDDEN");
  return a.collegeId;
}

// ---------- settings ----------

const settingsCache = new Map<string, { at: number; v: VisitorPassSettings & { locationId: string | null } }>();
/** A college's settings: its own routing / WhatsApp switch + its location's gates and longest pass. */
export async function loadSettings(db: Db, c: string): Promise<VisitorPassSettings & { locationId: string | null }> {
  const hit = settingsCache.get(c);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const [own, col] = await Promise.all([settingsRef(db, c).get(), college(db, c).get()]);
  const locationId = ((col.data() as { locationId?: string } | undefined)?.locationId) ?? null;
  const loc = locationId ? (await locationSettingsRef(db, locationId).get()).data() : undefined;
  const raw = own.data() ?? {};
  let v: VisitorPassSettings;
  try { v = cleanSettings({ routing: raw.routing, whatsapp: raw.whatsapp, gates: loc?.gates, maxDays: loc?.maxDays }); } catch { v = cleanSettings({}); }
  const out = { ...v, updatedAt: raw.updatedAt, updatedByName: raw.updatedByName, locationId };
  settingsCache.set(c, { at: Date.now(), v: out });
  return out;
}
/** College Admin: the routing and WhatsApp switch only (gates are the location's). */
export async function saveSettings(db: Db, c: string, actor: Actor, raw: unknown): Promise<VisitorPassSettings> {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const v = cleanSettings({ routing: r.routing, whatsapp: r.whatsapp });
  const before = await loadSettings(db, c);
  const now = new Date().toISOString();
  await settingsRef(db, c).set({ routing: v.routing, whatsapp: v.whatsapp, updatedAt: now, updatedBy: actor.uid, updatedByName: actor.name }, { merge: false });
  settingsCache.delete(c);
  await writeAuditLogSafe(db, c, { action: "VISITOR_PASS_SETTINGS_CHANGED", performedBy: actor.uid, performedByName: actor.name, details: { before: { routing: before.routing, whatsapp: before.whatsapp }, after: { routing: v.routing, whatsapp: v.whatsapp } } });
  return { ...(await loadSettings(db, c)), updatedAt: now, updatedByName: actor.name };
}

export interface LocationVisitorSettings { gates: string[]; maxDays: number; updatedAt?: string; updatedByName?: string }
export async function loadLocationSettings(db: Db, l: string): Promise<LocationVisitorSettings> {
  const raw = (await locationSettingsRef(db, l).get()).data();
  let v: { gates: string[]; maxDays: number };
  try { v = cleanSettings({ gates: raw?.gates, maxDays: raw?.maxDays }); } catch { v = cleanSettings({}); }
  return { gates: v.gates, maxDays: v.maxDays, updatedAt: raw?.updatedAt, updatedByName: raw?.updatedByName };
}
/** Location Administration: the campus gates and the longest a pass may run, for every college of the location. */
export async function saveLocationSettings(db: Db, l: string, by: { uid: string; name: string }, raw: unknown): Promise<LocationVisitorSettings> {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const v = cleanSettings({ gates: r.gates, maxDays: r.maxDays });
  const now = new Date().toISOString();
  await locationSettingsRef(db, l).set({ gates: v.gates, maxDays: v.maxDays, updatedAt: now, updatedBy: by.uid, updatedByName: by.name });
  for (const c of await locationColleges(db, l)) settingsCache.delete(c.id);
  return { gates: v.gates, maxDays: v.maxDays, updatedAt: now, updatedByName: by.name };
}

// ---------- people ----------

/** Who approves at `stage` for this applicant (never the applicant). An HOD stage with nobody falls back to the
 *  Principal, as leave does; a Principal stage with nobody is refused. */
export async function resolveApprovers(db: Db, c: string, stage: VisitorApprovalStage, applicant: { uid: string; department: string | null }): Promise<{ stage: VisitorApprovalStage; uids: string[] }> {
  if (stage === "NONE") return { stage, uids: [] };
  const others = (uids: string[]) => [...new Set(uids)].filter((u) => u !== applicant.uid);
  if (stage === "HOD") {
    const uids = others(applicant.department ? await getDepartmentHeadUids(db, c, applicant.department) : []);
    if (uids.length) return { stage, uids };
    return resolveApprovers(db, c, "PRINCIPAL", applicant);
  }
  if (stage === "VICE_PRINCIPAL") {
    const uids = others((await findUsersByRoles(db, c, ["VICE_PRINCIPAL"], { exact: true })).map((d) => d.id));
    if (uids.length) return { stage, uids };
    return resolveApprovers(db, c, "PRINCIPAL", applicant);
  }
  const uids = others((await findUsersByRoles(db, c, ["PRINCIPAL"])).map((d) => d.id));
  if (!uids.length) throw new VisitorPassError("There is nobody to approve this pass. Contact the College Admin.", 409, "NO_APPROVER");
  return { stage: "PRINCIPAL", uids };
}

/** Everyone who receives a visitor sent to `host` right now. */
export async function hostUidsOf(db: Db, c: string, host: VisitorHost): Promise<string[]> {
  if (host.kind === "PERSON") return [host.uid];
  if (host.role === "HOD") return getDepartmentHeadUids(db, c, host.department ?? undefined);
  return (await findUsersByRoles(db, c, [host.role])).map((d) => d.id);
}

/** A host as sent by a form: a staff member by uid, or an office (role, and the department for an HOD). */
export async function readHost(db: Db, c: string, raw: unknown): Promise<VisitorHost> {
  const h = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (h.kind === "OFFICE") {
    if (!isOfficeRole(h.role)) throw new VisitorPassError("Select where the visitor is going.");
    const department = h.role === "HOD" ? String(h.department ?? "").trim() : null;
    if (h.role === "HOD" && !department) throw new VisitorPassError("Select the department.");
    const label = h.role === "HOD" ? `HOD - ${department}` : ROLE_LABELS[h.role as UserRole] ?? String(h.role);
    return { kind: "OFFICE", role: h.role, department, label };
  }
  const uid = String(h.uid ?? "");
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(uid)) throw new VisitorPassError("Select the person the visitor is meeting.");
  const u = (await college(db, c).collection("users").doc(uid).get()).data() as { name?: string; department?: string; isActive?: boolean; role?: string } | undefined;
  if (!u || u.isActive === false || isNonStaffRole(u.role)) throw new VisitorPassError("Select the person the visitor is meeting.");
  return { kind: "PERSON", uid, name: u.name ?? "", department: u.department ?? null };
}

// ---------- issuing ----------

const datesOf = (from: string, to: string) => Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => new Date(Date.parse(`${from}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10));

/** Gives the pass its number and link code inside the caller's transaction (reads first, then writes). */
async function issueReads(tx: Transaction, db: Db, c: string, date: string) {
  const counter = college(db, c).collection("visitorPassCounters").doc(date.replace(/-/g, ""));
  const [cnt, col] = await Promise.all([tx.get(counter), tx.get(college(db, c))]);
  const count = (cnt.data()?.count as number | undefined) ?? 0;
  return { counter, n: count + 1, prefix: collegeReceiptCode(col.data() as { code?: string; name?: string } | undefined) };
}
function issueWrites(tx: Transaction, db: Db, c: string, passId: string, date: string, r: { counter: DocumentReference; n: number; prefix: string }) {
  const code = codeFromBytes(randomBytes(24));
  tx.set(r.counter, { count: r.n }, { merge: true });
  tx.create(codesCol(db).doc(code), { collegeId: c, passId, createdAt: new Date().toISOString() });
  return { passNumber: formatPassNumber(date, r.n, r.prefix), code };
}

const hist = (a: Actor, action: string, note?: string | null) => ({ at: new Date().toISOString(), byUid: a.uid, byName: a.name, action, note: note ?? null });

// ---------- staff apply ----------

export async function applyForPass(db: Db, actor: Actor, body: Record<string, unknown>, appUrl?: string): Promise<VisitorPass> {
  const c = ownCollege(actor);
  const role = applicantRoleOf(actor.roles);
  if (!role) throw new VisitorPassError("Only Faculty, HOD, Vice Principal, Principal and the College Office can apply for a visitor pass.", 403, "FORBIDDEN");
  const settings = await loadSettings(db, c);
  const today = istDateKey();
  const visitor = cleanVisitor((body.visitor ?? {}) as Record<string, unknown>);
  const window = cleanWindow(body, settings.maxDays, today);
  if (window.validFrom === today && window.toTime < istTimeHHMM()) throw new VisitorPassError("The to time has already passed today.");
  const host: VisitorHost = body.host ? await readHost(db, c, body.host) : { kind: "PERSON", uid: actor.uid, name: actor.name, department: actor.department };
  const hostUids = await hostUidsOf(db, c, host);
  const approval = await resolveApprovers(db, c, settings.routing[role], { uid: actor.uid, department: actor.department });
  const ref = passesCol(db, c).doc();
  const now = new Date().toISOString();
  const base: Omit<VisitorPass, "passNumber" | "code"> & { dates: string[] } = {
    id: ref.id, collegeId: c, kind: "STAFF",
    visitor: { ...visitor, photoPath: null },
    applicant: { uid: actor.uid, name: actor.name, role, department: actor.department },
    host, hostUids, ...window, dates: datesOf(window.validFrom, window.validTo),
    status: approval.stage === "NONE" ? "APPROVED" : "PENDING", movement: "NONE",
    approval: { stage: approval.stage, approverUids: approval.uids, decidedBy: null, decidedAt: null, remark: null },
    scans: {}, history: [hist(actor, approval.stage === "NONE" ? "ISSUED" : "REQUESTED")], whatsapp: null,
    version: 1, createdAt: now, updatedAt: now,
  };
  const pass = await db.runTransaction(async (tx) => {
    if (approval.stage !== "NONE") { tx.create(ref, { ...base, passNumber: null, code: null }); return { ...base, passNumber: null, code: null }; }
    const r = await issueReads(tx, db, c, window.validFrom);
    const issued = issueWrites(tx, db, c, ref.id, window.validFrom, r);
    tx.create(ref, { ...base, ...issued });
    return { ...base, ...issued };
  });
  if (pass.status === "PENDING") {
    await batchNotify(db, c, approval.uids, "VISITOR_PASS_PENDING", "Visitor Pass Awaiting Your Approval", `${actor.name} asked for a visitor pass for ${visitor.name} (${visitor.purpose}) on ${dmy(window.validFrom)}.`, "/visitor-passes?tab=approvals").catch(() => undefined);
    await writeAuditLogSafe(db, c, { action: "VISITOR_PASS_REQUESTED", performedBy: actor.uid, performedByName: actor.name, targetId: ref.id, details: { stage: approval.stage, validFrom: window.validFrom } });
  } else {
    await afterIssue(db, pass, actor, appUrl);
  }
  return pass;
}

const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

async function afterIssue(db: Db, pass: VisitorPass, actor: Actor, appUrl?: string) {
  const c = pass.collegeId;
  const others = pass.hostUids.filter((u) => u !== actor.uid);
  if (others.length) {
    const msg = pass.kind === "WALK_IN"
      ? `${pass.visitor.name} has arrived at the gate to meet ${hostLabel(pass)} (${pass.visitor.purpose}). Scan their pass when they reach you.`
      : `${pass.visitor.name} is visiting you on ${dmy(pass.validFrom)} (${pass.visitor.purpose}). Scan their pass when they reach you.`;
    await batchNotify(db, c, others, "VISITOR_PASS_VISITOR", "Visitor Coming to Meet You", msg, "/visitor-passes?tab=meet").catch(() => undefined);
  }
  await writeAuditLogSafe(db, c, { action: "VISITOR_PASS_ISSUED", performedBy: actor.uid, performedByName: actor.name, targetId: pass.id, details: { kind: pass.kind, passNumber: pass.passNumber } });
  await sendWhatsappFor(db, pass, appUrl).catch((e) => console.error("[visitorPasses/whatsapp]", c, pass.id, (e as Error).message));
}

/** Sends the pass link to the visitor (when the college has it on and a template set); stored on the pass. */
export async function sendWhatsappFor(db: Db, pass: VisitorPass, appUrl?: string, attempt = 0) {
  if (!pass.code) return;
  const settings = await loadSettings(db, pass.collegeId);
  if (!settings.whatsapp) return;
  const result = await sendPassWhatsapp(db, pass, appUrl, attempt);
  await passesCol(db, pass.collegeId).doc(pass.id).update({ whatsapp: { ...result, attempt, at: new Date().toISOString() } });
  return result;
}

// ---------- decisions ----------

export async function decide(db: Db, actor: Actor, id: string, action: DecisionAction, rawRemark: unknown, appUrl?: string): Promise<VisitorPass> {
  const c = ownCollege(actor);
  const remark = cleanRemark(rawRemark, action === "REJECT" || action === "REVOKE");
  const ref = passesCol(db, c).doc(id);
  const before = (await ref.get()).data() as VisitorPass | undefined;
  if (!before) throw new VisitorPassError("Visitor pass not found. It may have been deleted.", 404, "NOT_FOUND");
  // Whoever approves at the pass's stage now (an HOD who changed since it was asked) may decide too.
  const live = before.status === "PENDING" && (action === "APPROVE" || action === "REJECT")
    ? (await resolveApprovers(db, c, before.approval.stage, { uid: before.applicant.uid, department: before.applicant.department }).catch(() => ({ uids: [] as string[] }))).uids : [];
  const approver = before.approval.approverUids.includes(actor.uid) || live.includes(actor.uid);
  if (action === "APPROVE" || action === "REJECT") { if (!approver) throw new VisitorPassError("This pass is not waiting for your approval.", 403, "FORBIDDEN"); }
  if (action === "CANCEL" && before.applicant.uid !== actor.uid) throw new VisitorPassError("Only the person who asked for the pass can cancel it.", 403, "FORBIDDEN");
  if (action === "REVOKE" && !(approver || isLeadership(actor) || before.applicant.uid === actor.uid)) throw new VisitorPassError("You can't revoke this pass.", 403, "FORBIDDEN");

  const pass = await db.runTransaction(async (tx) => {
    const p = (await tx.get(ref)).data() as VisitorPass;
    const status = nextStatus(p.status, p.movement, action);
    const issue = action === "APPROVE" ? await issueReads(tx, db, c, p.validFrom) : null;
    const now = new Date().toISOString();
    const next: VisitorPass = {
      ...p, status, version: p.version + 1, updatedAt: now,
      history: [...p.history, hist(actor, action === "APPROVE" ? "APPROVED" : action === "REJECT" ? "REJECTED" : action === "CANCEL" ? "CANCELLED" : "REVOKED", remark)],
      approval: action === "APPROVE" || action === "REJECT" ? { ...p.approval, decidedBy: { uid: actor.uid, name: actor.name }, decidedAt: now, remark } : p.approval,
    };
    if (issue) Object.assign(next, issueWrites(tx, db, c, p.id, p.validFrom, issue));
    tx.set(ref, next);
    return next;
  });

  const title = { APPROVE: "Visitor Pass Approved", REJECT: "Visitor Pass Rejected", CANCEL: "Visitor Pass Cancelled", REVOKE: "Visitor Pass Revoked" }[action];
  const type = { APPROVE: "VISITOR_PASS_APPROVED", REJECT: "VISITOR_PASS_REJECTED", CANCEL: "VISITOR_PASS_CANCELLED", REVOKE: "VISITOR_PASS_REVOKED" }[action];
  const verb = { APPROVE: "approved", REJECT: "rejected", CANCEL: "cancelled", REVOKE: "revoked" }[action];
  const tell = [...new Set([pass.applicant.uid, ...(action === "REVOKE" || action === "CANCEL" ? pass.hostUids : [])])].filter((u) => u !== actor.uid);
  await batchNotify(db, c, tell, type, title, `The visitor pass for ${pass.visitor.name} was ${verb} by ${actor.name}${remark ? `: ${remark}` : ""}.`, "/visitor-passes").catch(() => undefined);
  await writeAuditLogSafe(db, c, { action: `VISITOR_PASS_${verb.toUpperCase()}`, performedBy: actor.uid, performedByName: actor.name, targetId: id, details: { passNumber: pass.passNumber } });
  if (action === "APPROVE") await afterIssue(db, pass, actor, appUrl);
  return pass;
}

// ---------- walk-ins (the gate) ----------

/** The desk lets a visitor in who came without a pass: issued and ENTERED at once, the host notified. */
export async function createWalkIn(db: Db, actor: Actor, body: Record<string, unknown>, appUrl?: string): Promise<VisitorPass> {
  if (!isDesk(actor)) throw new VisitorPassError("Only the Visitor Pass Admin can let in a walk-in visitor.", 403, "FORBIDDEN");
  const c = String(body.collegeId ?? "");
  if (!collegesOf(actor).includes(c)) throw new VisitorPassError("Select the college the visitor is going to.");
  const settings = await loadSettings(db, c);
  const visitor = cleanVisitor((body.visitor ?? {}) as Record<string, unknown>);
  const host = await readHost(db, c, body.host);
  const hostUids = await hostUidsOf(db, c, host);
  if (!hostUids.length) throw new VisitorPassError(`Nobody holds ${hostLabel({ host })} right now. Pick a person instead.`, 409, "NO_HOST");
  const today = istDateKey(), nowHHMM = istTimeHHMM();
  const toTime = String(body.toTime ?? "");
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(toTime) || toTime <= nowHHMM) throw new VisitorPassError("Select a valid until time later than now.");
  const gate = String(body.gate ?? "").trim();
  if (!settings.gates.includes(gate)) throw new VisitorPassError("Select your gate.");
  const ref = passesCol(db, c).doc();
  const now = new Date().toISOString();
  const scanIn: VisitorScan = { at: now, byUid: actor.uid, byName: actor.name, gate, override: null };
  const base = {
    id: ref.id, collegeId: c, kind: "WALK_IN" as const,
    visitor: { ...visitor, photoPath: null },
    applicant: { uid: actor.uid, name: actor.name, role: "VISITOR_PASS_ADMIN", department: null },
    host, hostUids, validFrom: today, validTo: today, fromTime: nowHHMM, toTime, dates: [today],
    status: "APPROVED" as const, movement: "ENTERED" as const,
    approval: { stage: "NONE" as const, approverUids: [], decidedBy: null, decidedAt: null, remark: null },
    scans: { in: scanIn }, history: [hist(actor, "WALK_IN_LET_IN", gate)], whatsapp: null,
    version: 1, createdAt: now, updatedAt: now,
  };
  const pass = await db.runTransaction(async (tx) => {
    const r = await issueReads(tx, db, c, today);
    const issued = issueWrites(tx, db, c, ref.id, today, r);
    tx.create(ref, { ...base, ...issued });
    return { ...base, ...issued } as VisitorPass;
  });
  await afterIssue(db, pass, actor, appUrl);
  return pass;
}

// ---------- scanning ----------

export async function findScanned(db: Db, colleges: string[], raw: string): Promise<{ ref: DocumentReference; pass: VisitorPass } | { error: string; status: number }> {
  const read = readScanned(raw);
  if (!read) return { error: "This is not a visitor pass. Scan the QR on the pass, or type its pass number.", status: 400 };
  if ("code" in read) {
    const link = (await codesCol(db).doc(read.code).get()).data() as { collegeId: string; passId: string } | undefined;
    if (!link) return { error: "Visitor pass not found.", status: 404 };
    if (!colleges.includes(link.collegeId)) return { error: "This pass is for a college outside this campus.", status: 409 };
    const ref = passesCol(db, link.collegeId).doc(link.passId);
    const pass = (await ref.get()).data() as VisitorPass | undefined;
    return pass ? { ref, pass } : { error: "Visitor pass not found.", status: 404 };
  }
  for (const c of colleges) {
    const snap = await passesCol(db, c).where("passNumber", "==", read.passNumber).limit(1).get();
    if (!snap.empty) return { ref: snap.docs[0].ref, pass: snap.docs[0].data() as VisitorPass };
  }
  return { error: "Visitor pass not found.", status: 404 };
}

/** Is the actor one of the pass's hosts now (an office host: anyone holding it now)? */
export async function isHostOf(db: Db, actor: Actor, pass: VisitorPass): Promise<boolean> {
  if (pass.hostUids.includes(actor.uid)) return true;
  if (pass.host.kind === "OFFICE" && actor.collegeId === pass.collegeId) return (await hostUidsOf(db, pass.collegeId, pass.host)).includes(actor.uid);
  return false;
}

/** The step a scanner would take next on this pass, or null when there is nothing to do. */
export function nextStepFor(pass: VisitorPass, desk: boolean, host: boolean): ScanStep | null {
  if (pass.movement === "NONE") return desk ? "IN" : null;
  if (pass.movement === "ENTERED") return host ? "MET" : desk ? "OUT" : null;
  if (pass.movement === "MET") return desk ? "OUT" : null;
  return null;
}

export interface ScanInput { raw: string; step?: ScanStep; gate?: string; people?: number; vehicle?: string; override?: string; check?: boolean }
export interface ScanOutcome { ok: boolean; verdict: ScanVerdict; message: string; step: ScanStep | null; pass: VisitorPass | null; host: boolean }

export async function scan(db: Db, actor: Actor, input: ScanInput): Promise<ScanOutcome | { error: string; status: number }> {
  const found = await findScanned(db, collegesOf(actor), input.raw);
  if ("error" in found) return found;
  const c = found.pass.collegeId;
  const desk = isDesk(actor);
  const host = await isHostOf(db, actor, found.pass);
  if (!desk && !host) return { error: "This visitor is not here to meet you.", status: 403 };
  const date = istDateKey(), time = istTimeHHMM();
  const step = input.step ?? nextStepFor(found.pass, desk, host);
  const view = (v: ScanVerdict, p: VisitorPass, s: ScanStep | null): ScanOutcome => ({ ok: v === "OK", verdict: v, message: v === "OK" ? okText(s, p) : VERDICT_TEXT[v], step: s, pass: p, host });
  if (!step) return view(found.pass.movement === "EXITED" ? "ALREADY_LEFT" : found.pass.movement === "NONE" ? "NOT_INSIDE" : "ALREADY_MET", found.pass, null);
  if ((step === "IN" || step === "OUT") && !desk) return { error: "Only the Visitor Pass Admin at the gate lets visitors in and out.", status: 403 };
  const settings = await loadSettings(db, c);
  const gate = step === "MET" ? null : String(input.gate ?? "").trim();
  if (gate !== null && !input.check && !settings.gates.includes(gate)) return { error: "Select your gate.", status: 400 };
  const onBehalf = step === "MET" && !host && desk;
  const override = onBehalf ? cleanRemark(input.override, !input.check, "the reason the host couldn't scan") : null;
  const first = scanVerdict(found.pass, step, date, time, { asHost: host, onBehalf });
  if (input.check || first !== "OK") return view(first, found.pass, step);

  const people = input.people === undefined ? undefined : Number(input.people);
  if (people !== undefined && (!Number.isInteger(people) || people < 1 || people > 50)) return { error: "Number of people must be 1 to 50.", status: 400 };
  const vehicle = input.vehicle === undefined ? undefined : String(input.vehicle).trim().toUpperCase().slice(0, 20) || null;
  const pass = await db.runTransaction(async (tx) => {
    const p = (await tx.get(found.ref)).data() as VisitorPass;
    const v = scanVerdict(p, step, date, time, { asHost: host, onBehalf });
    if (v !== "OK") throw new VisitorPassError(VERDICT_TEXT[v as Exclude<ScanVerdict, "OK">], 409, v);
    const now = new Date().toISOString();
    const rec: VisitorScan = { at: now, byUid: actor.uid, byName: actor.name, gate, override };
    const key = step === "IN" ? "in" : step === "MET" ? "met" : "out";
    const next: VisitorPass = {
      ...p, movement: step === "IN" ? "ENTERED" : step === "MET" ? "MET" : "EXITED", scans: { ...p.scans, [key]: rec },
      visitor: step === "IN" ? { ...p.visitor, ...(people ? { people } : {}), ...(vehicle !== undefined ? { vehicle } : {}) } : p.visitor,
      history: [...p.history, hist(actor, step === "IN" ? "LET_IN" : step === "MET" ? (onBehalf ? "MET_MARKED_BY_GATE" : "MET") : "LET_OUT", override ?? gate)],
      version: p.version + 1, updatedAt: now,
    };
    tx.set(found.ref, next);
    return next;
  });
  if (step === "IN") {
    const others = pass.hostUids.filter((u) => u !== actor.uid);
    await batchNotify(db, c, others, "VISITOR_PASS_VISITOR", "Your Visitor Has Arrived", `${pass.visitor.name} has entered at ${gate} and is on the way to you. Scan their pass when they reach you.`, "/visitor-passes?tab=meet").catch(() => undefined);
  }
  await writeAuditLogSafe(db, c, { action: "VISITOR_PASS_SCANNED", performedBy: actor.uid, performedByName: actor.name, targetId: pass.id, details: { step, gate, onBehalf, passNumber: pass.passNumber } });
  return { ok: true, verdict: "OK", message: okText(step, pass), step, pass, host };
}

function okText(step: ScanStep | null, p: VisitorPass) {
  if (step === "IN") return `Valid pass: let ${p.visitor.name} in to meet ${hostLabel(p)}.`;
  if (step === "MET") return `${p.visitor.name} met ${hostLabel(p)}.`;
  if (step === "OUT") return `Let ${p.visitor.name} out.`;
  return "";
}

// ---------- reading ----------

/** What a staff screen gets: the pass plus what this viewer may do. The link only to those who may share it. */
export function toView(p: VisitorPass, viewer: Actor, appUrl: string, opts: { host?: boolean; approver?: boolean; collegeName?: string } = {}) {
  const desk = isDesk(viewer), mine = p.applicant.uid === viewer.uid;
  const actions: string[] = [];
  if (p.status === "PENDING" && opts.approver) actions.push("APPROVE", "REJECT");
  if (mine && (p.status === "PENDING" || (p.status === "APPROVED" && p.movement === "NONE"))) actions.push("CANCEL");
  if (p.status === "APPROVED" && p.movement !== "EXITED" && (mine || opts.approver || isLeadership(viewer))) actions.push("REVOKE");
  if (p.status === "APPROVED" && p.code && (mine || desk) && p.movement !== "EXITED") actions.push("RESEND");
  const { history, ...rest } = p;
  return {
    ...rest, history, hostLabel: hostLabel(p), actions,
    link: p.code && (mine || desk || opts.host || isLeadership(viewer)) ? `${appUrl}/visitor-pass/${p.code}` : null,
    code: mine || desk ? p.code : null,
    hasPhoto: !!p.visitor.photoPath,
    collegeName: opts.collegeName ?? viewer.deskColleges?.find((c) => c.id === p.collegeId)?.name ?? "",
  };
}
export type VisitorPassView = ReturnType<typeof toView>;

export async function listFor(db: Db, actor: Actor, view: string): Promise<VisitorPass[]> {
  const sort = (xs: VisitorPass[]) => xs.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 300);
  if (view === "inside" || view === "today") {
    if (!isDesk(actor) && !isLeadership(actor)) throw new VisitorPassError("You do not have access to this list.", 403, "FORBIDDEN");
    const lists = await Promise.all(collegesOf(actor).map((c) => (view === "inside"
      ? passesCol(db, c).where("movement", "in", ["ENTERED", "MET"])
      : passesCol(db, c).where("dates", "array-contains", istDateKey())).limit(500).get()));
    return sort(lists.flatMap((q) => q.docs.map((d) => d.data() as VisitorPass)));
  }
  if (!actor.collegeId) return [];
  const col = passesCol(db, actor.collegeId);
  const cut = new Date(Date.now() - 45 * 86_400_000).toISOString();
  if (view === "mine") return sort((await col.where("applicant.uid", "==", actor.uid).limit(300).get()).docs.map((d) => d.data() as VisitorPass));
  if (view === "approvals") return sort((await col.where("approval.approverUids", "array-contains", actor.uid).limit(300).get()).docs.map((d) => d.data() as VisitorPass).filter((p) => p.status === "PENDING" || p.createdAt >= cut));
  if (view === "meet") {
    const [direct, office] = await Promise.all([
      col.where("hostUids", "array-contains", actor.uid).limit(300).get(),
      // An office host: passes sent to an office this person holds now (they may have taken it over after).
      col.where("dates", "array-contains", istDateKey()).limit(500).get(),
    ]);
    const byId = new Map(direct.docs.map((d) => [d.id, d.data() as VisitorPass]));
    for (const d of office.docs) { const p = d.data() as VisitorPass; if (p.host.kind === "OFFICE" && !byId.has(d.id) && await isHostOf(db, actor, p)) byId.set(d.id, p); }
    return sort([...byId.values()].filter((p) => p.status === "APPROVED" && (p.movement !== "EXITED" || p.createdAt >= cut)));
  }
  throw new VisitorPassError("Unknown list.");
}

/** The day's register (desk / leadership): every pass valid on `date`. */
export async function registerFor(db: Db, actor: Actor, date: string): Promise<VisitorPass[]> {
  if (!isDesk(actor) && !isLeadership(actor) && !actor.roles.includes("COLLEGE_OFFICE")) throw new VisitorPassError("You do not have access to this list.", 403, "FORBIDDEN");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new VisitorPassError("Select a date.");
  const lists = await Promise.all(collegesOf(actor).map((c) => passesCol(db, c).where("dates", "array-contains", date).limit(1000).get()));
  return lists.flatMap((q) => q.docs.map((d) => d.data() as VisitorPass)).sort((a, b) => (a.scans.in?.at ?? a.createdAt).localeCompare(b.scans.in?.at ?? b.createdAt));
}

/** May this viewer open the pass? (applicant, host, approver, the desk, leadership) - else it reads as not found. */
export async function canView(db: Db, actor: Actor, p: VisitorPass): Promise<{ ok: boolean; host: boolean; approver: boolean }> {
  const host = await isHostOf(db, actor, p);
  const approver = p.approval.approverUids.includes(actor.uid);
  const sameCollege = p.collegeId === actor.collegeId;
  const desk = isDesk(actor) && collegesOf(actor).includes(p.collegeId);
  return { ok: host || approver || (sameCollege && p.applicant.uid === actor.uid) || desk || (sameCollege && isLeadership(actor)), host, approver };
}
