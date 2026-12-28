"use client";

// Actions on one's own leave requests, shared by My Leave and the per-type history pages.
import { useState } from "react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import type { LeaveRequest } from "@/types/leave";

/** Asks for the reason and cancels `target`; closed while `target` is null. */
export function CancelLeaveDialog({ target, onClose, onCancelled }: {
  target: LeaveRequest | null;
  onClose: () => void;
  onCancelled: (id: string, reason: string) => void;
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
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? "Unable to cancel the request.");
      toast({ variant: "success", title: "Leave request cancelled." });
      onCancelled(target.id, reason.trim());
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
          ? "It moves to Cancelled in your history and the days already deducted for it are added back to your balance."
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
