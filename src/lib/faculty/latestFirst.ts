// One "most recent first" order for the record lists on Professional Development & Certifications
// (programs, responsibilities, memberships, awards). Pure; never mutates the stored list.
//
// `keyOf` gives a sortable date string - "YYYY-MM-DD", or a coarser "YYYY-MM-00" / "YYYY-00-00" for a record that
// only has a month or a year - and "" when the record has no date at all. Newest key first; equal keys keep their
// stored order. Records with no date go last, and among themselves the one added most recently (stored last, since
// the edit form appends) comes first, so a new undated record is never buried under the old ones.
export function sortLatestFirst<T>(items: readonly T[] | undefined, keyOf: (item: T) => string): T[] {
  return sortDatedThenUndated(items ?? [], keyOf);
}

const FULL_DATE = /^(\d{4})-(\d{2})-(\d{2})/;
const MONTH = /^(\d{4})-(\d{2})$/;

/** "2026-06-30" -> itself; "2026-06" -> "2026-06-00"; a year -> "2026-00-00"; anything else -> "". */
export function dateSortKey(date?: string, year?: number): string {
  const d = (date ?? "").trim();
  if (FULL_DATE.test(d)) return d.slice(0, 10);
  const m = MONTH.exec(d);
  if (m) return `${m[1]}-${m[2]}-00`;
  return typeof year === "number" && year > 1900 ? `${year}-00-00` : "";
}

/**
 * The order a list is saved in on Professional Development & Certifications: dated records newest first, then the
 * records with no date in the order they stand (a new undated one stays where it was added, at the top of that group).
 * Equal dates keep their order. Pure; never mutates.
 */
export function sortDatedThenUndated<T>(items: readonly T[], keyOf: (item: T) => string): T[] {
  const dated: { t: T; i: number; k: string }[] = [];
  const undated: T[] = [];
  items.forEach((t, i) => { const k = keyOf(t); if (k) dated.push({ t, i, k }); else undated.push(t); });
  dated.sort((a, b) => (a.k === b.k ? a.i - b.i : a.k < b.k ? 1 : -1));
  return [...dated.map((x) => x.t), ...undated];
}
