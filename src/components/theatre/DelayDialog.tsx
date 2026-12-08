"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { MAX_DELAY_MIN, delayLabel } from "@/lib/theatre/rules";

const range = (n: number, step = 1) => Array.from({ length: Math.floor((n - 1) / step) + 1 }, (_, i) => i * step);
const selectClass = "h-10 w-full rounded-md border bg-background px-3 text-sm";

/** Pick how long a show is pushed back with drop-downs (days, hours, minutes) and an optional reason. */
export function DelayDialog({ open, onClose, onConfirm }: { open: boolean; onClose: () => void; onConfirm: (minutes: number, reason: string) => void }) {
  const [days, setDays] = useState(0);
  const [hours, setHours] = useState(0);
  const [mins, setMins] = useState(0);
  const [reason, setReason] = useState("");
  const total = days * 1440 + hours * 60 + mins;
  const valid = total >= 1 && total <= MAX_DELAY_MIN;
  if (!open) return null;
  return (
    <ConfirmDialog
      open
      onOpenChange={(o) => { if (!o) onClose(); }}
      title="Delay This Show"
      description="Every student with a ticket is told the new time. Their QR codes stay valid. Food ordering and any entry or cancellation time still ahead move by the same amount."
      confirmLabel="Delay Show"
      confirmDisabled={!valid}
      onConfirm={() => onConfirm(total, reason.trim())}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="delay-days">Days</Label>
            <select id="delay-days" className={selectClass} value={days} onChange={(e) => setDays(Number(e.target.value))}>
              {range(31).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="delay-hours">Hours</Label>
            <select id="delay-hours" className={selectClass} value={hours} onChange={(e) => setHours(Number(e.target.value))}>
              {range(24).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="delay-mins">Minutes</Label>
            <select id="delay-mins" className={selectClass} value={mins} onChange={(e) => setMins(Number(e.target.value))}>
              {range(60, 5).map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          {total === 0 ? "Choose how long the show is delayed." : valid ? `The show is delayed by ${delayLabel(total)}.` : "A show can be delayed by 30 days at most."}
        </p>
        <div className="space-y-1.5">
          <Label htmlFor="delay-reason">Reason (optional)</Label>
          <Input id="delay-reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
          <p className="text-xs text-muted-foreground">Students see this in the notification.</p>
        </div>
      </div>
    </ConfirmDialog>
  );
}
