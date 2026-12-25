// Totals brought forward from before the app (the college's Excel: e.g. IT Workshop 24 attended of 27 held,
// 31/08 - 18/11, broughtForward.ts) laid out in the faculty's register as dated classes, so the register reads as one
// run of classes instead of a separate B/F column.
//
// The real dates of those classes and of each student's absences were never recorded - only the totals. So:
//   - the classes are the subject's timetable periods on the class days of the period (holidays, Sundays, Mid exam
//     days left out); when the timetable gives more periods than were held, whole DAYS are kept, spread evenly (a
//     3-period lab stays together), and only the last day kept may lose its final periods;
//   - a student who was held fewer classes (joined later) is "-" on the first ones;
//   - each student's absences are whole days where they fit (absent for the whole 3-period lab), the rest single
//     periods, spread evenly over their classes and shifted per student so they don't all fall on the same day;
//   - every such column is marked `rebuilt` and the register says so. The same input always gives the same register.
// When the timetable has fewer periods than were held, nothing is rebuilt (the caller keeps the B/F column).
// Pure; the route reads the timetable and calendar.

export interface ClassSlot { date: string; periodNumber: number }
export interface BfStudent { id: string; held: number; attended: number }
export interface Spread {
  columns: (ClassSlot & { rebuilt: true })[];
  /** studentId -> one cell per column: "P", "A" or "-" (not held for them). */
  cells: Map<string, ("P" | "A" | "-")[]>;
}

/** Every timetable period on the class days: `slots` = weekday ("MON"..) -> period numbers; `dayOf` = a date's timetable weekday. */
export function candidateSlots(
  classDays: readonly string[],
  slots: ReadonlyMap<string, readonly number[]>,
  dayOf: (date: string) => string | null,
  skip: (date: string) => boolean = () => false,
): ClassSlot[] {
  const out: ClassSlot[] = [];
  for (const date of [...classDays].sort()) {
    if (skip(date)) continue;
    const day = dayOf(date);
    const periods = day ? [...new Set(slots.get(day) ?? [])].sort((a, b) => a - b) : [];
    for (const p of periods) out.push({ date, periodNumber: p });
  }
  return out;
}

/** `count` of `n` indexes, spread evenly (0-based, in order). */
export function evenPick(n: number, count: number): number[] {
  if (count <= 0 || n <= 0) return [];
  if (count >= n) return Array.from({ length: n }, (_, i) => i);
  return Array.from({ length: count }, (_, k) => Math.floor(((k + 0.5) * n) / count));
}

/** `held` classes from the candidates, kept by whole days spread evenly over the period. */
export function pickDays(candidates: readonly ClassSlot[], held: number): ClassSlot[] {
  const byDate = new Map<string, ClassSlot[]>();
  for (const c of candidates) byDate.set(c.date, [...(byDate.get(c.date) ?? []), c]);
  const dates = [...byDate.keys()].sort();
  for (let k = 1; k <= dates.length; k += 1) {
    const chosen = evenPick(dates.length, k).flatMap((i) => byDate.get(dates[i]) ?? []);
    if (chosen.length >= held) return chosen.slice(0, held);
  }
  return [...candidates].slice(0, held);
}

/** A small, stable number from a student id (to shift their absences). */
function shiftOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return h;
}

export function spreadBroughtForward(candidates: readonly ClassSlot[], students: readonly BfStudent[]): Spread | null {
  const held = Math.max(0, ...students.map((s) => Math.max(0, Math.floor(s.held))));
  if (held === 0 || candidates.length < held) return null;
  const columns = pickDays(candidates, held).map((c) => ({ ...c, rebuilt: true as const }));
  const cells = new Map<string, ("P" | "A" | "-")[]>();
  for (const s of students) {
    const h = Math.min(held, Math.max(0, Math.floor(s.held)));
    const a = Math.min(h, Math.max(0, Math.floor(s.attended)));
    const absent = h - a;
    const row: ("P" | "A" | "-")[] = Array.from({ length: held }, (_, i) => (i < held - h ? "-" : "P"));
    if (absent > 0) {
      // Their classes by day (a lab's periods together): as many WHOLE days absent as fit, spread evenly and shifted
      // per student; whatever is left goes on single periods of other days, spread the same way.
      const days: number[][] = [];
      for (let i = held - h; i < held; i += 1) {
        const last = days[days.length - 1];
        if (last && columns[last[0]].date === columns[i].date) last.push(i); else days.push([i]);
      }
      const shift = shiftOf(s.id);
      let left = absent;
      const wholeDays: number[] = [];
      const order = evenPick(days.length, days.length).map((_, k) => (k + shift) % days.length);
      const want = evenPick(days.length, Math.min(days.length, Math.floor(absent / Math.max(1, Math.max(...days.map((d) => d.length)))) || 0))
        .map((k) => (k + shift) % days.length);
      for (const d of want) if (days[d].length <= left && !wholeDays.includes(d)) { wholeDays.push(d); left -= days[d].length; for (const i of days[d]) row[i] = "A"; }
      const rest = order.filter((d) => !wholeDays.includes(d)).flatMap((d) => days[d]).sort((a, b) => a - b);
      if (left > 0 && rest.length > 0) {
        const step = Math.max(1, Math.floor(rest.length / left));
        for (const k of evenPick(rest.length, left)) row[rest[(k + (shift % step)) % rest.length]] = "A";
      }
      // two absences pushed onto one class by the shift: put the extra on the next free class
      let marked = row.filter((m) => m === "A").length;
      for (let i = held - h; marked < absent && i < held; i += 1) if (row[i] === "P") { row[i] = "A"; marked += 1; }
    }
    cells.set(s.id, row);
  }
  return { columns, cells };
}
