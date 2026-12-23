import type { SectionRow } from "./types";

// Lays the report's section rows out as, per course and department, a
// Year x Section table. The screen and the print page both use this, so they
// can't disagree. Nothing here counts anything new: every row lands in exactly
// one cell.
//
// A column is a section LETTER, not a stored section name, because the same
// section is often named differently from year to year ("CSD-A" in I year,
// "CAD-A" later; "CE" in I year, "CE-A" later). Two sections of the SAME year
// are never merged: if they would share a letter, both keep their stored names.

export interface SectionColumn {
  key: string;
  label: string;
  /** Students who are not placed in any section. */
  unplaced: boolean;
}

export interface SectionCell {
  count: number;
  /** The section names exactly as stored. */
  names: string[];
}

export interface DeptSections {
  branch: string;
  code: string;
  label: string;
  /** Short name: the code, else the department name. */
  name: string;
  total: number;
  /** The department has just one section (judged on all its rows, not only the searched ones). */
  single: boolean;
  years: number[];
  columns: SectionColumn[];
  cells: Map<string, SectionCell>;
}

export interface CourseSections {
  program: string;
  label: string;
  /** Departments that get a table of their own. */
  multi: DeptSections[];
  /** Departments with exactly one section - they share one Department x Year table. */
  single: DeptSections[];
}

const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
/** Years in order, with "year not set" (0) last. */
export const compareYears = (a: number, b: number) => (a || Infinity) - (b || Infinity) || 0;

export const cellKey = (year: number, column: string) => `${year}\u0001${column}`;

export function yearTotal(d: DeptSections, year: number): number {
  return d.columns.reduce((n, c) => n + (d.cells.get(cellKey(year, c.key))?.count ?? 0), 0);
}

export function columnTotal(d: DeptSections, column: string): number {
  return d.years.reduce((n, y) => n + (d.cells.get(cellKey(y, column))?.count ?? 0), 0);
}

/** "CSE-ALPHA" -> "ALPHA" under CSE. Only a prefix followed by a separator and something more is dropped. */
function stripDeptPrefix(label: string, prefixes: string[]): string {
  const lower = label.toLowerCase();
  for (const p of [...prefixes].filter(Boolean).sort((a, b) => b.length - a.length)) {
    if (!lower.startsWith(p.toLowerCase())) continue;
    const rest = /^[\s\-_:/.]+(.+)$/.exec(label.slice(p.length));
    if (rest && rest[1].trim()) return rest[1].trim();
  }
  return label;
}

/** "CSD-A" -> "A", "IT 2" -> "2": a trailing single letter or short number after a separator. */
const trailingLetter = (label: string) => /[^\s\-_:/.][\s\-_:/.]+([a-z]|\d{1,2})$/i.exec(label)?.[1].toUpperCase();

/** Section key -> column heading, for one department's rows. */
function columnLabels(rows: SectionRow[]): Map<string, string> {
  const { branchCode, branchLabel } = rows[0];
  const stored = new Map<string, string>();
  for (const r of rows) if (!stored.has(r.section)) stored.set(r.section, r.sectionLabel);

  const labels = new Map(
    [...stored].map(([key, name]) => [key, key === "" ? name : trailingLetter(name) ?? stripDeptPrefix(name, [branchCode, branchLabel])])
  );

  // A section named just after its department ("CE") is that department's "A",
  // when the department does use "A" elsewhere.
  const usesA = [...labels.values()].includes("A");
  const deptNames = [branchCode, branchLabel].map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (usesA) {
    for (const [key, name] of stored) if (deptNames.includes(name.trim().toLowerCase())) labels.set(key, "A");
  }

  // Two sections of one year under the same heading: both go back to their stored names.
  let changed = true;
  while (changed) {
    changed = false;
    const taken = new Map<string, Set<string>>();
    for (const r of rows) {
      const at = cellKey(r.year, labels.get(r.section)!.toLowerCase());
      taken.set(at, (taken.get(at) ?? new Set<string>()).add(r.section));
    }
    for (const keys of taken.values()) {
      if (keys.size < 2) continue;
      for (const key of keys) {
        if (labels.get(key) !== stored.get(key)) {
          labels.set(key, stored.get(key)!);
          changed = true;
        }
      }
    }
  }
  return labels;
}

const columnKey = (section: string, label: string) => (section === "" ? "" : label.toLowerCase());

/** `rows` = the whole department (headings come from these); `shown` = the ones to lay out. */
function pivot(rows: SectionRow[], shown: SectionRow[]): DeptSections {
  const labels = columnLabels(rows);
  const columns = new Map<string, SectionColumn>();
  const cells = new Map<string, SectionCell>();
  let total = 0;

  for (const r of shown) {
    const label = labels.get(r.section)!;
    const key = columnKey(r.section, label);
    if (!columns.has(key)) columns.set(key, { key, label, unplaced: r.section === "" });
    const at = cellKey(r.year, key);
    const cell = cells.get(at) ?? { count: 0, names: [] };
    cell.count += r.count;
    if (!cell.names.includes(r.sectionLabel)) cell.names.push(r.sectionLabel);
    cells.set(at, cell);
    total += r.count;
  }

  const all = new Set(rows.map((r) => columnKey(r.section, labels.get(r.section)!)));
  const realCols = [...all].filter((k) => k !== "");
  const { branch, branchCode, branchLabel } = rows[0];
  return {
    branch,
    code: branchCode.trim(),
    label: branchLabel.trim(),
    name: branchCode || branchLabel,
    total,
    single: realCols.length === 1,
    years: [...new Set(shown.map((r) => r.year))].sort(compareYears),
    columns: [...columns.values()].sort((a, b) => Number(a.unplaced) - Number(b.unplaced) || collator.compare(a.label, b.label)),
    cells,
  };
}

