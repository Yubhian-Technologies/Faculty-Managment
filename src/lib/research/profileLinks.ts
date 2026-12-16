import { externalHref } from "@/lib/publications/externalHref";

// A researcher ID is stored as the bare number the person typed ("0000-0002-...",
// "57190000000"), which says nothing a reviewer can click. These turn each one
// into the address of that person's own page on the service, so verifying a
// claim is one click rather than a search.
//
// A value that is already an address (people paste the whole profile URL into
// these boxes) is used as it is.

export type ResearchIdKind = "orcid" | "scopus" | "researcherId" | "googleScholar" | "irins";

const BUILDERS: Record<ResearchIdKind, (id: string) => string | null> = {
  orcid: (id) => `https://orcid.org/${encodeURIComponent(id)}`,
  scopus: (id) => `https://www.scopus.com/authid/detail.uri?authorId=${encodeURIComponent(id)}`,
  researcherId: (id) => `https://www.webofscience.com/wos/author/rid/${encodeURIComponent(id)}`,
  googleScholar: (id) => `https://scholar.google.com/citations?user=${encodeURIComponent(id)}`,
  // IRINS profiles live on each institution's own IRINS site, so an ID alone
  // names no address: only a pasted link can be opened.
  irins: () => null,
};

/** The address that opens this person's profile, or null when none can be made. */
export function profileLinkFor(kind: ResearchIdKind, raw: string | null | undefined): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return value;
  // "orcid.org/0000-..." and similar bare hosts.
  if (/^[^\s/]+\.[^\s/]+\//.test(value)) return externalHref(value);
  if (/\s/.test(value)) return null;
  return BUILDERS[kind](value);
}
