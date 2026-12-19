// Principal / VP / College Admin > WhatsApp Notifications > Students Without a Parent Number: the students the
// automatic alerts of one month could not reach. Pure parts (no Firestore) - the route is
// api/college/whatsapp/missing-numbers.

const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII"];
const roman = (n: number) => ROMAN[n] ?? String(n);

/** "I B.Tech I Sem · CSE-A" - year of study, short degree, semester of that year (when known) and section. */
export function classLineOf(year: number, degree: string, semesterInYear: number | null | undefined, section: string): string {
  const head = [year ? roman(year) : "", degree, semesterInYear ? `${roman(semesterInYear)} Sem` : ""].filter(Boolean).join(" ");
  return [head, section].filter(Boolean).join(" · ");
}

export interface MissingRun { kind: string; label: string; date: string; ids: string[] }
export interface MissingStudentTally { studentId: string; alerts: number; dates: string[]; kinds: string[] }

/** Each student once, with every alert they missed (a student absent on several days counts once a day). */
export function tallyMissing(runs: readonly MissingRun[]): MissingStudentTally[] {
  const by = new Map<string, { alerts: number; dates: Set<string>; kinds: Set<string> }>();
  for (const r of runs) {
    for (const id of new Set(r.ids)) {
      const t = by.get(id) ?? { alerts: 0, dates: new Set<string>(), kinds: new Set<string>() };
      t.alerts += 1;
      t.dates.add(r.date);
      t.kinds.add(r.label);
      by.set(id, t);
    }
  }
  return [...by.entries()].map(([studentId, t]) => ({ studentId, alerts: t.alerts, dates: [...t.dates].sort(), kinds: [...t.kinds] }));
}

/** "2026-12" -> first and last date keys of the month. */
export function monthRange(month: string): { from: string; to: string } | null {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, "0")}` };
}
