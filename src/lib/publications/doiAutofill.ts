import { isValidIsbn } from "@/lib/publications/isbn";
import type { PublicationAuthor, PublicationDetails, PublicationType } from "@/types";

// DOI autofill for the R&D publication form: the Crossref lookup, the plain-text clean-up of what it returns, and the rule for
// which fetched values may land in the form. Pure functions (the fetch is injectable) so the race / timeout / markup cases are tested.

/** How long the Crossref lookup may take before it is given up. */
export const DOI_FETCH_TIMEOUT_MS = 10_000;

/** The lookup took too long (or was cancelled by the caller). */
export class DoiFetchTimeout extends Error {
  constructor() { super("DOI_FETCH_TIMEOUT"); }
}

// What Crossref calls a record, in our terms. Only the shapes this form can actually hold; anything else (a dataset, a
// preprint, a posted item) leaves the type alone for whoever is filling the form to decide.
const CROSSREF_TYPES: Record<string, PublicationType> = {
  "journal-article": "JOURNAL",
  "proceedings-article": "CONFERENCE",
  "book-chapter": "BOOK_CHAPTER",
  "book-part": "BOOK_CHAPTER",
  "book-section": "BOOK_CHAPTER",
  book: "TEXT_BOOK",
  monograph: "TEXT_BOOK",
  "reference-book": "TEXT_BOOK",
  "edited-book": "TEXT_BOOK",
};

// An ISSN is eight characters, always printed as two groups of four ("1234-5678"). The eighth is a check digit that can be X
// (its stand-in for 10). Applied on every keystroke, so the stored value carries the hyphen however it was keyed.
export function formatIssn(raw: string): string {
  let out = "";
  for (const ch of raw.toUpperCase().replace(/[^0-9X]/g, "")) {
    if (out.length >= 8) break;
    if (ch === "X" && out.length !== 7) continue;
    out += ch;
  }
  return out.length > 4 ? `${out.slice(0, 4)}-${out.slice(4)}` : out;
}

// Accept a pasted link as well as a bare DOI.
export function toBareDoi(doi: string): string {
  return doi.trim().replace(/^(?:https?:\/\/)?(?:dx\.)?doi\.org\//i, "").replace(/^doi:\s*/i, "");
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

/**
 * Crossref titles carry JATS / HTML markup ("<i>Escherichia coli</i>", "H<sub>2</sub>O", "&amp;"). The form holds plain text:
 * tags are removed (script / style with their content), entities are decoded once, whitespace is collapsed. Not a string = "".
 */
export function plainCrossrefText(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const noTags = raw
    .replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<\/?[a-z][^>]*>/gi, "");
  const decoded = noTags.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body: string) => {
    if (body[0] === "#") {
      const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
  return decoded.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\ufeff]/g, " ").replace(/\s+/g, " ").trim();
}

const asObject = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const firstText = (v: unknown): string => plainCrossrefText(Array.isArray(v) ? v[0] : "");
const textList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);

// A book record can list several ISBNs (print, electronic, one per edition). Take the first that is a real ISBN, print before
// electronic, so the form is never prefilled with a value it would then refuse to submit.
function crossrefIsbn(m: Record<string, unknown>): string | undefined {
  const typed = (Array.isArray(m["isbn-type"]) ? m["isbn-type"] : []).map(asObject).filter((t): t is Record<string, unknown> => !!t);
  const val = (t: Record<string, unknown>) => (typeof t.value === "string" ? t.value : "");
  const candidates = [
    ...typed.filter((t) => t.type === "print").map(val),
    ...typed.filter((t) => t.type !== "print").map(val),
    ...textList(m.ISBN),
  ].map((v) => v.replace(/^.*(?:\/isbn\/|urn:isbn:)/i, "").trim());
  return candidates.find((v) => isValidIsbn(v));
}

