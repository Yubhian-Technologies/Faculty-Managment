"use client";

import { useState } from "react";
import { Eye, EyeOff, Lock } from "lucide-react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// A critical action (a delete that can't be undone) asks for the person's own sign-in password; the server checks it
// (lib/auth/passwordConfirm.ts). `onConfirm` gets the password and sends it in the request body as `password`; it
// returns null when done, or the error to show under the box (a wrong password keeps the dialog open).

interface PasswordConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel?: string;
  onConfirm: (password: string) => Promise<string | null>;
}

export function PasswordConfirmDialog({ open, onOpenChange, title, description, confirmLabel = "Delete", onConfirm }: PasswordConfirmDialogProps) {
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const close = (o: boolean) => {
    if (busy) return;
    if (!o) { setPassword(""); setError(""); setShow(false); }
    onOpenChange(o);
  };
  const confirm = async () => {
    if (!password || busy) return;
    setBusy(true);
    setError("");
    const problem = await onConfirm(password).catch(() => "Unable to complete the request. Try again; if it continues, contact the administrator.");
    setBusy(false);
    if (problem) { setError(problem); return; }
    setPassword("");
    setShow(false);
  };

  return (
    <ConfirmDialog open={open} onOpenChange={close} title={title} description={description} confirmLabel={confirmLabel}
      variant="destructive" loading={busy} confirmDisabled={!password} onConfirm={() => void confirm()}>
      <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
        <Label htmlFor="confirm-password" className="flex items-center gap-1.5"><Lock className="h-3.5 w-3.5" />Your Password</Label>
        <div className="relative">
          <Input id="confirm-password" type={show ? "text" : "password"} autoComplete="current-password" autoFocus value={password}
            onChange={(e) => { setPassword(e.target.value); setError(""); }} className="pr-10" aria-invalid={!!error} aria-describedby="confirm-password-help" />
          <button type="button" aria-label={show ? "Hide password" : "Show password"} onClick={() => setShow((s) => !s)}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-muted-foreground hover:text-foreground">
            {show ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        <p id="confirm-password-help" className={error ? "text-xs text-destructive" : "text-xs text-muted-foreground"}>
          {error || "Enter the password you sign in with, to confirm it is you."}
        </p>
      </form>
    </ConfirmDialog>
  );
}

/** The dialog's message when the server refused the password (wrong, too many tries, missing), else null. */
export function passwordProblem(data: { error?: string; code?: string } | null | undefined): string | null {
  return data?.code === "PASSWORD_INCORRECT" || data?.code === "PASSWORD_TRIES" || data?.code === "PASSWORD_REQUIRED"
    ? data.error ?? "Unable to confirm your password."
    : null;
}

/** JSON request options carrying the confirmation password (a DELETE / POST body). */
export function withPassword(method: "DELETE" | "POST", password: string, body: Record<string, unknown> = {}): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, password }) };
}
