// Server-side input rules for the Research & Innovation modules: types, allowed values, lengths, links, dates, numbers and
// array sizes, answered as a message for a 400 - never left to throw inside a route (a 500) or to reach Firestore.
//
//   * A VALUE THE RECORD ALREADY HOLDS IS NOT RE-JUDGED. Every rule below skips a field whose value equals the one stored
//     (`previous`), so a record saved before a rule existed can still have its OTHER fields corrected - the same principle as
//     checkIsbnForSave. Only what this request introduces or changes is checked.
//   * Nothing here rewrites input: an invalid value is refused, never repaired (a bad date is not turned into "this year").
//   * Messages name the field by its form label, sentence case ("Scholar Name must be 200 characters or fewer.").

export type Json = Record<string, unknown>;

export const isPlainObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

/** A stored record's document must stay far below Firestore's 1 MiB limit (server fields, indexes and edit trails come on top). */
export const MAX_RESEARCH_BODY_BYTES = 400 * 1024;
export const MAX_TEXT_FIELD = 20_000;
export const MAX_ARRAY_ITEMS = 500;
export const MAX_URL_LENGTH = 2048;

const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

// ---------------------------------------------------------------- links
/**
 * The problem with a link, or null. Only web addresses are accepted: http(s)://, or a bare host such as "doi.org/10.1000/x"
 * (the form has always taken those; the pages turn them into https:// links - see externalHref). Any OTHER scheme -
 * javascript:, data:, vbscript:, file:, blob:, ftp:, mailto:, ... - is refused, also when disguised with the characters a
 * browser ignores inside a scheme ("java\tscript:", leading spaces, zero-width characters).
 */