/** Turns a Crossref `works` message into the form fields it can fill; null when it is not a usable record. */
export function crossrefToPatch(message: unknown, bareDoi: string, type: PublicationType): Partial<PublicationDetails> | null {
  const m = asObject(message);
  if (!m) return null;

  const resolved = CROSSREF_TYPES[String(m.type ?? "")] ?? type;
  const venueName = firstText(m["container-title"]);
  const dateParts = asObject(m["published-print"]) ?? asObject(m["published-online"]) ?? asObject(m.issued);
  const firstParts = Array.isArray(dateParts?.["date-parts"]) ? (dateParts?.["date-parts"] as unknown[])[0] : undefined;
  const [yearRaw, monthRaw] = Array.isArray(firstParts) ? firstParts : [];
  const year = typeof yearRaw === "number" && yearRaw >= 1000 && yearRaw <= 9999 ? yearRaw : undefined;
  const month = typeof monthRaw === "number" && monthRaw >= 1 && monthRaw <= 12 ? monthRaw : 1;

  const authors = (Array.isArray(m.author) ? m.author : []).map(asObject).filter((a): a is Record<string, unknown> => !!a)
    .map((a, i): PublicationAuthor => ({
      name: [plainCrossrefText(a.given), plainCrossrefText(a.family)].filter(Boolean).join(" "),
      category: i === 0 ? "FIRST_AUTHOR" : "CO_AUTHOR",
      authorType: "FACULTY",
      isInternal: false,
      affiliationCollegeId: "OTHERS",
      affiliationCollegeName: Array.isArray(a.affiliation) ? plainCrossrefText(asObject(a.affiliation[0])?.name) : "",
    }))
    .filter((a) => a.name);

  const title = firstText(m.title);
  const publisher = plainCrossrefText(m.publisher);
  const issn = textList(m.ISSN)[0];
  const isbn = crossrefIsbn(m);
  const url = typeof m.URL === "string" && /^https?:\/\//i.test(m.URL.trim()) ? m.URL.trim() : "";
  return {
    doi: typeof m.DOI === "string" && m.DOI.trim() ? m.DOI.trim() : bareDoi,
    ...(title ? { title } : {}),
    ...(publisher ? { publisherName: publisher } : {}),
    ...(resolved !== type ? { type: resolved } : {}),
    ...(venueName && resolved === "JOURNAL" ? { journalName: venueName } : {}),
    ...(venueName && resolved === "CONFERENCE" ? { conferenceName: venueName } : {}),
    ...(venueName && resolved === "BOOK_CHAPTER" ? { bookName: venueName } : {}),
    // Through the same formatter the field uses - a DOI lookup can hand back an ISSN without its hyphen.
    ...(issn ? { issnNumber: formatIssn(issn) } : {}),
    ...(isbn ? { isbnNumber: isbn } : {}),
    ...(year ? { monthYearOfPublication: `${year}-${String(month).padStart(2, "0")}` } : {}),
    ...(url ? { publishedPaperLink: url } : {}),
    ...(authors.length > 0 ? { authors } : {}),
  };
}

/**
 * Looks the DOI up in Crossref. Null = not found / not a usable record. Throws DoiFetchTimeout after `timeoutMs` or when
 * `signal` is aborted, and the underlying error for a network failure (the caller shows one message for both).
 */
export async function fetchDoiMetadata(
  doi: string,
  type: PublicationType,
  opts: { fetchImpl?: typeof fetch; timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<Partial<PublicationDetails> | null> {
  const bareDoi = toBareDoi(doi);
  const doFetch = opts.fetchImpl ?? fetch;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, opts.timeoutMs ?? DOI_FETCH_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  if (opts.signal?.aborted) controller.abort();
  else opts.signal?.addEventListener("abort", onCallerAbort, { once: true });
  try {
    if (controller.signal.aborted) throw new DoiFetchTimeout();
    const res = await doFetch(`https://api.crossref.org/works/${encodeURIComponent(bareDoi)}`, { signal: controller.signal });
    if (!res.ok) return null;
    let json: unknown;
    try { json = await res.json(); } catch { return null; } // not JSON
    return crossrefToPatch(asObject(json)?.message, bareDoi, type);
  } catch (err) {
    if (controller.signal.aborted || timedOut) throw new DoiFetchTimeout();
    throw err;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onCallerAbort);
  }
}

// What a venue-specific key means only for the type the lookup was made for.
const TYPE_BOUND_KEYS: (keyof PublicationDetails)[] = ["journalName", "conferenceName", "bookName", "issnNumber", "isbnNumber"];
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The part of a fetched patch that may be written into the form NOW: a field takes the fetched value only if it still holds
 * what it held when the lookup started (`started`). A field the person typed in, picked or cleared meanwhile is theirs and is
 * left alone. If they changed the type while waiting, the venue / ISSN / ISBN values (meant for the old type) are dropped too.
 */
export function applicableDoiPatch(
  started: PublicationDetails,
  current: PublicationDetails,
  patch: Partial<PublicationDetails>,
): Partial<PublicationDetails> {
  const typeChanged = !same(started.type, current.type);
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(patch) as (keyof PublicationDetails)[]) {
    if (typeChanged && TYPE_BOUND_KEYS.includes(key)) continue;
    if (!same(started[key], current[key])) continue;
    out[key] = patch[key];
  }
  return out as Partial<PublicationDetails>;
}
