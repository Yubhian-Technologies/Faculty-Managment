import type { GatewayKind } from "./server";

// Which unconfirmed payments the 15-minute status sweep (api/cron/payment-status) asks CCAvenue about, and in what
// order. Pure, so the order is tested without Firestore.
//
// Before Dec 2026 the sweep took the first 60 INITIATED payments in document order every run. Payments CCAvenue
// refused to answer about (an account with no API key for the static IPs - the exam account) stayed INITIATED and
// were never marked as checked, so the same 60 filled every run and nothing behind them - of ANY account - was ever
// asked about again. Now: never-asked first (newest first: a student who just paid is waiting), then the one asked
// longest ago; and the route skips an account for the rest of the run once CCAvenue refuses it.

export const SWEEP_MIN_AGE_MS = 3 * 60_000;
export const SWEEP_MAX_AGE_MS = 7 * 24 * 3600_000;
export const SWEEP_MAX_PER_RUN = 60;

export interface SweepCandidate {
  collegeId: string;
  id: string;
  gateway: GatewayKind;
  createdAt: string;
  lastCheckedAt?: string;
}

/** Payments inside the age window, in the order to ask about them (the route stops after `SWEEP_MAX_PER_RUN` asked). */
export function sweepOrder<T extends SweepCandidate>(all: T[], now: number): T[] {
  return all
    .filter((p) => {
      const age = now - Date.parse(p.createdAt);
      return age >= SWEEP_MIN_AGE_MS && age <= SWEEP_MAX_AGE_MS;
    })
    .sort((a, b) => {
      if (!a.lastCheckedAt !== !b.lastCheckedAt) return a.lastCheckedAt ? 1 : -1;
      if (!a.lastCheckedAt) return Date.parse(b.createdAt) - Date.parse(a.createdAt);
      return Date.parse(a.lastCheckedAt) - Date.parse(b.lastCheckedAt!);
    });
}

/** "college|gateway" - one CCAvenue account; refused once in a run = skipped for the rest of it. */
export const accountKey = (p: Pick<SweepCandidate, "collegeId" | "gateway">) => `${p.collegeId}|${p.gateway}`;
