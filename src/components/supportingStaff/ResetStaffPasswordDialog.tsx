"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { bulkResetPasswords, type ResetFailure, type ResetTarget } from "@/lib/supportingStaff/bulkResetPasswords";

/**
 * New password for one or several Supporting Staff logins. Mounted only while open, so the fields always start empty.
 * `onDone` gets the ids still to be reset (none = all done); after a partial failure the dialog retries only those.
 */
export function ResetStaffPasswordDialog({ staff, onClose, onDone }: { staff: ResetTarget[]; onClose: () => void; onDone?: (failedIds: string[]) => void }) {
  const [targets, setTargets] = useState(staff);
  const [failures, setFailures] = useState<ResetFailure[]>([]);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  const mismatch = confirm.length > 0 && confirm !== password;
  const bulk = staff.length > 1;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    const failed = await bulkResetPasswords(targets, password);
    const done = targets.length - failed.length;
    if (done > 0) toast({ variant: "success", title: done === 1 ? "Password reset." : `${done} passwords reset.` });
    onDone?.(failed.map((f) => f.id));
    if (failed.length === 0) { onClose(); return; }
    setTargets(failed.map(({ id, name }) => ({ id, name })));
    setFailures(failed);
    setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !saving) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Reset Password</DialogTitle>
          <DialogDescription>
            {bulk
              ? `Set one new password for ${targets.length} staff. They are signed out on all devices.`
              : `Set a new password for ${targets[0]?.name}. They are signed out on all devices.`}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {bulk && failures.length === 0 && (
            <ul className="max-h-32 overflow-y-auto rounded-md border p-2 text-sm">
              {targets.map((t) => <li key={t.id}>{t.name}</li>)}
            </ul>
          )}
          {failures.length > 0 && (
            <ul className="max-h-32 overflow-y-auto rounded-md border border-destructive p-2 text-sm" role="alert">
              {failures.map((f) => <li key={f.id}>{f.name}: <span className="text-destructive">{f.error}</span></li>)}
            </ul>
          )}
          <div className="space-y-2">
            <Label htmlFor="new-password">New Password</Label>
            <Input id="new-password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={password} onChange={(e) => setPassword(e.target.value)} />
            <p className="text-xs text-muted-foreground">At least 8 characters.</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="confirm-password">Confirm Password</Label>
            <Input id="confirm-password" type="password" autoComplete="new-password" required value={confirm} onChange={(e) => setConfirm(e.target.value)} />
            {mismatch && <p className="text-xs text-destructive">The passwords do not match.</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{failures.length > 0 ? "Close" : "Cancel"}</Button>
            <Button type="submit" loading={saving} disabled={password.length < 8 || confirm !== password}>
              {failures.length > 0 ? "Try Again" : "Reset Password"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
