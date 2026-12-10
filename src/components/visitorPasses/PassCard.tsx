"use client";

import { COMING_VIA_LABEL } from "@/types/visitorPass";
import { useState } from "react";
import QRCode from "react-qr-code";
import { Copy, Download, MessageCircle, Printer, Share2 } from "lucide-react";
import { Tag } from "@/components/dashboard/DashboardParts";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { toast } from "@/hooks/useToast";
import { downloadPassPng, printPass, sharePass, stateOf, vpApi, when, windowText, type PassView } from "./client";

const ACTION_LABEL: Record<string, string> = { APPROVE: "Approve", REJECT: "Reject", CANCEL: "Cancel Pass", REVOKE: "Revoke" };
const NEEDS_REASON = new Set(["REJECT", "REVOKE"]);

/** One visitor pass for staff: where it stands, the visitor, the visit, every scan, the QR to share, and the
 *  actions this viewer may take (worked out by the server). */
export function PassCard({ pass, collegeName = "", onChanged, showQr = true, showCollege = false }: { pass: PassView; collegeName?: string; onChanged?: () => void; showQr?: boolean; showCollege?: boolean }) {
  const [dialog, setDialog] = useState<string | null>(null);
  const [remark, setRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const st = stateOf(pass);

  const act = async (action: string, r?: string) => {
    setBusy(true);
    try {
      await vpApi(`/api/college/visitor-passes/${pass.id}?c=${encodeURIComponent(pass.collegeId)}`, "POST", { action, remark: r || undefined });
      toast({ title: action === "RESEND" ? "Pass sent on WhatsApp." : `Pass ${({ APPROVE: "approved", REJECT: "rejected", CANCEL: "cancelled", REVOKE: "revoked" } as Record<string, string>)[action]}.` });
      setDialog(null); setRemark("");
      onChanged?.();
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setBusy(false); }
  };
  const scans: [string, typeof pass.scans.in][] = [["Entered", pass.scans.in], ["Met host", pass.scans.met], ["Left", pass.scans.out]];

  return (
    <div className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold break-words">{pass.visitor.name}{pass.visitor.people > 1 && <span className="text-sm font-normal text-muted-foreground"> +{pass.visitor.people - 1}</span>}</p>
          <p className="text-sm text-muted-foreground break-words">{pass.visitor.purpose}</p>
          {pass.visitor.about && <p className="text-xs text-muted-foreground break-words">{pass.visitor.about}</p>}
          {showCollege && pass.collegeName && <p className="text-xs text-muted-foreground break-words">{pass.collegeName}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {pass.kind === "WALK_IN" && <Tag tone="info">Walk-in</Tag>}
          <Tag tone={st.tone}>{st.text}</Tag>
        </div>
      </div>

      <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-2">
        <div className="flex gap-2"><dt className="text-muted-foreground">Meeting</dt><dd className="min-w-0 break-words">{pass.hostLabel}</dd></div>
        <div className="flex gap-2"><dt className="text-muted-foreground">When</dt><dd className="min-w-0">{windowText(pass)}</dd></div>
        <div className="flex gap-2"><dt className="text-muted-foreground">Mobile</dt><dd>{pass.visitor.mobile}</dd></div>
        {(pass.visitor.comingVia || pass.visitor.vehicle) && <div className="flex gap-2"><dt className="text-muted-foreground">Coming Via</dt><dd>{[pass.visitor.comingVia ? COMING_VIA_LABEL[pass.visitor.comingVia] : null, pass.visitor.vehicle].filter(Boolean).join(" · ")}</dd></div>}
        {pass.passNumber && <div className="flex gap-2"><dt className="text-muted-foreground">Pass No.</dt><dd className="font-mono">{pass.passNumber}</dd></div>}
        <div className="flex gap-2"><dt className="text-muted-foreground">Asked by</dt><dd className="min-w-0 break-words">{pass.applicant.name}</dd></div>
      </dl>

      {pass.approval.stage !== "NONE" && (pass.approval.decidedBy || pass.status === "PENDING") && (
        <p className="mt-2 text-xs text-muted-foreground break-words">
          {pass.approval.decidedBy ? `${pass.status === "REJECTED" ? "Rejected" : "Approved"} by ${pass.approval.decidedBy.name} on ${when(pass.approval.decidedAt)}${pass.approval.remark ? ` - ${pass.approval.remark}` : ""}` : "Waiting for approval."}
        </p>
      )}
      {scans.some(([, s]) => s) && (
        <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground">
          {scans.filter(([, s]) => s).map(([label, s]) => (
            <li key={label} className="break-words">{label}: {when(s!.at)}{s!.gate ? ` at ${s!.gate}` : ""} ({s!.byName}){s!.override ? ` - marked by the gate: ${s!.override}` : ""}</li>
          ))}
        </ul>
      )}
      {pass.whatsapp && pass.whatsapp.status !== "SKIPPED" && (
        <p className={`mt-1 text-xs ${pass.whatsapp.status === "FAILED" ? "text-destructive" : "text-muted-foreground"}`}>WhatsApp: {pass.whatsapp.status === "SENT" ? `sent ${when(pass.whatsapp.at)}` : `not sent - ${pass.whatsapp.error ?? ""}`}</p>
      )}

      {showQr && pass.link && pass.status === "APPROVED" && pass.movement !== "EXITED" && (
        <div className="mt-3 flex flex-col items-center gap-3 sm:flex-row sm:items-start">
          <div className="rounded-md border bg-white p-2"><QRCode value={pass.link} size={132} /></div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={async () => { const r = await sharePass(pass); if (r === "copied") toast({ title: "Pass link copied." }); }}><Share2 className="mr-1.5 h-4 w-4" />Share</Button>
            <Button size="sm" variant="outline" onClick={async () => { try { await navigator.clipboard.writeText(pass.link!); toast({ title: "Pass link copied." }); } catch { /* ignore */ } }}><Copy className="mr-1.5 h-4 w-4" />Copy Link</Button>
            <Button size="sm" variant="outline" onClick={() => downloadPassPng(pass).catch(() => undefined)}><Download className="mr-1.5 h-4 w-4" />Download</Button>
            <Button size="sm" variant="outline" onClick={() => printPass(pass, pass.collegeName || collegeName)}><Printer className="mr-1.5 h-4 w-4" />Print</Button>
            {pass.actions.includes("RESEND") && <Button size="sm" variant="outline" disabled={busy} onClick={() => act("RESEND")}><MessageCircle className="mr-1.5 h-4 w-4" />Send on WhatsApp</Button>}
          </div>
        </div>
      )}

      {pass.actions.some((a) => ACTION_LABEL[a]) && (
        <div className="mt-3 flex flex-wrap gap-2 border-t pt-3">
          {pass.actions.filter((a) => ACTION_LABEL[a]).map((a) => (
            <Button key={a} size="sm" variant={a === "APPROVE" ? "default" : a === "REJECT" || a === "REVOKE" ? "destructive" : "outline"} disabled={busy}
              onClick={() => (a === "APPROVE" ? act(a) : setDialog(a))}>{ACTION_LABEL[a]}</Button>
          ))}
        </div>
      )}

      <Dialog open={!!dialog} onOpenChange={(o) => { if (!o) { setDialog(null); setRemark(""); } }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{dialog ? ACTION_LABEL[dialog] : ""} Visitor Pass</DialogTitle>
            <DialogDescription>{pass.visitor.name} - {windowText(pass)}</DialogDescription>
          </DialogHeader>
          <Textarea placeholder={dialog && NEEDS_REASON.has(dialog) ? "Reason (required)" : "Reason (optional)"} value={remark} onChange={(e) => setRemark(e.target.value)} maxLength={300} />
          <DialogFooter>
            <Button variant="outline" onClick={() => setDialog(null)}>Back</Button>
            <Button variant={dialog === "CANCEL" ? "default" : "destructive"} disabled={busy || (!!dialog && NEEDS_REASON.has(dialog) && remark.trim().length < 3)} onClick={() => dialog && act(dialog, remark)}>{dialog ? ACTION_LABEL[dialog] : ""}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
