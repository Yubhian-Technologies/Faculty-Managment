"use client";

import { useEffect } from "react";
import { signOut } from "firebase/auth";
import { auth } from "@/lib/firebase/client";
import { useAuthStore } from "@/store/authStore";
import { toast } from "@/hooks/useToast";

// Every 5 minutes while the tab is visible (was every minute - the most-called API, ~14K a day), and when the tab
// comes back into view / gets focus, but never more than once a minute: a login signed out everywhere still ends
// here within minutes, without a request on every window switch.
const POLL_MS = 5 * 60_000;
const MIN_GAP_MS = 60_000;

/** Ends this browser's session: server cookie, Firebase sign-in and the local store. */
export async function endSessionNow(message = "Your session was ended - sign in again."): Promise<void> {
  toast({ variant: "destructive", title: message });
  try { await fetch("/api/auth/session", { method: "DELETE" }); } catch { /* best effort */ }
  try { await signOut(auth); } catch { /* best effort */ }
  useAuthStore.getState().logout();
}

// Signs this device out when the login was signed out everywhere (api/auth/session-check answers 401 SESSION_REVOKED):
// polled every 5 minutes and when the tab becomes visible again (at most once a minute). Mounted once, in the dashboard layout. Network errors
// and any other answer never sign anyone out.
export function useSessionRevocationWatch(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let last = 0;
    async function check() {
      if (stopped || document.visibilityState === "hidden") return;
      if (Date.now() - last < MIN_GAP_MS) return;
      last = Date.now();
      try {
        const res = await fetch("/api/auth/session-check", { cache: "no-store" });
        if (res.status !== 401) return;
        const body = (await res.json().catch(() => ({}))) as { code?: string };
        if (body.code === "SESSION_REVOKED" && !stopped) {
          stopped = true;
          await endSessionNow("Your login details were changed - sign in again.");
        }
      } catch { /* offline / transient - try again next time */ }
    }
    const timer = window.setInterval(() => void check(), POLL_MS);
    const onVisible = () => { if (document.visibilityState === "visible") void check(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [enabled]);
}
