"use client";

import { useEffect, useState } from "react";
import { BellRing, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { useAuthStore } from "@/store/authStore";
import { pushState, refreshPush, turnOnPush } from "@/lib/push/client";

// A small card in the corner after sign-in asking to turn on notifications on this device. Shown only when the
// browser can (not blocked, not iPhone outside the Home Screen app), and again at most every 14 days after "Not Now".
// It also keeps the token of a device that has them on up to date (refreshPush).

const SNOOZE_MS = 14 * 24 * 60 * 60 * 1000;
const snoozeKey = (uid: string) => `fms-push-prompt:${uid}`;

export function PushPrompt() {
  const uid = useAuthStore((s) => s.user?.uid ?? "");
  const readOnly = useAuthStore((s) => s.user?.readOnlyAccess === true);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!uid || readOnly) return;
    void refreshPush(uid);
    let snoozedAt = 0;
    try { snoozedAt = Number(localStorage.getItem(snoozeKey(uid)) ?? 0); } catch { /* private mode */ }
    // A moment after the page settles, so it never covers the first screen while it loads.
    const t = setTimeout(() => setShow(pushState(uid) === "off" && Date.now() - snoozedAt > SNOOZE_MS), 4000);
    return () => clearTimeout(t);
  }, [uid, readOnly]);

  if (!show) return null;

  const later = () => {
    try { localStorage.setItem(snoozeKey(uid), String(Date.now())); } catch { /* private mode */ }
    setShow(false);
  };

  return (
    <div role="dialog" aria-label="Turn On Notifications" className="fixed bottom-4 right-4 z-40 w-[calc(100%-2rem)] max-w-sm rounded-md border bg-background p-4">
      <div className="flex items-start gap-3">
        <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Turn On Notifications</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Get leave, permission, substitute and class adjustment alerts on this device, even when Vishnu People is closed.
          </p>
        </div>
        <button type="button" aria-label="Close" className="text-muted-foreground hover:text-foreground" onClick={later}>
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="mt-3 flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={later}>Not Now</Button>
        <Button
          size="sm" disabled={busy}
          onClick={async () => {
            setBusy(true);
            const r = await turnOnPush(uid);
            setBusy(false);
            if (!r.ok) { toast({ variant: "destructive", title: r.error }); later(); return; }
            toast({ variant: "success", title: "Notifications turned on on this device." });
            setShow(false);
          }}
        >
          Turn On
        </Button>
      </div>
    </div>
  );
}
