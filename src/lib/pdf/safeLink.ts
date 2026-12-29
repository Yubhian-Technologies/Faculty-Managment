import { unsafeLinkProblem } from "@/lib/research/inputRules";

// Links and image sources that end up inside generated PDF / print HTML (the R&D resume and anything built on its helpers).
// The resume HTML is assembled on the server from stored profile data and then rendered in the browser, where every <a href>
// also becomes a clickable PDF link annotation - so a stored value is never put into an attribute as it is. `esc()` escapes
// & < > only; a value with a double quote could break out of the attribute, and a `javascript:` / `data:` / `file:` value
// would be a live link. These helpers decide what may be emitted at all.

// Whitespace and control characters (a browser ignores them inside a scheme: "java\tscript:"), invisible / bidi characters,
// and the characters that end or open an attribute or a tag. None of them belongs in a real web address.
const FORBIDDEN = /[\u0000-\u0020\u007f-\u009f\u00ad\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff"<>`\\]/;
// A host typed without its scheme: labels, a dot, a 2+ character ending ("doi.org/10.1007/x", "www.springer.com").
const BARE_HOST = /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z0-9-]{2,}(?::\d{1,5})?(?:[/?#].*)?$/i;
const DATA_IMAGE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i;
const MAX_DATA_IMAGE = 3_000_000;

/**
 * The link as an absolute http(s) address that is safe to put in an `href`, or null (the link is then left out of the document).
 * A bare host gets https:// in front of it, the same reading the pages give it (externalHref), so it is clickable in the PDF too.
 * Refused: every other scheme (javascript:, data:, vbscript:, file:, blob:, ftp:, mailto:, ...) however it is disguised, malformed
 * addresses ("http:evil", "https:///x", "https://"), whitespace / control / invisible characters, quotes and angle brackets, an
 * address with a user name or password in it, and anything over 2048 characters. The link's own text is returned unchanged
 * (not re-encoded), so a valid stored link renders exactly as before.
 */
export function safeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (!value) return null;
  if (unsafeLinkProblem(value) !== null) return null; // another scheme, a malformed http(s) address, too long
  if (FORBIDDEN.test(value)) return null;

  let candidate: string;
  if (/^https?:\/\//i.test(value)) candidate = value;
  else if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null; // some other scheme
  else if (BARE_HOST.test(value)) candidate = `https://${value}`;
  else return null; // "ds", "my book", a relative path: not an address

  let url: URL;
  try { url = new URL(candidate); } catch { return null; }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (!url.hostname || url.username || url.password) return null;
  return candidate;
}

/** An `<img src>`: a safe http(s) address, or a small base64 PNG / JPEG / WebP / GIF data image (never SVG). Null otherwise. */
export function safeImageSrc(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim();
  if (DATA_IMAGE.test(value)) return value.length <= MAX_DATA_IMAGE ? value : null;
  return safeHttpUrl(value);
}

/** HTML-escapes a value for use inside a double- or single-quoted attribute. */
export function escAttr(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** `<a href target="_blank">inner</a>` for a stored link, or "" when the link is not a safe web address. `inner` is trusted markup. */
export function safeAnchor(url: unknown, inner: string, style = ""): string {
  const href = safeHttpUrl(url);
  if (!href) return "";
  return `<a href="${escAttr(href)}" target="_blank"${style ? ` style="${style}"` : ""}>${inner}</a>`;
}
