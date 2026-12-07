import type { PeriodOption, CandidateOption } from "./server";

// The HOD's bulk-arrangement plan, worked out in the browser (pure, no I/O): which colleague takes which period,
// "cover all with one colleague", "suggest", and what still stops a period. The server re-checks every period when it
// is arranged (lib/classAdjustments/bulk.ts); this only makes the page show the same answers before sending.

export interface PlanDay { date: string; periods: PeriodOption[]; noClassReason: string | null }
export interface Pick { toFacultyId: string; toAssignmentId: string }
export type Picks = Record<string, Pick>;

export const periodKey = (date: string, slotId: string) => `${date}|${slotId}`;

const toMinutes = (hhmm: string) => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };

/** Two clock ranges ("HH:MM") share any minute. A missing time never overlaps. */
export function timesOverlap(a: { startTime: string; endTime: string }, b: { startTime: string; endTime: string }): boolean {
  if (!a.startTime || !a.endTime || !b.startTime || !b.endTime) return false;
  return toMinutes(a.startTime) < toMinutes(b.endTime) && toMinutes(b.startTime) < toMinutes(a.endTime);
}

interface Located { date: string; period: PeriodOption }

function locate(days: PlanDay[]): Map<string, Located> {
  const out = new Map<string, Located>();
  for (const d of days) for (const p of d.periods) out.set(periodKey(d.date, p.slotId), { date: d.date, period: p });
  return out;
}

/** Keys of every period on `date` (or all dates) that can be arranged. */
export function selectableKeys(days: PlanDay[], date?: string): string[] {
  return days.filter((d) => !date || d.date === date).flatMap((d) => d.periods.filter((p) => !p.blocked).map((p) => periodKey(d.date, p.slotId)));
}

/** True when `facultyId` already takes another picked period at an overlapping time on the same date. */
function clashesWithPicks(at: Map<string, Located>, picks: Picks, key: string, facultyId: string): boolean {
  const me = at.get(key);
  if (!me) return false;
  return Object.entries(picks).some(([k, pick]) => {
    if (k === key || pick.toFacultyId !== facultyId) return false;
    const other = at.get(k);
    return !!other && other.date === me.date && timesOverlap(other.period, me.period);
  });
}

function firstAssignment(c: CandidateOption): string { return c.assignments[0]?.id ?? ""; }

/** Gives every key in `keys` to `facultyId` where they teach that section, are free, and don't clash with their other picks. */
export function coverWith(days: PlanDay[], keys: string[], facultyId: string, picks: Picks): Picks {
  const at = locate(days);
  const next: Picks = { ...picks };
  for (const key of [...keys].sort()) {
    const located = at.get(key);
    const cand = located?.period.candidates.find((c) => c.facultyId === facultyId);
    if (!located || !cand || cand.busy || located.period.blocked || !firstAssignment(cand)) continue;
    if (clashesWithPicks(at, next, key, facultyId)) continue;
    next[key] = { toFacultyId: facultyId, toAssignmentId: picks[key]?.toFacultyId === facultyId ? picks[key].toAssignmentId : firstAssignment(cand) };
  }
  return next;
}

/** For each key without a colleague: the free colleague with the fewest periods so far (the list is already free-first). */
export function suggest(days: PlanDay[], keys: string[], picks: Picks): Picks {
  const at = locate(days);
  const next: Picks = { ...picks };
  const load = new Map<string, number>();
  for (const p of Object.values(next)) load.set(p.toFacultyId, (load.get(p.toFacultyId) ?? 0) + 1);
  for (const key of [...keys].sort()) {
    if (next[key]) continue;
    const located = at.get(key);
    if (!located || located.period.blocked) continue;
    const free = located.period.candidates
      .filter((c) => !c.busy && firstAssignment(c) && !clashesWithPicks(at, next, key, c.facultyId))
      .sort((a, b) => (load.get(a.facultyId) ?? 0) - (load.get(b.facultyId) ?? 0) || a.name.localeCompare(b.name));
    const best = free[0];
    if (!best) continue;
    next[key] = { toFacultyId: best.facultyId, toAssignmentId: firstAssignment(best) };
    load.set(best.facultyId, (load.get(best.facultyId) ?? 0) + 1);
  }
  return next;
}

/** What still stops each selected period (a key missing from the result is ready). */
export function problems(days: PlanDay[], keys: string[], picks: Picks): Record<string, string> {
  const at = locate(days);
  const out: Record<string, string> = {};
  for (const key of keys) {
    const located = at.get(key);
    const pick = picks[key];
    if (!located) { out[key] = "This period is no longer on the list."; continue; }
    if (located.period.blocked) { out[key] = located.period.blocked; continue; }
    if (!pick?.toFacultyId) { out[key] = "Select a colleague."; continue; }
    const cand = located.period.candidates.find((c) => c.facultyId === pick.toFacultyId);
    if (!cand) { out[key] = "This colleague doesn't teach that section."; continue; }
    if (cand.busy) { out[key] = cand.busy; continue; }
    if (!cand.assignments.some((a) => a.id === pick.toAssignmentId)) { out[key] = "Select the subject the colleague will teach."; continue; }
    if (clashesWithPicks(at, picks, key, pick.toFacultyId)) out[key] = `${cand.name} is already taking another period at this time.`;
  }
  return out;
}

/** The colleagues who could take at least one of `keys`, with how many they could cover (most first). */
export function coverOptions(days: PlanDay[], keys: string[]): { facultyId: string; name: string; can: number }[] {
  const at = locate(days);
  const map = new Map<string, { facultyId: string; name: string; can: number }>();
  for (const key of keys) {
    for (const c of at.get(key)?.period.candidates ?? []) {
      if (c.busy) continue;
      const e = map.get(c.facultyId) ?? { facultyId: c.facultyId, name: c.name, can: 0 };
      e.can += 1;
      map.set(c.facultyId, e);
    }
  }
  return [...map.values()].sort((a, b) => b.can - a.can || a.name.localeCompare(b.name));
}

const addDays = (iso: string, n: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Quick ranges: today, tomorrow, the rest of this week (to Saturday), next week (Monday - Saturday). */
export function presets(today: string): { label: string; from: string; to: string }[] {
  const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  const toNextMonday = dow === 0 ? 1 : 8 - dow;
  const nextMonday = addDays(today, toNextMonday);
  const out = [{ label: "Today", from: today, to: today }, { label: "Tomorrow", from: addDays(today, 1), to: addDays(today, 1) }];
  if (dow >= 1 && dow <= 5) out.push({ label: "Rest of This Week", from: today, to: addDays(today, 6 - dow) });
  out.push({ label: "Next Week", from: nextMonday, to: addDays(nextMonday, 5) });
  return out;
}
