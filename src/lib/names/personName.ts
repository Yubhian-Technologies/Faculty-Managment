// The one name-case standard, for every college (never per-college, never hard-coded for one):
//   - a person's name is stored in UPPER CASE, single-spaced;
//   - a title is one of MR. / MRS. / MS. / DR., kept in its own field (`honorific`) where the record has one;
//   - a name is SHOWN with its title as "MR.NAME" (one dot, no space).
// Pure functions, safe in the browser and on the server. Everything that writes or prints a person's name goes through here.

/** Standard form of each title a person may type. SRI / SHRI / SMT / PROF are deliberately NOT here: "SRI PAVAN" is a given name. */
const TITLES: Record<string, string> = { MR: "MR.", MRS: "MRS.", MS: "MS.", MISS: "MS.", DR: "DR." };

// A title is recognised only when written with its dot ("Mr. X", "DR.X"); "MS KUMAR" could be initials.
const LEADING_TITLE = /^\s*(mrs|mr|ms|miss|dr)\s*\.\s*(?=\S)/i;

const squash = (s: string) => s.replace(/\s+/g, " ").trim();

/** "dr", "Dr.", "DR" -> "DR."; a value that is not a known title is returned upper-cased with one trailing dot; blank -> "". */
export function normalizeTitle(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const key = raw.replace(/[.\s]+/g, "").toUpperCase();
  if (!key) return "";
  return TITLES[key] ?? `${key}.`;
}

/** What a name field shows while typing: capitals only (spacing is left alone so typing a space still works). */
export function uppercaseWhileTyping(raw: string): string {
  return raw.toUpperCase();
}

/** The stored form of a name: trimmed, single-spaced, UPPER CASE. A title typed inside it is NOT removed (see splitTitle). */
export function normalizePersonName(raw: unknown): string {
  return typeof raw === "string" ? squash(raw).toUpperCase() : "";
}

/**
 * "Dr. Ravi Teja" -> { title: "DR.", name: "RAVI TEJA" }; no leading title -> { title: "", name: upper-cased }.
 * The same title typed twice ("DR.DR.RANI", "Dr. Dr. Rani") is removed both times, so it is never shown as "DR.DR.".
 */
export function splitTitle(raw: unknown): { title: string; name: string } {
  let s = typeof raw === "string" ? squash(raw) : "";
  const m = LEADING_TITLE.exec(s);
  if (!m) return { title: "", name: s.toUpperCase() };
  const title = normalizeTitle(m[1]);
  s = s.slice(m[0].length);
  for (let again = LEADING_TITLE.exec(s); again && normalizeTitle(again[1]) === title; again = LEADING_TITLE.exec(s)) {
    s = s.slice(again[0].length);
  }
  return { title, name: squash(s).toUpperCase() };
}

/**
 * The pair to store for a person: the name (upper case, title removed) and the title. A title the person has in the
 * dedicated field wins; one found inside the name fills it only when the field is blank.
 */
export function normalizeNameAndTitle(rawName: unknown, rawTitle?: unknown): { name: string; title: string } {
  const { title: embedded, name } = splitTitle(rawName);
  return { name, title: normalizeTitle(rawTitle) || embedded };
}

/**
 * A saved name whose title is written twice ("DR.DR.RANI", "Dr. Dr. Rani") with the repeat removed ("DR.RANI",
 * "Dr. Rani"); anything else is returned exactly as it is (case and spacing untouched). For copies of a name saved
 * on other records before the title rule was fixed.
 */
export function withoutRepeatedTitle(name: string): string {
  const m = LEADING_TITLE.exec(name);
  if (!m) return name;
  let rest = name.slice(m[0].length);
  const title = normalizeTitle(m[1]);
  let changed = false;
  for (let again = LEADING_TITLE.exec(rest); again && normalizeTitle(again[1]) === title; again = LEADING_TITLE.exec(rest)) {
    rest = rest.slice(again[0].length);
    changed = true;
  }
  return changed ? m[0] + rest : name;
}

/** "MR." + "RAVI TEJA" -> "MR.RAVI TEJA". Blank name -> "" (a title with nothing to prefix means nothing). */
export function formatNameWithTitle(rawName: unknown, rawTitle?: unknown): string {
  const { name, title } = normalizeNameAndTitle(rawName, rawTitle);
  if (!name) return "";
  return title ? `${title}${name}` : name;
}

/** True when a stored name is already in the standard form (used by the audit / migration to skip untouched records). */
export function isStandardName(raw: unknown): boolean {
  return typeof raw === "string" && raw === normalizePersonName(raw);
}

/**
 * Applies the standard to a request body that carries a person's Full Name and (optionally) a title, in place: the name
 * becomes upper case with any embedded title removed, and that title fills `honorific` when none was sent. A body that
 * does not mention the name is left alone (a PATCH that changes something else must not touch it).
 */
export function standardizeNameFields(body: { legalName?: unknown; honorific?: unknown }): void {
  if (typeof body.legalName !== "string") return;
  const { name, title } = normalizeNameAndTitle(body.legalName, body.honorific);
  body.legalName = name;
  if (title && (body.honorific === undefined || String(body.honorific).trim() === "")) body.honorific = title;
}
