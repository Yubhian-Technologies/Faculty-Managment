// A faculty member's canonical display name - used everywhere the app shows
// or refers to them by name (profile pages, lists, PDFs, notifications,
// teaching assignment/section records, login accounts). Full Name (as per
// SSC) - legalName - is the ONLY identity/display name. Name (as per PAN)
// (nameAsPerPan) is an optional statutory detail, independent of legalName
// like nameAsPerAadhar, and is never used as a display fallback.
//
// Name-case standard (lib/names/personName.ts, the same for every college): the name is UPPER CASE, the
// admin-curated Honorific (colleges/{id}/honorifics) is one of MR. / MRS. / MS. / DR., and the two are shown as
// "MR.NAME" - one dot, no space. Every one of this function's 60+ callers picks it up for free instead of each needing
// its own concatenation. Never applied to a blank name - an honorific with nothing to prefix is meaningless. A title
// typed inside an older record's name is not shown twice (the honorific field wins; otherwise the embedded one is used).
import { formatNameWithTitle, normalizeNameAndTitle, normalizeTitle } from "@/lib/names/personName";

export function facultyDisplayName(
  f: { legalName?: string; honorific?: string } | null | undefined
): string {
  return formatNameWithTitle(f?.legalName, f?.honorific);
}

// A name already saved with its title baked in ("Mrs.ANITHA", "DR. RAVI" - the login's mirrored `name`) shown in the
// standard form "MRS.ANITHA". Only a leading, dotted MR / MRS / MS / DR title is touched.
export function normalizeNameTitle(name: string): string {
  const { name: n, title } = normalizeNameAndTitle(name);
  return title ? `${title}${n}` : n;
}

export { normalizeTitle };
