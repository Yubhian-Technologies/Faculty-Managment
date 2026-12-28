import { normalizeIsbn } from "@/lib/publications/isbn";
import type { PublicationType } from "@/types";

/**
 * "Is this publication already recorded?" - refused when a save would add a
 * duplicate, and warned about on records that already are one.
 *
 * What identifies a publication depends on its type, so the identifiers are
 * compared TOGETHER, never one at a time:
 *
 *   JOURNAL                  ISSN + DOI   (the ISSN alone is the whole journal)
 *   CONFERENCE, BOOK_CHAPTER ISBN + DOI   (the ISBN alone is the whole volume -
 *                                          every paper of a proceedings and
 *                                          every chapter of a book shares it)
 *   TEXT_BOOK                ISBN         (here the ISBN IS the work)
 *
 * A record missing either half of its pair is not compared: an ISSN on its own
 * would flag a second paper in the same journal, which is normal output.
 *
 * The same pair is looked for across the whole college, so a paper X recorded
 * is found when Y adds it again even if X never linked Y as a co-author
 * (`internalAuthorUids` is set only for authors matched to an Employee ID).
 *
 * A save that would INTRODUCE a duplicate is refused (see duplicateRefusal); one
 * that keeps a pair the record already held is never re-judged, and nothing
 * already stored is cleared or rewritten - old duplicates are only pointed out.
 */

/** Hyphens and whitespace, which are formatting in an ISSN as in an ISBN. */
const ISSN_FORMATTING = /[\s-]+/g;

/** An ISSN's eight characters, the last of which may be X. */
export function normalizeIssn(raw: string | null | undefined): string {
  return (raw ?? "").replace(ISSN_FORMATTING, "").toUpperCase();
}

/**
 * The bare DOI, however it was written.
 *
 * The same DOI reaches this field as "10.1109/sp.2009.33",
 * "https://doi.org/10.1109/sp.2009.33" and "doi: 10.1109/SP.2009.33" - the
 * form's own DOI fetch box accepts the bare form while Crossref citations
 * carry the full link. DOIs are case-insensitive by specification.
 */
