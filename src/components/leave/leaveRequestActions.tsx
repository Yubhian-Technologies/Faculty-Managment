"use client";

// Actions on one's own leave requests, shared by My Leave and the per-type history pages.
import { useState } from "react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import type { LeaveRequest } from "@/types/leave";

export interface ShortenedResult { shortenedTo: string; totalDays: number }

/** The request as it reads after a cancel: cancelled, or cut down to the days already taken. */
export function afterCancel(r: LeaveRequest, reason: string, shortened?: ShortenedResult): LeaveRequest {
  return shortened
    ? { ...r, toDate: shortened.shortenedTo as unknown as LeaveRequest["toDate"], totalDays: shortened.totalDays }
    : { ...r, status: "CANCELLED", cancelReason: reason };
}

/** Asks for the reason and cancels `target`; closed while `target` is null. */
export function CancelLeaveDialog({ target, onClose, onCancelled }: {
  target: LeaveRequest | null;
  onClose: () => void;
  /** `shortened`: the leave was under way, so it stays approved up to the last day taken. */
  onCancelled: (id: string, reason: string, shortened?: ShortenedResult) => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const close = () => { setReason(""); onClose(); };

  async function cancel() {
    if (!target || !reason.trim()) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/leave/applications/${target.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "CANCEL", reason: reason.trim() }),
      });
      const data = (await res.json()) as { error?: string; shortenedTo?: string; totalDays?: number };
      if (!res.ok) throw new Error(data.error ?? "Unable to cancel the request.");
      const shortened = data.shortenedTo ? { shortenedTo: data.shortenedTo, totalDays: data.totalDays ?? target.totalDays } : undefined;
      toast({ variant: "success", title: shortened ? "Remaining days cancelled. Days already taken stay as leave." : "Leave request cancelled." });
      onCancelled(target.id, reason.trim(), shortened);
      close();
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to cancel the request." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ConfirmDialog
      open={!!target}
      onOpenChange={(open) => { if (!open) close(); }}
      title="Cancel this leave request?"
      description={
        target?.status === "APPROVED"
          ? "Days not yet taken are added back to your balance. If the leave has started, the days already taken stay as leave."
          : "It moves to Cancelled in your history. Your leave balance is unaffected either way."
      }
      confirmLabel="Cancel Request"
      variant="destructive"
      loading={busy}
      confirmDisabled={!reason.trim()}
      onConfirm={() => void cancel()}
    >
      <div className="space-y-2">
        <Label htmlFor="cancel-reason">Reason for cancelling (visible to your approver)</Label>
        <Textarea id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} rows={3} placeholder="Why are you cancelling this leave request?" />
      </div>
    </ConfirmDialog>
  );
}

/** The filled Leave Application PDF of an approved request. */
export function useLeaveApplicationDownload() {
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  async function download(target: LeaveRequest) {
    setDownloadingId(target.id);
    try {
      const { downloadLeaveApplication } = await import("@/lib/pdf/leaveApplicationTemplate");
      await downloadLeaveApplication(target.id);
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to download the leave application." });
    } finally {
      setDownloadingId(null);
    }
  }
  return { downloadingId, download };
}