export function unsafeLinkProblem(raw: string): "scheme" | "form" | "length" | null {
  const value = raw.trim();
  if (!value) return null;
  if (value.length > MAX_URL_LENGTH) return "length";
  const compact = value.replace(/[\u0000-\u0020\u007f-\u009f\u200b-\u200f\u2028\u2029\ufeff]/g, "");
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(compact);
  if (scheme && !/^https?$/i.test(scheme[1])) return "scheme";
  if (/^https?:/i.test(compact)) {
    if (!/^https?:\/\/[^/\\?#\s]/i.test(value) || /\s/.test(value)) return "form"; // "http:evil", "https:///", "https://a b"
  }
  return null;
}

// ---------------------------------------------------------------- dates
const currentYear = () => new Date().getFullYear();

/** A real calendar day typed as YYYY-MM-DD (what the date boxes send) or DD-MM-YYYY (the sponsored-project form), 1900-2100. */
export function isRealDate(v: string): boolean {
  let y: number, m: number, d: number;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  const dmy = /^(\d{2})-(\d{2})-(\d{4})$/.exec(v);
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) [d, m, y] = [Number(dmy[1]), Number(dmy[2]), Number(dmy[3])];
  else return false;
  if (y < 1900 || y > 2100) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

/** "YYYY-MM": a real month, from 1900 to next year (an online-first or in-press paper can be dated just ahead). */
export function isMonthYear(v: string): boolean {
  const m = /^(\d{4})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [y, mo] = [Number(m[1]), Number(m[2])];
  return mo >= 1 && mo <= 12 && y >= 1900 && y <= currentYear() + 1;
}

/** The year of a valid "YYYY-MM", else undefined - never a guess. */
export function yearOfMonthYear(v: unknown): number | undefined {
  return typeof v === "string" && isMonthYear(v.trim()) ? Number(v.trim().slice(0, 4)) : undefined;
}

// ---------------------------------------------------------------- the rule set
export interface TextOptions { max?: number; min?: number; required?: boolean; pattern?: RegExp; patternMessage?: string; multiline?: boolean }
export interface NumberOptions { min?: number; max?: number; integer?: boolean }

export class Rules {
  readonly problems: string[] = [];
  constructor(readonly body: Json, readonly previous: Json = {}) {}

  /** First problem found, or null. */
  get first(): string | null { return this.problems[0] ?? null; }
  fail(message: string): void { this.problems.push(message); }

  private has(key: string): boolean { return this.body[key] !== undefined; }
  /** The stored record already holds exactly this value, so this request does not introduce it. */
  private unchanged(key: string): boolean {
    return key in this.previous && JSON.stringify(this.previous[key]) === JSON.stringify(this.body[key]);
  }
  private skip(key: string): boolean { return !this.has(key) || this.unchanged(key); }

  text(key: string, label: string, o: TextOptions = {}): void {
    const v = this.body[key];
    if (v === undefined || v === null) {
      if (o.required && !this.unchanged(key)) this.fail(`${label} is required.`);
      return;
    }
    if (this.unchanged(key)) return;
    if (typeof v !== "string") return this.fail(`${label} must be text.`);
    const t = v.trim();
    if (o.required && t === "") return this.fail(`${label} is required.`);
    if (t !== "" && o.min && t.length < o.min) return this.fail(`${label} must be at least ${o.min} characters.`);
    if (t.length > (o.max ?? 200)) return this.fail(`${label} must be ${o.max ?? 200} characters or fewer.`);
    if ((o.multiline ? /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/ : CONTROL_CHARS).test(v)) return this.fail(`${label} contains characters that are not allowed.`);
    if (t !== "" && o.pattern && !o.pattern.test(t)) this.fail(o.patternMessage ?? `${label} is not in the expected format.`);
  }

  link(key: string, label: string): void {
    this.text(key, label, { max: MAX_URL_LENGTH });
    const v = this.body[key];
    if (this.skip(key) || typeof v !== "string") return;
    const problem = unsafeLinkProblem(v);
    if (problem === "scheme") this.fail(`${label} must be a web address starting with http:// or https://.`);
    else if (problem === "form") this.fail(`${label} is not a valid web address.`);
  }

  oneOf(key: string, label: string, allowed: readonly string[], o: { required?: boolean } = {}): void {
    const v = this.body[key];
    if (v === undefined || v === null || v === "") {
      if (o.required && !this.unchanged(key)) this.fail(`${label} is required.`);
      return;
    }
    if (this.unchanged(key)) return;
    if (typeof v !== "string" || !allowed.includes(v)) this.fail(`${label} is not one of the allowed choices.`);
  }

  yesNo(key: string, label: string): void { this.oneOf(key, label, ["YES", "NO"]); }

  bool(key: string, label: string): void {
    const v = this.body[key];
    if (v === undefined || v === null || this.unchanged(key)) return;
    if (typeof v !== "boolean") this.fail(`${label} must be Yes or No.`);
  }

  /** A finite number (or null / "" = empty). Strings are not numbers: a stored amount must never become text. */
  number(key: string, label: string, o: NumberOptions = {}): void {
    const v = this.body[key];
    if (v === undefined || v === null || v === "" || this.unchanged(key)) return;
    if (typeof v !== "number" || !Number.isFinite(v)) return this.fail(`${label} must be a number.`);
    if (o.integer && !Number.isInteger(v)) return this.fail(`${label} must be a whole number.`);
    const min = o.min ?? 0, max = o.max ?? 1e12;
    if (v < min) return this.fail(`${label} cannot be less than ${min}.`);
    if (v > max) this.fail(`${label} cannot be more than ${max.toLocaleString("en-IN")}.`);
  }
  int(key: string, label: string, o: NumberOptions = {}): void { this.number(key, label, { ...o, integer: true }); }

  /** A real calendar date (YYYY-MM-DD or DD-MM-YYYY); empty is allowed. */
  date(key: string, label: string): void {
    const v = this.body[key];
    if (v === undefined || v === null || v === "" || this.unchanged(key)) return;
    if (typeof v !== "string") return this.fail(`${label} must be a date.`);
    if (!isRealDate(v.trim())) this.fail(`${label} must be a valid date.`);
  }

  monthYear(key: string, label: string, o: { required?: boolean } = {}): void {
    const v = this.body[key];
    if (v === undefined || v === null || v === "") {
      if (o.required && !this.unchanged(key)) this.fail(`${label} is required.`);
      return;
    }
    if (this.unchanged(key)) return;
    if (typeof v !== "string" || !isMonthYear(v.trim())) this.fail(`${label} must be a valid month and year.`);
  }

  /** The array under `key` when it is one within `max` items; else records the problem and returns null. Null / absent -> null silently. */
  list(key: string, label: string, max: number): unknown[] | null {
    const v = this.body[key];
    if (v === undefined || v === null) return null;
    if (this.unchanged(key)) return null; // already stored: its items are not re-judged either
    if (!Array.isArray(v)) { this.fail(`${label} must be a list.`); return null; }
    if (v.length > max) { this.fail(`${label} can have at most ${max} entries.`); return null; }
    return v;
  }

  /** A list of records: each entry an object whose values are plain text / numbers (links safe), judged by `each`. */
  records(key: string, label: string, max: number, each: (r: Rules, n: number) => void): void {
    const items = this.list(key, label, max);
    if (!items) return;
    items.forEach((item, i) => {
      if (!isPlainObject(item)) return this.fail(`${label} entry ${i + 1} is not valid.`);
      const r = new Rules(item);
      each(r, i + 1);
      for (const p of r.problems) this.fail(`${label}, entry ${i + 1}: ${p}`);
    });
  }

  /** Every value of a record is plain text (or a number / yes-no), within `max` characters; keys named *Url / *Link are safe links. */
  scalars(label: string, max = 1000): void {
    for (const [k, v] of Object.entries(this.body)) {
      if (v === undefined || v === null) continue;
      if (typeof v === "string") {
        if (v.length > max) return this.fail(`${label} has a value that is longer than ${max} characters.`);
        if (CONTROL_CHARS.test(v)) return this.fail(`${label} has characters that are not allowed.`);
        if (/(url|link)$/i.test(k) && unsafeLinkProblem(v) === "scheme") return this.fail(`${label} has a link that is not a web address starting with http:// or https://.`);
      } else if (typeof v === "number") {
        if (!Number.isFinite(v)) return this.fail(`${label} has a value that is not a number.`);
      } else if (typeof v !== "boolean") {
        return this.fail(`${label} has a value that is not allowed.`);
      }
    }
  }
}

// ---------------------------------------------------------------- the generic guard (every R&D module)
function scan(value: unknown, path: string, depth: number, skipLinks: Set<string>): string | null {
  if (depth > 8) return "The request is nested too deeply.";
  if (typeof value === "string") {
    if (value.length > MAX_TEXT_FIELD) return "A value in the request is too long.";
    return null;
  }
  if (typeof value === "number") return Number.isFinite(value) ? null : "A value in the request is not a number.";
  if (Array.isArray(value)) {
    if (value.length > MAX_ARRAY_ITEMS) return "A list in the request has too many entries.";
    for (const item of value) { const p = scan(item, path, depth + 1, skipLinks); if (p) return p; }
    return null;
  }
  if (isPlainObject(value)) {
    for (const [k, v] of Object.entries(value)) {
      if (k === "__proto__" || k === "constructor" || k === "prototype") return "The request contains a field that is not allowed.";
      if (k.includes(".") && depth === 0) { /* dotted keys are written as paths by some callers - never accepted from a client */ return "The request contains a field that is not allowed."; }
      if (typeof v === "string" && /(url|link|href)$/i.test(k) && !skipLinks.has(v) && unsafeLinkProblem(v) === "scheme") {
        return "A link in the request is not a web address starting with http:// or https://.";
      }
      const p = scan(v, `${path}.${k}`, depth + 1, skipLinks);
      if (p) return p;
    }
  }
  return null;
}

function linksOf(value: unknown, into: Set<string>, depth = 0): void {
  if (depth > 8) return;
  if (typeof value === "string") { into.add(value); return; }
  if (Array.isArray(value)) value.forEach((v) => linksOf(v, into, depth + 1));
  else if (isPlainObject(value)) Object.values(value).forEach((v) => linksOf(v, into, depth + 1));
}

/**
 * The first check of every Research & Innovation POST / PATCH body: it must be a JSON object (not null, a list or a number -
 * those used to throw inside the route), small enough to be stored (Firestore documents are capped at 1 MiB), not absurdly
 * nested or long, and carry no link with a script / data / file scheme. A link already held by the record
 * (`previous`) is not judged again.
 */
export function researchBodyProblem(body: unknown, previous?: unknown, opts: { maxBytes?: number } = {}): string | null {
  if (!isPlainObject(body)) return "The request must be a JSON object.";
  let size = 0;
  try { size = Buffer.byteLength(JSON.stringify(body), "utf8"); } catch { return "The request could not be read."; }
  if (size > (opts.maxBytes ?? MAX_RESEARCH_BODY_BYTES)) return "The record is too large to save. Shorten the text or remove entries.";
  const held = new Set<string>();
  if (previous !== undefined) linksOf(previous, held);
  return scan(body, "", 0, held);
}
