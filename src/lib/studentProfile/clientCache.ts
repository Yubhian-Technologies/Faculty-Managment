// The browser keeps a fetched Student Profile for two minutes, so View then Download fetches it once.
// Memory only; emptied on sign-out (authStore.logout).
const KEEP_MS = 2 * 60 * 1000;
const kept = new Map<string, { at: number; data: unknown }>();

export async function cachedProfile<T>(studentId: string, load: () => Promise<T>, now = Date.now): Promise<T> {
  const hit = kept.get(studentId);
  if (hit && now() - hit.at < KEEP_MS) return hit.data as T;
  const data = await load(); // a failure is thrown on and nothing is kept
  kept.set(studentId, { at: now(), data });
  return data;
}

export const clearProfileCache = () => kept.clear();
