/** Sets one new password on several Supporting Staff logins, through the single reset route (its guards and audit apply to each). */

export interface ResetTarget { id: string; name: string }
export interface ResetFailure extends ResetTarget { error: string }

const AT_A_TIME = 5;
const FALLBACK = "Unable to reset the password. Try again.";

async function resetOne(target: ResetTarget, password: string): Promise<ResetFailure | null> {
  try {
    const res = await fetch(`/api/college/supporting-staff/${target.id}/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password }),
    });
    if (res.ok) return null;
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    return { ...target, error: json.error || FALLBACK };
  } catch {
    return { ...target, error: FALLBACK };
  }
}

/** The ones that could not be reset; empty when every password was set. */
export async function bulkResetPasswords(targets: ResetTarget[], password: string): Promise<ResetFailure[]> {
  const failures: ResetFailure[] = [];
  for (let i = 0; i < targets.length; i += AT_A_TIME) {
    const results = await Promise.all(targets.slice(i, i + AT_A_TIME).map((t) => resetOne(t, password)));
    failures.push(...results.filter((r): r is ResetFailure => r !== null));
  }
  return failures;
}
