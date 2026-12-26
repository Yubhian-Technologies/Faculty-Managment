import type { Firestore } from "firebase-admin/firestore";
import { getCheckOutBlockerSettings } from "./settings";
import { SOURCES, type SourceContext } from "./sources";
import { NO_BLOCKERS, buildItems, overrideStillGood, totalOf, type BlockerState } from "./rules";

/**
 * What is waiting for this person's decision that the college has chosen to block check-out on (rules.ts).
 * Off (the default) = one cached settings read, nothing else. A kind that cannot be read is skipped and logged: a
 * failing read must never lock someone in. `loadRecord` reads today's attendance record - only when something is
 * waiting - to see whether a "check out anyway" was already given.
 */
export async function checkOutBlockerState(
  db: Firestore, ctx: SourceContext,
  loadRecord?: () => Promise<{ checkOutBlockerOverride?: { atMs?: unknown } } | null | undefined>, nowMs = Date.now(),
): Promise<BlockerState> {
  const settings = await getCheckOutBlockerSettings(db, ctx.collegeId);
  if (!settings.enabled) return NO_BLOCKERS;
  const counts = (await Promise.all(settings.types.map(async (type) => {
    try {
      return { type, ...(await SOURCES[type](db, ctx)) };
    } catch (err) {
      console.error(`[checkOutBlockers] ${type}`, err);
      return { type, count: 0, capped: false };
    }
  })));
  const items = buildItems(counts, ctx.roles);
  const record = items.length > 0 && loadRecord ? await loadRecord() : null;
  return {
    enabled: true,
    allowOverride: settings.allowOverride,
    overridden: items.length > 0 && overrideStillGood(record, nowMs),
    items,
    total: totalOf(items),
  };
}

/** The refusal for a check-out that must wait: blocked and no usable "check out anyway". */
export const mustWait = (s: BlockerState) => s.total > 0 && !s.overridden;