/**
 * Courses -> departments, in the order the rows arrive (buildReport sorts them).
 * `includeEmpty` keeps configured sections nobody is in yet, shown as 0.
 * `match` (the search) narrows what is shown without renaming any column.
 */
export function groupSections(
  rows: SectionRow[],
  opts: { includeEmpty?: boolean; match?: (r: SectionRow) => boolean } = {}
): CourseSections[] {
  const courses = new Map<string, { label: string; depts: Map<string, SectionRow[]> }>();
  for (const r of rows) {
    let course = courses.get(r.program);
    if (!course) courses.set(r.program, (course = { label: r.programLabel, depts: new Map() }));
    const dept = course.depts.get(r.branch);
    if (dept) dept.push(r);
    else course.depts.set(r.branch, [r]);
  }

  return [...courses].flatMap(([program, course]) => {
    const depts = [...course.depts.values()].flatMap((all) => {
      const shown = all.filter((r) => (opts.includeEmpty || r.count > 0) && (!opts.match || opts.match(r)));
      return shown.length ? [pivot(all, shown)] : [];
    });
    if (depts.length === 0) return [];
    const singleDepts = depts.filter((d) => d.single);
    const groupSingle = singleDepts.length > 1 || (singleDepts.length === 1 && !singleDepts[0].columns.some((c) => c.unplaced));
    return [{
      program,
      label: course.label,
      multi: groupSingle ? depts.filter((d) => !d.single) : depts,
      single: groupSingle ? singleDepts : [],
    }];
  });
}

// ── Search ─────────────────────────────────────────────────────────────────

const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const compact = (s: string) => words(s).join("");
const ROMAN_YEARS: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5 };
/** "II year", "2nd yr", "year 2", or a bare "II" / "III" / "IV". */
const YEAR_PHRASE = /\b(?:(i{1,3}|iv|v|[1-6])(?:st|nd|rd|th)?[\s-]*y(?:ears?|ea|e|rs?)?|(?:year|yr)[\s-]*(i{1,3}|iv|v|[1-6])|(ii|iii|iv))\b/;

/**
 * The search box. A department code is matched exactly first, so "CSE" is the
 * CSE department and not every department with "CSE" inside its full name.
 * Also understands "CSE A", "II year", "CSE 2nd year", "section B", a stored
 * section name ("CSD-A") and words of a department or course name ("cyber").
 */
export function sectionMatcher(rows: SectionRow[], query: string): (r: SectionRow) => boolean {
  let text = query.trim().toLowerCase();
  let year: number | undefined;
  const found = YEAR_PHRASE.exec(text);
  if (found) {
    const y = found[1] ?? found[2] ?? found[3];
    year = ROMAN_YEARS[y] ?? Number(y);
    text = text.replace(found[0], " ");
  }
  let letter: string | undefined;
  const asked = /\bsec(?:tion)?\b[\s-]*([a-z]|\d{1,2})?\s*$/.exec(text);
  if (asked) {
    letter = asked[1];
    text = text.slice(0, asked.index);
  }
  let terms = words(text).filter((w) => w !== "year" && w !== "yr");

  // Each row's column letter ("CSD-A" is section A of its department).
  const depts = new Map<string, SectionRow[]>();
  for (const r of rows) {
    const key = `${r.program}\u0001${r.branch}`;
    const list = depts.get(key);
    if (list) list.push(r);
    else depts.set(key, [r]);
  }
  const letterOf = new Map<SectionRow, string>();
  for (const list of depts.values()) {
    const labels = columnLabels(list);
    for (const r of list) letterOf.set(r, labels.get(r.section)!.toLowerCase());
  }

  const codeOf = (r: SectionRow) => compact(r.branchCode || r.branchLabel);
  const named = (list: string[], text: (r: SectionRow) => string) =>
    rows.filter((r) => {
      const have = words(text(r)).filter((w) => w !== "and" && w !== "of");
      return list.every((t) => have.some((w) => w.startsWith(t)));
    });
  /** The rows a department / section / course wording points at - the narrowest reading that finds anything. */
  const lookup = (list: string[]): SectionRow[] => {
    const joined = list.join("");
    for (const test of [
      () => rows.filter((r) => codeOf(r) === joined),
      () => rows.filter((r) => compact(r.sectionLabel) === joined),
      () => rows.filter((r) => codeOf(r).startsWith(joined) || (r.section !== "" && compact(r.sectionLabel).startsWith(joined))),
      () => named(list, (r) => r.branchLabel),
      () => named(list, (r) => `${r.branchLabel} ${r.programLabel}`),
    ]) {
      const hit = test();
      if (hit.length) return hit;
    }
    return [];
  };

  // "CSE A": a department followed by a section letter.
  const last = terms[terms.length - 1];
  if (letter === undefined && terms.length > 1 && /^([a-z]|\d{1,2})$/.test(last)) {
    const head = terms.slice(0, -1);
    const code = head.join("");
    const isDept = rows.some((r) => codeOf(r) === code) || named(head, (r) => r.branchLabel).length > 0;
    if (isDept) {
      letter = last;
      terms = head;
    }
  }

  const inTerms = terms.length ? new Set(lookup(terms)) : null;
  return (r) =>
    (year === undefined || r.year === year) &&
    (letter === undefined || letterOf.get(r) === letter) &&
    (inTerms === null || inTerms.has(r));
}
