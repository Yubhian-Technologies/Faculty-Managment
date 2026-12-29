// Cascading filters: each level offers only what the levels before it hold. One rule for every screen that used to
// pack several fields into a single dropdown (components/shared/CascadeFilters.tsx draws them).

export interface FilterOption { value: string; label: string }

export interface FilterLevel<T> {
  key: string;
  /** The filter's name on screen. */
  label: string;
  value: (item: T) => string;
  text: (item: T) => string;
  /** Option order; by label when not given. */
  order?: (a: FilterOption, b: FilterOption) => number;
  /** An optional filter: its "All ..." label. Not picked = everything. */
  all?: string;
}

export const byLabel = (a: FilterOption, b: FilterOption) => a.label.localeCompare(b.label, undefined, { numeric: true });
export const byValue = (a: FilterOption, b: FilterOption) => Number(a.value) - Number(b.value);

/**
 * `selected[key]` is undefined while a required level is not chosen (the levels below it then have no options). A
 * required level with one option chooses itself; `autoFirst` chooses the first option of every required level.
 */
export function cascadeFilters<T>(items: T[], levels: FilterLevel<T>[], picks: Record<string, string | undefined>, autoFirst = false) {
  let rest = items;
  let open = true;
  const options: Record<string, FilterOption[]> = {};
  const selected: Record<string, string | undefined> = {};
  for (const l of levels) {
    const found = new Map(rest.map((i) => [l.value(i), l.text(i)]));
    options[l.key] = open ? [...found].map(([value, label]) => ({ value, label })).sort(l.order ?? byLabel) : [];
    const pick = picks[l.key];
    let choice = open && pick !== undefined && found.has(pick) ? pick : undefined;
    if (choice === undefined && open && !l.all && (autoFirst || options[l.key].length === 1)) choice = options[l.key][0]?.value;
    selected[l.key] = choice;
    if (choice !== undefined) rest = rest.filter((i) => l.value(i) === choice);
    else if (!l.all) open = false;
  }
  const complete = levels.every((l) => l.all || selected[l.key] !== undefined);
  return { options, selected, matches: open ? rest : [], item: complete ? rest[0] : undefined };
}
