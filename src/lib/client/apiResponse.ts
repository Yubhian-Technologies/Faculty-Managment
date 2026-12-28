// Reading a failed API answer without tripping on an HTML page. Our routes always answer with JSON, so an HTML body
// (a hosting error page, a gateway timeout, a page from an older deploy) means the request never reached the route's
// own error handling: res.json() on it throws "Unexpected token '<'", which is what people used to see.

/** The JSON body of a response, or null when it is not JSON (an HTML error page, an empty body). */
export async function readJsonOrNull<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

/** A failed answer that is not ours (no JSON) and is a server-side failure: worth one more try for a request that is safe to repeat. */
export const isTransientFailure = (status: number, body: unknown): boolean => body === null && status >= 500;

/** What to show when the server answered with something that is not JSON. */
export const unexpectedResponseMessage = (action: string, status: number): string =>
  `Unable to ${action}. The server returned an unexpected response (${status}). Try again; if it continues, contact the administrator.`;