export function normalizeDoi(raw: string | null | undefined): string {
  return (raw ?? "")
    .trim()
    .replace(/^doi:\s*/i, "")
    .replace(/^(https?:\/\/)?(dx\.)?doi\.org\//i, "")
    .replace(/\/+$/, "")
    .toLowerCase();
}

/** The identifying fields of a publication, as stored in `details`. */
export interface Identifiers {
  type?: PublicationType | string | null;
  doi?: string | null;
  isbnNumber?: string | null;
  issnNumber?: string | null;
}

interface Identity {
  /** Equal keys = the same publication. */
  key: string;
  /** How the pair is named in a message: "ISSN and DOI". */
  label: string;
  /** The values as typed, for the message: "ISSN 1003-2169 and DOI 10.1007/x". */
  shown: string;
  /** Whether `shown` names one value or two, for "is" / "are". */
  plural: boolean;
}

/** The type's identifying pair, or null when it is incomplete (then nothing is compared). */
export function identityOf(p: Identifiers): Identity | null {
  const doi = normalizeDoi(p.doi);
  const t = (v: string | null | undefined) => (v ?? "").trim();
  switch (p.type) {
    case "JOURNAL": {
      const issn = normalizeIssn(p.issnNumber);
      if (!issn || !doi) return null;
      return { key: `JOURNAL|${issn}|${doi}`, label: "ISSN and DOI", shown: `ISSN ${t(p.issnNumber)} and DOI ${t(p.doi)}`, plural: true };
    }
    case "CONFERENCE":
    case "BOOK_CHAPTER": {
      const isbn = normalizeIsbn(p.isbnNumber);
      if (!isbn || !doi) return null;
      // One key space for both: a chapter filed as a conference paper (or the
      // other way round) is still the same work.
      return { key: `ISBN_DOI|${isbn}|${doi}`, label: "ISBN and DOI", shown: `ISBN ${t(p.isbnNumber)} and DOI ${t(p.doi)}`, plural: true };
    }
    case "TEXT_BOOK": {
      const isbn = normalizeIsbn(p.isbnNumber);
      if (!isbn) return null;
      return { key: `TEXT_BOOK|${isbn}`, label: "ISBN", shown: `ISBN ${t(p.isbnNumber)}`, plural: false };
    }
    default:
      return null;
  }
}

/** A stored publication, as the lists already hold it. */
export interface StoredPublication {
  id: string;
  uid?: string;
  title?: string;
  ownerName?: string;
  internalAuthorUids?: string[];
  details?: Identifiers | null;
}

/**
 * Records grouped by identity key (a HashMap). Looking a key up is constant time, where filtering the whole college
 * for every record judged made a list or a bulk import cost (records x college). Each group keeps the order of `college`,
 * so the warnings read exactly as they do from a filter.
 */
export type KeyIndex = Map<string, StoredPublication[]>;

/** `keys` (record id -> key, already worked out) saves computing each identity twice. */
export function indexByIdentity(college: readonly StoredPublication[], keys?: Map<string, string | null>): KeyIndex {
  const index: KeyIndex = new Map();
  for (const r of college) addToIdentityIndex(index, r, keys?.has(r.id) ? keys.get(r.id) ?? null : undefined);
  return index;
}

/** Adds one record (a row accepted in a bulk import, say) to an index. `key` skips recomputing it. */
export function addToIdentityIndex(index: KeyIndex, rec: StoredPublication, key?: string | null): void {
  const k = key !== undefined ? key : identityOf(rec.details ?? {})?.key ?? null;
  if (!k) return;
  const group = index.get(k);
  if (group) group.push(rec); else index.set(k, [rec]);
}

/** Records grouped by their bare DOI, for the early DOI warning. */
export function indexByDoi(college: readonly StoredPublication[]): KeyIndex {
  const index: KeyIndex = new Map();
  for (const r of college) {
    const d = normalizeDoi(r.details?.doi);
    if (!d) continue;
    const group = index.get(d);
    if (group) group.push(r); else index.set(d, [r]);
  }
  return index;
}

/** `"Title"`, or a plain fallback for a record saved without one. */
function nameOf(rec: StoredPublication): string {
  const title = rec.title?.trim();
  return title ? `"${title}"` : "another publication";
}

/**
 * Every warning for one publication against the whole college's records:
 *
 *   - on its own profile (records the person submitted, or that list them as
 *     an internal co-author): "<pair> are already recorded on <title>";
 *   - on anyone else's profile: "already recorded by <name> as <title>".
 *
 * `keys` lets a caller judging many records work out each identity once.
 */
export function publicationWarnings(
  incoming: Identifiers,
  college: StoredPublication[],
  profileUid: string,
  opts: { excludeId?: string; keys?: Map<string, string | null>; index?: KeyIndex } = {}
): string[] {
  const mine = identityOf(incoming);
  if (!mine) return [];

  const keyOf = (r: StoredPublication) =>
    opts.keys?.has(r.id) ? opts.keys.get(r.id) ?? null : identityOf(r.details ?? {})?.key ?? null;
  // With an index (built once from `college`) the records sharing the key are one lookup away.
  const matches = opts.index
    ? (opts.index.get(mine.key) ?? []).filter((r) => r.id !== opts.excludeId)
    : college.filter((r) => r.id !== opts.excludeId && keyOf(r) === mine.key);
  return describeMatches(matches, profileUid, mine);
}

/**
 * The early warning shown when a DOI is fetched, before anything else is filled
 * in: a DOI names one work, so it is compared on its own here, whatever the
 * record's type. It only warns - what is refused on save is still the type's
 * pair (identityOf).
 */
export function doiWarnings(
  doi: string | null | undefined,
  college: StoredPublication[],
  profileUid: string,
  opts: { excludeId?: string; doiIndex?: KeyIndex } = {}
): string[] {
  const wanted = normalizeDoi(doi);
  if (!wanted) return [];
  const matches = opts.doiIndex
    ? (opts.doiIndex.get(wanted) ?? []).filter((r) => r.id !== opts.excludeId)
    : college.filter((r) => r.id !== opts.excludeId && normalizeDoi(r.details?.doi) === wanted);
  return describeMatches(matches, profileUid, { shown: `DOI ${wanted}`, label: "DOI", plural: false });
}

/** The wording for the records found, split by whose profile they are on. */
function describeMatches(
  matches: StoredPublication[],
  profileUid: string,
  mine: Pick<Identity, "shown" | "label" | "plural">
): string[] {
  if (matches.length === 0) return [];

  const onProfile = (r: StoredPublication) => r.uid === profileUid || (r.internalAuthorUids ?? []).includes(profileUid);
  const own = matches.filter(onProfile);
  const elsewhere = matches.filter((r) => !onProfile(r));
  const more = (n: number) => (n > 1 ? ` and ${n - 1} more` : "");

  const warnings: string[] = [];
  if (own.length > 0) {
    const first = own[0];
    const by = first.uid && first.uid !== profileUid && first.ownerName ? `, submitted by ${first.ownerName}` : "";
    warnings.push(`${mine.shown} ${mine.plural ? "are" : "is"} already recorded on ${nameOf(first)}${by}${more(own.length)}.`);
  }
  if (elsewhere.length > 0) {
    const first = elsewhere[0];
    const who = first.ownerName?.trim() || "another staff member";
    warnings.push(`This publication is already recorded by ${who} as ${nameOf(first)} (same ${mine.label})${more(elsewhere.length)}.`);
  }
  return warnings;
}

/**
 * The same warnings for records ALREADY stored - in every college, whenever
 * they were saved - so an old duplicate is pointed out wherever it is listed,
 * not only when it is next saved.
 *
 * Each record is judged against the profile it belongs to: `profileUid` when
 * given, otherwise its own submitter. `college` is every publication of the
 * college; `pubs` (default: all of them) are the records to judge.
 */
export function repeatWarningsByRecord(
  college: StoredPublication[], profileUid?: string, pubs: StoredPublication[] = college
): Map<string, string[]> {
  // Each identity worked out once, not once per comparison, and grouped once so each record is judged by a lookup.
  const keys = new Map(college.map((r) => [r.id, identityOf(r.details ?? {})?.key ?? null]));
  const index = indexByIdentity(college, keys);
  const result = new Map<string, string[]>();
  for (const p of pubs) {
    const owner = profileUid ?? p.uid;
    if (!owner || !p.details) continue;
    const warnings = publicationWarnings(p.details, college, owner, { excludeId: p.id, keys, index });
    if (warnings.length) result.set(p.id, warnings);
  }
  return result;
}

/**
 * The refusal for a save, or null when it may go ahead.
 *
 * Only an identity this save INTRODUCES is judged: a record being edited whose
 * pair is unchanged is never re-judged, so one that was already a duplicate
 * (saved before any check existed) can still have its other fields corrected.
 * The same rule the ISBN format guard follows for values it never validated.
 */
export function duplicateRefusal(
  incoming: Identifiers,
  previous: Identifiers | null | undefined,
  college: StoredPublication[],
  profileUid: string,
  opts: { excludeId?: string; index?: KeyIndex } = {}
): string | null {
  const mine = identityOf(incoming);
  if (!mine) return null;
  if (previous && identityOf(previous)?.key === mine.key) return null;
  const warnings = publicationWarnings(incoming, college, profileUid, opts);
  return warnings.length > 0 ? warnings.join(" ") : null;
}

/** A bulk-import row (or any record saved without `details`), as stored flat. */
export interface FlatPublication {
  venueType?: string | null;
  isbnIssn?: string | null;
  driveLink?: string | null;
  citation?: string | null;
}

/** A DOI inside free text or a link: "doi: https://doi.org/10.1/x." -> "10.1/x". */
const DOI_IN_TEXT = /10\.\d{4,9}\/[^\s"<>]+/i;

/**
 * The identifying fields of a record that carries no `details` - one made by
 * the bulk import, which stores a citation, a link and a single "ISBN / ISSN"
 * column instead of the form's fields. Without this such a record would be
 * invisible to the duplicate check, as the new record and as the one it
 * duplicates. Returns no type (so nothing is compared) when the sheet did not
 * say whether it is a journal, conference, chapter or book.
 */
export function identifiersFromFlat(r: FlatPublication): Identifiers {
  const v = (r.venueType ?? "").toLowerCase();
  const type: PublicationType | undefined =
    /text\s*book/.test(v) ? "TEXT_BOOK"
    : /chapter/.test(v) ? "BOOK_CHAPTER"
    : /conference|proceeding/.test(v) ? "CONFERENCE"
    : /journal/.test(v) ? "JOURNAL"
    : undefined;
  const doi = (r.driveLink ?? "").match(DOI_IN_TEXT)?.[0] ?? (r.citation ?? "").match(DOI_IN_TEXT)?.[0];
  const code = (r.isbnIssn ?? "").trim();
  return {
    type,
    doi: doi?.replace(/[.,;)\]]+$/, ""),
    ...(type === "JOURNAL" ? { issnNumber: code } : { isbnNumber: code }),
  };
}
