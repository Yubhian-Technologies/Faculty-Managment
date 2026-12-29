import { keysOfStored, type PublicationKeys } from "@/lib/publications/identityKeys";
import type { StoredPublicationData } from "@/lib/publications/storedPublication";

// The pure half of scripts/backfill-publication-keys.mjs: given the publication documents of a college, what must
// change so every record carries the keys the duplicate lookup finds it by. It reads nothing and writes nothing.
// A record already holding the right keys is never in the plan, so a second run finds nothing to do.

export interface BackfillDoc {
  id: string;
  data: StoredPublicationData & { identityKey?: unknown; doiKey?: unknown };
}

export interface BackfillChange {
  id: string;
  /** The key fields as stored now (null = absent). */
  before: PublicationKeys;
  /** What they must be (null = the field must not exist). */
  after: PublicationKeys;
}

export interface BackfillPlan {
  total: number;
  /** Already right: nothing to write. */
  unchanged: number;
  /** Records with no identifying pair and no DOI: no key to store, and none stored. Counted inside `unchanged`. */
  withoutKeys: number;
  changes: BackfillChange[];
}

const asKey = (v: unknown): string | null => (typeof v === "string" && v.length > 0 ? v : null);

export function planKeyBackfill(docs: readonly BackfillDoc[]): BackfillPlan {
  const changes: BackfillChange[] = [];
  let withoutKeys = 0;
  for (const { id, data } of docs) {
    const after = keysOfStored(data);
    const before: PublicationKeys = { identityKey: asKey(data.identityKey), doiKey: asKey(data.doiKey) };
    if (before.identityKey === after.identityKey && before.doiKey === after.doiKey) {
      if (!after.identityKey && !after.doiKey) withoutKeys += 1;
      continue;
    }
    changes.push({ id, before, after });
  }
  return { total: docs.length, unchanged: docs.length - changes.length, withoutKeys, changes };
}

/**
 * The write for one change: ONLY the key fields that differ (`remove` stands for FieldValue.delete()). Never `updatedAt`
 * or any other field, so a backfill does not change what anyone sees on a record.
 */
export function backfillPayload(change: BackfillChange, remove: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (change.before.identityKey !== change.after.identityKey) out.identityKey = change.after.identityKey ?? remove;
  if (change.before.doiKey !== change.after.doiKey) out.doiKey = change.after.doiKey ?? remove;
  return out;
}

/** One write of the backfill. `lastUpdateTime` is the document's update time when it was READ. */
export interface KeyWrite {
  collegeId: string;
  id: string;
  payload: Record<string, unknown>;
  lastUpdateTime?: unknown;
}

/** What the writer needs from Firestore (a structural subset, so a test can stand in for it). */
export interface KeyWriter {
  batch(): { update(ref: unknown, data: Record<string, unknown>, precondition?: { lastUpdateTime: unknown }): unknown; commit(): Promise<unknown> };
  refOf(collegeId: string, id: string): { update(data: Record<string, unknown>, precondition?: { lastUpdateTime: unknown }): Promise<unknown> };
}

/**
 * Writes the changes in batches, each write guarded by "the document is still as it was when it was read"
 * (`lastUpdateTime`). A record someone edited between the read and the write is NOT overwritten with a key worked out from
 * its old content: it is skipped and reported, and a re-run (idempotent) picks it up from its new content. If a whole batch is
 * refused, its records are retried one by one so one changed record never holds back the rest.
 */
export async function applyKeyChanges(
  writer: KeyWriter, items: readonly KeyWrite[], chunkSize = 400,
): Promise<{ written: number; skipped: { id: string; collegeId: string; reason: string }[] }> {
  const pre = (it: KeyWrite) => (it.lastUpdateTime !== undefined ? { lastUpdateTime: it.lastUpdateTime } : undefined);
  let written = 0;
  const skipped: { id: string; collegeId: string; reason: string }[] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    const part = items.slice(i, i + chunkSize);
    try {
      const batch = writer.batch();
      for (const it of part) batch.update(writer.refOf(it.collegeId, it.id), it.payload, pre(it));
      await batch.commit();
      written += part.length;
    } catch {
      for (const it of part) {
        try { await writer.refOf(it.collegeId, it.id).update(it.payload, pre(it)); written += 1; }
        catch (err) { skipped.push({ id: it.id, collegeId: it.collegeId, reason: err instanceof Error ? err.message : String(err) }); }
      }
    }
  }
  return { written, skipped };
}

/** The write that puts a change back as it was (for --revert). */
export function revertPayload(change: BackfillChange, remove: unknown): Record<string, unknown> {
  return backfillPayload({ id: change.id, before: change.after, after: change.before }, remove);
}
