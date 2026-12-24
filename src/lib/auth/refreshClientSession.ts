"use client";

import { signOut } from "firebase/auth";
import { auth } from "@/lib/firebase/client";
import { useAuthStore } from "@/store/authStore";
import { toast } from "@/hooks/useToast";

let refreshInFlight: Promise<boolean> | null = null;
let signingOut = false;

/** Ends this browser's session: server cookie, Firebase sign-in and the local store. */
export async function endSessionNow(message = "Your session was ended - sign in again."): Promise<void> {
  if (signingOut) return;
  signingOut = true;
  try {
    toast({ variant: "destructive", title: message });
    try { await fetch("/api/auth/session", { method: "DELETE" }); } catch { /* best effort */ }
    try { await signOut(auth); } catch { /* best effort */ }
    useAuthStore.getState().logout();
  } finally {
    signingOut = false;
  }
}

/**
 * Silently refreshes the httpOnly `fms-session` cookie from the active Firebase user.
 * Coalesces concurrent callers into one token-refresh + `/api/auth/session` call.
 * Returns true if the server session cookie was renewed, false if the user is signed out.
 */
export async function refreshServerSession(): Promise<boolean> {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const current = auth.currentUser;
      if (!current) {
        await endSessionNow("Your session has expired. Sign in again to continue.");
        return false;
      }
      const token = await current.getIdToken(true);
      const res = await fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      if (res.status === 401) {
        const body = (await res.json().catch(() => ({}))) as { code?: string };
        await endSessionNow(
          body.code === "SESSION_REVOKED"
            ? "Your login details were changed - sign in again."
            : "Your session has expired. Sign in again to continue."
        );
        return false;
      }
      return res.ok;
    } catch {
      return false;
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

/**
 * Wrapper around `fetch` that handles an expired 1h `fms-session` cookie transparently:
 * if the server answers 401 while the Firebase client is still signed in, refreshes the
 * session cookie once and retries the request.
 */
export async function fetchWithSessionRefresh(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const res = await fetch(input, init);
  if (res.status !== 401) return res;
  const refreshed = await refreshServerSession();
  if (!refreshed) return res;
  return fetch(input, init);
}
