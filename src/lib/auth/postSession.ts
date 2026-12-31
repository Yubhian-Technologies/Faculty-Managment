// One shared POST /api/auth/session for the browser. Every component that uses `useAuth` listens for the Firebase
// sign-in, so one page load used to post the same ID token several times. Callers with the same token within a
// minute now share one request; each gets its own copy of the response. A failed request is never reused.

const TTL_MS = 60_000;

let cached: { at: number; token: string; res: Promise<Response> } | null = null;

export function postSession(token: string): Promise<Response> {
  const now = Date.now();
  if (!cached || cached.token !== token || now - cached.at > TTL_MS) {
    const entry = {
      at: now,
      token,
      res: fetch("/api/auth/session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      }),
    };
    cached = entry;
    entry.res.then(
      (r) => { if (!r.ok && cached === entry) cached = null; },
      () => { if (cached === entry) cached = null; },
    );
  }
  return cached.res.then((r) => r.clone());
}

/** Call wherever the session cookie is cleared, so the next sign-in sets it again. */
export function forgetPostedSession(): void {
  cached = null;
}
