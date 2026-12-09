"use client";

import qrcode from "qrcode-generator";
import { formatDateTime } from "@/lib/utils";
import type { VisitorPassView } from "@/lib/visitorPasses/server";

// Visitor passes - browser helpers shared by the staff page, the gate desk and the visitor's own page.
export type PassView = VisitorPassView;

export async function vpApi<T>(url: string, method = "GET", body?: unknown): Promise<T> {
  const r = await fetch(url, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((d as { error?: string }).error || "Unable to complete the request. Try again; if it continues, contact the administrator.");
  return d as T;
}

export const dmy = (d: string) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : "");
export const when = (iso?: string | null) => (iso ? formatDateTime(new Date(iso)) : "");
export const windowText = (p: { validFrom: string; validTo: string; fromTime: string; toTime: string }) =>
  `${p.validFrom === p.validTo ? dmy(p.validFrom) : `${dmy(p.validFrom)} to ${dmy(p.validTo)}`}, ${p.fromTime} to ${p.toTime}`;

type Tone = "good" | "warn" | "crit" | "info";
/** One label for where a pass stands (approval first, then the visitor's movement). */
export function stateOf(p: Pick<PassView, "status" | "movement">): { text: string; tone: Tone } {
  if (p.status === "PENDING") return { text: "Waiting for Approval", tone: "warn" };
  if (p.status === "REJECTED") return { text: "Rejected", tone: "crit" };
  if (p.status === "CANCELLED") return { text: "Cancelled", tone: "info" };
  if (p.status === "REVOKED") return { text: p.movement === "EXITED" ? "Revoked (Left)" : "Revoked", tone: "crit" };
  if (p.movement === "ENTERED") return { text: "Inside - Not Met Yet", tone: "warn" };
  if (p.movement === "MET") return { text: "Inside - Met Host", tone: "good" };
  if (p.movement === "EXITED") return { text: "Left", tone: "info" };
  return { text: "Issued", tone: "good" };
}

/** The QR of a pass link as an SVG string (for print and the PNG download). */
export function qrSvg(text: string, cell = 6): string {
  const q = qrcode(0, "M");
  q.addData(text);
  q.make();
  return q.createSvgTag(cell, 8);
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A printable pass (A6-ish card) in a new window - the gate prints it for a walk-in. */
export function printPass(p: PassView, collegeName: string) {
  if (!p.link) return;
  const w = window.open("", "_blank", "width=480,height=720");
  if (!w) return;
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(p.passNumber ?? "Visitor Pass")}</title>
<style>body{font-family:Arial,sans-serif;margin:0;padding:24px;color:#0f172a}.card{border:2px solid #0f172a;border-radius:12px;padding:18px;max-width:360px;margin:auto;text-align:center}
h1{font-size:18px;margin:0 0 2px}h2{font-size:14px;margin:0 0 12px;color:#475569;font-weight:normal}.qr svg{width:220px;height:220px}
table{width:100%;font-size:13px;text-align:left;margin-top:10px;border-collapse:collapse}td{padding:3px 0;vertical-align:top}td:first-child{color:#475569;width:38%}
.no{font-size:16px;font-weight:bold;letter-spacing:1px;margin-top:6px}@media print{button{display:none}}</style></head><body>
<div class="card"><h1>${esc(collegeName)}</h1><h2>Visitor Pass</h2><div class="qr">${qrSvg(p.link)}</div><div class="no">${esc(p.passNumber ?? "")}</div>
<table><tr><td>Visitor</td><td>${esc(p.visitor.name)}${p.visitor.people > 1 ? ` (+${p.visitor.people - 1})` : ""}</td></tr>
<tr><td>Meeting</td><td>${esc(p.hostLabel)}</td></tr><tr><td>Purpose</td><td>${esc(p.visitor.purpose)}</td></tr>
<tr><td>Valid</td><td>${esc(windowText(p))}</td></tr>${p.visitor.vehicle ? `<tr><td>Vehicle</td><td>${esc(p.visitor.vehicle)}</td></tr>` : ""}</table>
<p style="font-size:11px;color:#475569;margin-top:12px">Show this pass at the gate and to the person you meet. Scan it again at the gate when leaving.</p></div>
<p style="text-align:center"><button onclick="window.print()">Print</button></p><script>setTimeout(function(){window.print()},300)</script></body></html>`);
  w.document.close();
}

/** Saves the pass QR (with its number) as a PNG. */
export async function downloadPassPng(p: PassView) {
  if (!p.link) return;
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(p.link, 8))}`;
  await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
  const c = document.createElement("canvas");
  c.width = img.width + 40; c.height = img.height + 110;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 20, 20);
  g.fillStyle = "#0f172a"; g.textAlign = "center";
  g.font = "bold 22px Arial"; g.fillText(p.passNumber ?? "", c.width / 2, img.height + 52);
  g.font = "16px Arial"; g.fillText(`${p.visitor.name} - ${windowText(p)}`.slice(0, 60), c.width / 2, img.height + 82);
  const a = document.createElement("a");
  a.href = c.toDataURL("image/png"); a.download = `${p.passNumber ?? "visitor-pass"}.png`; a.click();
}

/** Opens the phone's share sheet with the pass link (falls back to copying it). */
export async function sharePass(p: PassView): Promise<"shared" | "copied" | "none"> {
  if (!p.link) return "none";
  const text = `Your visitor pass ${p.passNumber ?? ""} for ${windowText(p)}. Show it at the gate: ${p.link}`;
  const nav = navigator as Navigator & { share?: (d: { title?: string; text?: string; url?: string }) => Promise<void> };
  if (nav.share) { try { await nav.share({ title: "Visitor Pass", text }); return "shared"; } catch { /* closed */ } }
  try { await navigator.clipboard.writeText(text); return "copied"; } catch { return "none"; }
}
