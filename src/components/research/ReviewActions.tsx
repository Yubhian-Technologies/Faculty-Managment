"use client";

import { useState } from "react";
import { Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { rejectReasonLabel } from "@/lib/research/a11yNames";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { toast } from "@/hooks/useToast";
import { recordVersion } from "@/lib/research/recordVersion";

// Approve / Reject for the record being read, so a reviewer decides where they
// have just read the details instead of going back to the list and finding the
// row again. The same PATCH `{ decision }` every module's list page sends.

async function serverError(res: Response): Promise<string> {
  try {
    const { error } = (await res.json()) as { error?: string };
    return error || `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

export function ReviewActions({
  url, noun, ownerName, version, onDecided,
}: {
  /** The module's PATCH address for this record. */
  url: string;
  /** "Publication", "Hackathon record" ... for the messages. */
  noun: string;
  ownerName?: string;
  /** The record's updatedAt as this screen loaded it; a decision on a record changed since then is refused (409). */
  version?: unknown;
  onDecided: () => void;
}) {
  const [approving, setApproving] = useState(false);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [rejecting, setRejecting] = useState(false);

  async function send(body: Record<string, unknown>): Promise<boolean> {
    const res = await fetch(url, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...body, expectedUpdatedAt: recordVersion(version) }),
    });
    if (!res.ok) throw new Error(await serverError(res));
    return true;
  }

  async function approve() {
    setApproving(true);
    try {
      await send({ decision: "APPROVED" });
      toast({ variant: "success", title: `${noun} approved` });
      onDecided();
    } catch (err) {
      toast({ variant: "destructive", title: `Unable to approve ${noun.toLowerCase()}`, description: err instanceof Error ? err.message : undefined });
    } finally {
      setApproving(false);
    }
  }

  async function reject() {
    setRejecting(true);
    try {
      await send({ decision: "REJECTED", rejectionReason: reason.trim() });
      toast({ variant: "success", title: `${noun} rejected` });
      setRejectOpen(false);
      setReason("");
      onDecided();
    } catch (err) {
      toast({ variant: "destructive", title: `Unable to reject ${noun.toLowerCase()}`, description: err instanceof Error ? err.message : undefined });
    } finally {
      setRejecting(false);
    }
  }

  return (
    <>
      <div className="flex items-center gap-2">
        <Button className="bg-green-700 hover:bg-green-800 text-white" loading={approving} onClick={() => void approve()}>
          <Check className="h-4 w-4 mr-1" />Approve
        </Button>
        <Button variant="outline" className="text-destructive hover:text-destructive" onClick={() => { setReason(""); setRejectOpen(true); }}>
          <X className="h-4 w-4 mr-1" />Reject
        </Button>
      </div>
      <ConfirmDialog
        open={rejectOpen}
        onOpenChange={(open) => { if (!open) { setRejectOpen(false); setReason(""); } }}
        title={`Reject ${noun}?`}
        description={`${ownerName ?? "The submitter"} will be notified and can correct and resubmit.`}
        confirmLabel="Reject"
        variant="destructive"
        loading={rejecting}
        confirmDisabled={!reason.trim()}
        onConfirm={() => void reject()}
      >
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for rejection (required)..." aria-label={rejectReasonLabel(noun, ownerName)} aria-required="true" rows={3} />
      </ConfirmDialog>
    </>
  );
}
