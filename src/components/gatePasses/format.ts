import { holdsDayLock } from "@/lib/gatePasses/rules";
import type { GatePassView } from "@/lib/gatePasses/types";
import { formatTime12h } from "@/lib/utils";

// The wording every gate pass screen shares, so what a student is told about attendance is the same everywhere.

/** [3] -> "Period 3"; [3, 4, 5] -> "Periods 3 to 5"; [3, 5] -> "Periods 3 and 5". */
export function periodsText(periods: readonly number[]): string {
  if (periods.length === 0) return "";
  if (periods.length === 1) return `Period ${periods[0]}`;
  const run = periods.every((n, i) => i === 0 || n === periods[i - 1] + 1);
  if (run && periods.length > 2) return `Periods ${periods[0]} to ${periods[periods.length - 1]}`;
  return `Periods ${periods.slice(0, -1).join(", ")} and ${periods[periods.length - 1]}`;
}

/** How often an open pass page asks the server again: every 30 seconds, and never once the pass is over, closed or withdrawn (nothing can change it). */
export const recheckEvery = (pass: Pick<GatePassView, "status" | "isExpired"> | undefined): number | false =>
  pass && (pass.isExpired || !holdsDayLock(pass.status)) ? false : 30_000;

/** An open pass left this long without an answer is no longer shown as valid. */
const CONFIRM_WITHIN_MS = 90_000;
/**
 * Is the server's last answer recent enough to show the pass as valid? `byClock` is its age by the phone's clock (which can be
 * changed: an answer "from the future" is one set back) and `waited` its age by a timer the clock can't touch (which may stop while the phone sleeps).
 */
export const isConfirmed = (byClock: number, waited: number): boolean => byClock > -5_000 && byClock < CONFIRM_WITHIN_MS && waited < CONFIRM_WITHIN_MS;

export const timeRange = (from: string, to: string) => `${formatTime12h(from)} to ${formatTime12h(to)}`;

type Covered = Pick<GatePassView, "periods" | "permissionPeriods">;
const isAre = (periods: readonly number[]) => (periods.length === 1 ? "is" : "are");
/** `periods` less the ones an approved permission covers. */
const plain = (periods: readonly number[], permitted: readonly number[] = []) => periods.filter((n) => !permitted.includes(n));

/** Shown wherever an approved Student Permission covers part of the pass. */
export function permissionNote(pass: Pick<Covered, "permissionPeriods">): string | null {
  const p = pass.permissionPeriods ?? [];
  return p.length === 0 ? null
    : `${periodsText(p)} ${isAre(p)} covered by an approved permission: attendance follows the permission, not this pass. Submit the permission's proof if it asks for one.`;
}

/** What an approved pass does to the periods no permission covers. */
export function absentNote(pass: Covered): string | null {
  const p = plain((pass.periods ?? []).map((x) => x.period), pass.permissionPeriods);
  return p.length === 0 ? null : `${periodsText(p)} ${isAre(p)} marked absent.`;
}

/** What withdrawing right now does, for the confirmation. */
export function withdrawText(pass: Covered & Pick<GatePassView, "status" | "lockedIfEnded">): string {
  if (pass.status !== "APPROVED") return "Your request will be cancelled. You can raise a new one for periods that have not started.";
  const all = (pass.periods ?? []).map((x) => x.period);
  const stay = plain(pass.lockedIfEnded, pass.permissionPeriods);
  const freed = all.filter((n) => !pass.lockedIfEnded.includes(n));
  return [
    "You will no longer be able to leave with this pass. This can't be undone.",
    stay.length ? `${periodsText(stay)} already started and ${stay.length === 1 ? "stays" : "stay"} marked absent.` : "",
    freed.length ? `Attend ${periodsText(freed)}: attendance will be taken as usual.` : "",
  ].filter(Boolean).join(" ");
}
