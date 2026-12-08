"use client";

import { useCallback, useRef, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export interface ConfirmOptions {
  title: string;
  description?: string;
  confirmLabel?: string;
  destructive?: boolean;
}
export interface AskOptions extends ConfirmOptions {
  label: string;
  initial?: string;
  type?: "text" | "number";
}

type Pending =
  | { kind: "confirm"; opts: ConfirmOptions; resolve: (v: boolean) => void }
  | { kind: "ask"; opts: AskOptions; resolve: (v: string | null) => void };

/**
 * The app's own dialogs in place of the browser's confirm() / prompt().
 *   const { confirm, ask, dialogs } = useDialogs();   ...render {dialogs} once...
 *   if (!(await confirm({ title: "Cancel this show?" }))) return;
 *   const price = await ask({ title: "Change Price", label: "Price", initial: "80", type: "number" });  // null = cancelled
 */
export function useDialogs() {
  const [pending, setPending] = useState<Pending | null>(null);
  const [text, setText] = useState("");
  const pendingRef = useRef<Pending | null>(null);

  const open = (p: Pending) => { pendingRef.current = p; setPending(p); };

  const confirm = useCallback((opts: ConfirmOptions) => new Promise<boolean>((resolve) => open({ kind: "confirm", opts, resolve })), []);
  const ask = useCallback((opts: AskOptions) => new Promise<string | null>((resolve) => { setText(opts.initial ?? ""); open({ kind: "ask", opts, resolve }); }), []);

  function finish(ok: boolean) {
    const p = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    if (!p) return;
    if (p.kind === "confirm") p.resolve(ok);
    else p.resolve(ok ? text.trim() : null);
  }

  const dialogs: ReactNode = pending ? (
    <ConfirmDialog
      open
      onOpenChange={(o) => { if (!o) finish(false); }}
      title={pending.opts.title}
      description={pending.opts.description}
      confirmLabel={pending.opts.confirmLabel ?? "Confirm"}
      variant={pending.opts.destructive ? "destructive" : "default"}
      confirmDisabled={pending.kind === "ask" && text.trim() === ""}
      onConfirm={() => finish(true)}
    >
      {pending.kind === "ask" && (
        <form className="space-y-1.5" onSubmit={(e) => { e.preventDefault(); if (text.trim() !== "") finish(true); }}>
          <Label htmlFor="dialog-input">{pending.opts.label}</Label>
          <Input id="dialog-input" autoFocus type={pending.opts.type ?? "text"} min={pending.opts.type === "number" ? 0 : undefined} value={text} onChange={(e) => setText(e.target.value)} />
        </form>
      )}
    </ConfirmDialog>
  ) : null;

  return { confirm, ask, dialogs };
}
