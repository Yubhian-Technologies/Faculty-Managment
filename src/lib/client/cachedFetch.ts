// GET requests that a screen repeats on every visit (lists, dropdown data), reused for a short time so that
// Back does not read everything again. `cachedFetch(url)` answers with a normal Response, exactly like fetch().
//
// Kept correct by one rule, so no save can be missed: ANY other request to /api/ made by this tab (POST, PUT,
// PATCH, DELETE) empties the whole cache - before it is sent and again when it answers. Another person's change
// can take up to the reuse time to appear; pressing Load calls clearCachedFetches().
// Failed requests are never kept. The cache lives in the app's query client, which is cleared on sign-out.

import { queryClient } from "@/lib/queryClient";
import { useAuthStore } from "@/store/authStore";
import { useWorkContextStore } from "@/store/workContextStore";

const KEY = "cached-fetch";
/** Root key of the screens' shared queries (hooks/useApiQuery.ts). */
export const API_QUERY_KEY = "api";
/** Writes the app sends on its own (sign-in, alerts marked read): they change no list, so nothing is read again. */
const BACKGROUND_WRITES = /\/api\/(auth|push|college\/notifications)(\/|\?|$)/;
export const LIST_REUSE_MS = 2 * 60_000;
/** Courses, academic years: change rarely. */
export const REFERENCE_REUSE_MS = 5 * 60_000;

interface Stored { status: number; body: string }

export function clearCachedFetches(): void {
  queryClient.removeQueries({ queryKey: [KEY] });
}

/** Arrange Order: the screen already shows the new order, and reading it back between two quick moves would undo the second. */
const SHOWN_ALREADY = /\/api\/college\/(faculty|supporting-staff)-order(\/|\?|$)/;

/** Marks every shared query out of date: those on screen are read again, the others when next opened. */
function expireApiQueries(url: string): void {
  queryClient.removeQueries({ queryKey: [API_QUERY_KEY], type: "inactive" });
  void queryClient.invalidateQueries({ queryKey: [API_QUERY_KEY], refetchType: SHOWN_ALREADY.test(url) ? "none" : "active" });
}

const toResponse = (s: Stored) => new Response(s.body, { status: s.status, headers: { "Content-Type": "application/json" } });

/** A failed answer travels as an error, so the query client does not keep it. */
class NotKept extends Error {
  constructor(readonly answer: Stored) { super("not kept"); }
}

export async function cachedFetch(url: string, reuseMs: number = LIST_REUSE_MS): Promise<Response> {
  // Who is asking, and as what: a person working as another role must never get the previous role's answer.
  const uid = useAuthStore.getState().user?.uid ?? "";
  const workingAs = JSON.stringify(useWorkContextStore.getState().chosen?.[uid] ?? "");
  try {
    return toResponse(await queryClient.fetchQuery({
      queryKey: [KEY, uid, workingAs, url],
      staleTime: reuseMs,
      retry: false,
      queryFn: async (): Promise<Stored> => {
        const res = await fetch(url);
        const answer = { status: res.status, body: await res.text() };
        if (!res.ok) throw new NotKept(answer);
        return answer;
      },
    }));
  } catch (err) {
    if (err instanceof NotKept) return toResponse(err.answer);
    throw err;
  }
}

const urlOf = (input: RequestInfo | URL): string => (typeof input === "string" ? input : "href" in input ? input.href : input.url);

const isApiWrite = (input: RequestInfo | URL, init?: RequestInit): boolean => {
  const method = (init?.method ?? (typeof input === "object" && "method" in input ? input.method : "GET")).toUpperCase();
  if (method === "GET" || method === "HEAD") return false;
  const url = urlOf(input);
  return url.startsWith("/api/") || url.includes("/api/");
};

type WatchedWindow = Window & { __fmsCachedFetchWatch?: boolean };

// Installed when this module first loads in a browser - nothing can be cached before that.
if (typeof window !== "undefined" && !(window as WatchedWindow).__fmsCachedFetchWatch) {
  (window as WatchedWindow).__fmsCachedFetchWatch = true;
  const send = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (!isApiWrite(input, init)) return send(input, init);
    clearCachedFetches();
    try {
      return await send(input, init);
    } finally {
      clearCachedFetches(); // a list asked for while the save was running may hold the old rows
      if (!BACKGROUND_WRITES.test(urlOf(input))) expireApiQueries(urlOf(input)); // after the save: a query running during it is restarted
    }
  };
}
