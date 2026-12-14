// A phone's location arrives as a stream of fixes, each with an accuracy radius in metres. Two rules shared by both
// self check-in dialogs (face scan and phone unlock):
//
//  1. Which fix to keep. The old rule kept only a fix at least as accurate as the best one seen, so a first fix that
//     claimed a small radius but was wrong (a Wi-Fi / cell position, common indoors) was never replaced by the real GPS
//     fix that followed, which reports a slightly larger radius. A newer fix is now taken when it is as accurate, or when
//     the kept one has gone stale.
//  2. What to tell the person. A reading worse than GOOD_ACCURACY_M cannot be judged against the campus boundary - it
//     could be anywhere inside its radius - so the dialog says the location is imprecise and how to fix it, instead of
//     showing a red "outside the campus" for a position the phone itself is unsure about.

export const GOOD_ACCURACY_M = 150;
/** A kept fix older than this is replaced by any newer one, however accurate it claims to be. */
export const STALE_FIX_MS = 12_000;

export interface LocationFix { latitude: number; longitude: number; accuracy: number; at: number }

export function shouldTakeFix(kept: LocationFix | null, next: LocationFix): boolean {
  if (!kept) return true;
  if (next.accuracy <= kept.accuracy) return true;
  return next.at - kept.at > STALE_FIX_MS;
}

/** "poor" = the phone is unsure where it is (never judged against the boundary). */
export function fixQuality(accuracy: number | null | undefined): "good" | "poor" | "unknown" {
  if (accuracy == null || !Number.isFinite(accuracy)) return "unknown";
  return accuracy <= GOOD_ACCURACY_M ? "good" : "poor";
}

export function poorLocationMessage(accuracy: number): string {
  const m = accuracy >= 1000 ? `${(accuracy / 1000).toFixed(1)} km` : `${Math.round(accuracy)} m`;
  return `Your phone's location is only accurate to about ${m}, so it can't be checked against the campus yet. Turn on Location with Precise / High accuracy (GPS), stay near a window or outdoors, and tap Retry Location.`;
}
