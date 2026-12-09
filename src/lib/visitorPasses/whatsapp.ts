// Visitor passes on WhatsApp: when a pass is issued the visitor gets its link through the college's APPROVED Treeex
// template, set by the Super Admin (Settings > Visitor Pass WhatsApp), one college at a time:
// colleges/{c}/settings/whatsappVisitorPass. The template's {{1}}..{{7}} are fixed, in this order:
//   1 visitor name, 2 who they meet, 3 college, 4 date(s), 5 time, 6 pass number, 7 pass link
// A college with no template (or switched off) sends nothing - the applicant shares the link themselves.
import type { Firestore } from "firebase-admin/firestore";
import { sendTemplate, treeexConfigured, TreeexError } from "@/lib/whatsapp/treeex";
import type { VisitorPass } from "@/types/visitorPass";
import { hostLabel } from "./rules";

export interface VisitorPassWhatsappConfig {
  enabled: boolean; templateName: string; templateId: string; channelId: string; languageCode: string; body: string;
  updatedAt?: string; updatedByName?: string;
}
export const VISITOR_PASS_VARIABLES = ["Visitor name", "Meeting", "College", "Date", "Time", "Pass number", "Pass link"] as const;
export const configRef = (db: Firestore, c: string) => db.collection("colleges").doc(c).collection("settings").doc("whatsappVisitorPass");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function cleanWhatsappConfig(raw: unknown): VisitorPassWhatsappConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const s = (k: string, max: number) => String(r[k] ?? "").trim().slice(0, max);
  const cfg: VisitorPassWhatsappConfig = {
    enabled: r.enabled === true, templateName: s("templateName", 120), templateId: s("templateId", 60).toLowerCase(),
    channelId: s("channelId", 60).toLowerCase(), languageCode: s("languageCode", 12) || "en", body: s("body", 1024),
  };
  if (cfg.templateName && !/^[a-z0-9_]{1,120}$/.test(cfg.templateName)) throw new Error("Template name may only have lower-case letters, digits and _.");
  if (cfg.templateId && !UUID.test(cfg.templateId)) throw new Error("Enter the Template ID as shown in Treeex.");
  if (cfg.channelId && !UUID.test(cfg.channelId)) throw new Error("Enter the Channel ID as shown in Treeex.");
  if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(cfg.languageCode)) throw new Error("Enter the template language, for example en or en_US.");
  if (cfg.enabled && (!cfg.templateId || !cfg.channelId)) throw new Error("Enter the Template ID and Channel ID before switching it on.");
  return cfg;
}
export async function loadWhatsappConfig(db: Firestore, c: string): Promise<VisitorPassWhatsappConfig | null> {
  const raw = (await configRef(db, c).get()).data();
  if (!raw) return null;
  try { return { ...cleanWhatsappConfig(raw), updatedAt: raw.updatedAt, updatedByName: raw.updatedByName }; } catch { return null; }
}

const dmy = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const oneLine = (t: string) => t.replace(/[\r\n\t]+/g, " ").replace(/\s{2,}/g, " ").trim();
export const passLink = (code: string, appUrl?: string) => `${(appUrl || process.env.APP_URL || "").replace(/\/$/, "")}/visitor-pass/${code}`;

export function passVariables(p: VisitorPass, collegeName: string, appUrl?: string): string[] {
  const date = p.validFrom === p.validTo ? dmy(p.validFrom) : `${dmy(p.validFrom)} to ${dmy(p.validTo)}`;
  return [p.visitor.name, hostLabel(p), collegeName, date, `${p.fromTime} to ${p.toTime}`, p.passNumber ?? "", p.code ? passLink(p.code, appUrl) : ""].map(oneLine);
}

/** Sends this pass to the visitor. Never throws: the outcome is returned to be stored on the pass. */
export async function sendPassWhatsapp(db: Firestore, p: VisitorPass, appUrl?: string, attempt = 0): Promise<{ status: "SENT" | "FAILED" | "SKIPPED"; messageId?: string | null; error?: string | null }> {
  const cfg = await loadWhatsappConfig(db, p.collegeId);
  if (!cfg?.enabled || !treeexConfigured()) return { status: "SKIPPED", error: cfg?.enabled ? "WhatsApp is not set up." : "WhatsApp is off for this college." };
  if (!(appUrl || process.env.APP_URL)) return { status: "SKIPPED", error: "The app address (APP_URL) is not set." };
  const collegeName = ((await db.collection("colleges").doc(p.collegeId).get()).data()?.name as string | undefined) ?? "";
  try {
    const r = await sendTemplate({
      to: `+91${p.visitor.mobile}`, templateId: cfg.templateId, channelId: cfg.channelId, languageCode: cfg.languageCode,
      variables: passVariables(p, collegeName, appUrl), idempotencyKey: `VP-${p.collegeId}-${p.id}-a${attempt}`,
    });
    return { status: "SENT", messageId: r.messageId || null, error: null };
  } catch (e) {
    return { status: "FAILED", messageId: null, error: e instanceof TreeexError ? `${e.code}: ${e.message}`.slice(0, 200) : "Unable to reach WhatsApp." };
  }
}
