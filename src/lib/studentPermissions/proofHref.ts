import { proofObjectOf } from "./rules";

// The address a screen opens a proof file at: always through the signed-in route, never the stored storage link. Pure, so
// the screens can use it. A link that is not one of our uploads (very old data) is left as it is.
export function proofHref(url: string, requestId?: string): string {
  if (!proofObjectOf(url)) return url;
  return `/api/college/student-permissions/proof?file=${encodeURIComponent(url)}${requestId ? `&request=${encodeURIComponent(requestId)}` : ""}`;
}
