// "Hosteller List" (College Office > Students > Import): the college's own list of hostellers is the truth. In the
// ticked courses and years, every student whose Regd. No is in the list becomes Hosteller = Yes and EVERY OTHER one
// becomes Hosteller = No (Day Scholar). Left alone: students with no Regd. No (they can't be matched), Discontinued
// and Graduated students, and every course / year not ticked. Pure rules - hostellerListServer.ts reads and writes.

import { compareRollNumbers } from "@/lib/students/listOrder";
import { rollKey } from "./rollNumberUniqueness";
import { storedHosteller } from "./hostellerSync";

export const HOSTELLER_LIST_YEARS = [2, 3, 4];
export const NO_COURSE = "Course not set";

export interface ListStudent {
  id: string;
  roll: string;
  name: string;
  course: string;
  year: number;
  classLabel: string;
  status: string;
  hosteller: unknown;
}

export interface HostellerScope { years: number[]; courses: string[] }

export interface HostellerGroup {
  course: string;
  year: number;
  students: number; //    with a Regd. No, Regular or Detained
  listed: number; //      of those, in the list
  toYes: number;
  toNo: number;
  unchanged: number;
  noRoll: number; //      left as they are
}

/** One student of the ticked scope: what the record says, and what the list makes it (`to` = listed). */
export interface HostellerPlanRow {
  studentId: string;
  roll: string;
  name: string;
  classLabel: string;
  from: boolean | null;
  to: boolean;
}

export type UnmatchedReason = "NOT_FOUND" | "OTHER_SCOPE" | "DISCONTINUED" | "GRADUATED";

export interface HostellerPlan {
  groups: HostellerGroup[];
  /** Ticked course + year groups with students but not one of them in the list - nothing is applied while any exist. */
  blocked: { course: string; year: number }[];
  /** Every student of the ticked scope with a Regd. No, in Regd. No order. */
  rows: HostellerPlanRow[];
  /** Regd. Nos in the list that no student in the ticked scope has. */
  unmatched: { roll: string; reason: UnmatchedReason; detail: string }[];
  noRoll: { name: string; classLabel: string }[];
  listCount: number;
}

/** The rows an apply writes: the record is empty or says the opposite. */
export const changesOf = (plan: Pick<HostellerPlan, "rows">) => plan.rows.filter((r) => r.from !== r.to);

export const courseOf = (s: Pick<ListStudent, "course">) => s.course.trim() || NO_COURSE;
const isOut = (status: string) => status === "DISCONTINUED" || status === "GRADUATED";

export function planHostellerList(students: ListStudent[], rolls: string[], scope: HostellerScope): HostellerPlan {
  const listed = new Map<string, string>(); // comparison key -> as typed
  for (const roll of rolls) {
    const key = rollKey(roll);
    if (key && !listed.has(key)) listed.set(key, roll.trim());
  }

  const years = new Set(scope.years);
  const courses = new Set(scope.courses);
  const groups = new Map<string, HostellerGroup>();
  const rows: HostellerPlanRow[] = [];
  const noRoll: HostellerPlan["noRoll"] = [];
  const matched = new Set<string>();
  const elsewhere = new Map<string, ListStudent>();

  for (const s of students) {
    const key = rollKey(s.roll);
    const course = courseOf(s);
    if (isOut(s.status) || !years.has(s.year) || !courses.has(course)) {
      if (key) elsewhere.set(key, s);
      continue;
    }
    const id = `${course}|${s.year}`;
    const g = groups.get(id) ?? { course, year: s.year, students: 0, listed: 0, toYes: 0, toNo: 0, unchanged: 0, noRoll: 0 };
    groups.set(id, g);
    if (!key) {
      g.noRoll++;
      noRoll.push({ name: s.name, classLabel: s.classLabel });
      continue;
    }
    g.students++;
    const to = listed.has(key);
    if (to) { g.listed++; matched.add(key); }
    const from = storedHosteller(s.hosteller);
    if (from === to) g.unchanged++;
    else if (to) g.toYes++;
    else g.toNo++;
    rows.push({ studentId: s.id, roll: s.roll.trim(), name: s.name, classLabel: s.classLabel, from, to });
  }

  const unmatched: HostellerPlan["unmatched"] = [];
  for (const [key, roll] of listed) {
    if (matched.has(key)) continue;
    const s = elsewhere.get(key);
    if (!s) unmatched.push({ roll, reason: "NOT_FOUND", detail: "No student has this Regd. No" });
    else if (s.status === "DISCONTINUED") unmatched.push({ roll, reason: "DISCONTINUED", detail: `${s.name} is Discontinued` });
    else if (s.status === "GRADUATED") unmatched.push({ roll, reason: "GRADUATED", detail: `${s.name} has Graduated` });
    else unmatched.push({ roll, reason: "OTHER_SCOPE", detail: `${s.name} is in ${courseOf(s)}, Year ${s.year} (not ticked)` });
  }

  const ordered = [...groups.values()].sort((a, b) => a.course.localeCompare(b.course) || a.year - b.year);
  return {
    groups: ordered,
    blocked: ordered.filter((g) => g.students > 0 && g.listed === 0).map((g) => ({ course: g.course, year: g.year })),
    rows: rows.sort((a, b) => compareRollNumbers(a.roll, b.roll)),
    unmatched,
    noRoll,
    listCount: listed.size,
  };
}

const ROLL_HEADERS = [/regd/i, /\broll/i, /regist(er|ration)\s*(no|num)/i, /\bh\.?\s*t\.?\s*no/i, /hall\s*ticket/i];

export interface SheetRegdNos { rolls: string[]; read: { name: string; count: number }[]; skipped: string[] }

/** The Regd. Nos of every tab: the header row is looked for in the first 15 rows, so a title above it is fine. */
export function extractRegdNos(sheets: { name: string; rows: string[][] }[]): SheetRegdNos {
  const out: SheetRegdNos = { rolls: [], read: [], skipped: [] };
  for (const sheet of sheets) {
    let found: { row: number; col: number } | null = null;
    for (let r = 0; r < Math.min(sheet.rows.length, 15) && !found; r++) {
      for (const re of ROLL_HEADERS) {
        const col = sheet.rows[r].findIndex((c) => c.length <= 40 && re.test(c));
        if (col >= 0) { found = { row: r, col }; break; }
      }
    }
    if (!found) { out.skipped.push(sheet.name); continue; }
    const rolls = sheet.rows
      .slice(found.row + 1)
      .map((cells) => (cells[found.col] ?? "").trim())
      // A Regd. No has a digit in it and no long text: leaves out repeated headers, totals and signature lines.
      .filter((v) => /\d/.test(v) && v.length <= 20);
    out.rolls.push(...rolls);
    out.read.push({ name: sheet.name, count: rolls.length });
  }
  return out;
}
