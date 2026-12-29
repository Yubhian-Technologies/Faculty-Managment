import type { Firestore } from "firebase-admin/firestore";
import type { StoredPublication } from "@/lib/publications/duplicateWarning";
import { DOI_KEY_FIELD, IDENTITY_KEY_FIELD } from "@/lib/publications/identityKeys";
import { storedFromDoc, type StoredPublicationData } from "@/lib/publications/storedPublication";

// The indexed way to find the publications that could be duplicates: ask Firestore for the records that SHARE a key
// instead of reading the whole college and filtering. See .claude/rules/publication-duplicate-index.md.
//
// Only turned on once every record carries its keys (the backfill, scripts/backfill-publication-keys.mjs) - until
// then a record without keys would be invisible to these lookups. PUBLICATIONS_KEY_LOOKUP says which way a check runs:
//   off    (default / unset)  the whole-college read, exactly as before
//   shadow                    the whole-college read decides; the key lookup runs beside it and any difference is logged
//   on                        the key lookup decides (a few documents instead of the whole college)

export type KeyLookupMode = "off" | "shadow" | "on";

export function keyLookupMode(raw: string | undefined = process.env.PUBLICATIONS_KEY_LOOKUP): KeyLookupMode {
  const v = (raw ?? "").trim().toLowerCase();
  return v === "on" || v === "shadow" ? v : "off";
}

/** Firestore's `in` takes at most 30 values. */
const IN_LIMIT = 30;

const publications = (db: Firestore, collegeId: string) => db.collection("colleges").doc(collegeId).collection("publications");

/** Splits `items` into groups of at most `size`. */
export function chunkOf<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Runs one query per group and joins the answers, each document once (a HashMap by id), REJECTED records left out. */
async function collect(
  db: Firestore, collegeId: string, field: string, values: readonly string[],
): Promise<StoredPublication[]> {
  const distinct = [...new Set(values.filter(Boolean))]; // a HashSet: the same key is asked for once
  if (distinct.length === 0) return [];
  const snaps = await Promise.all(
    chunkOf(distinct, IN_LIMIT).map((part) =>
      (part.length === 1 ? publications(db, collegeId).where(field, "==", part[0]) : publications(db, collegeId).where(field, "in", part)).get()),
  );
  const byId = new Map<string, StoredPublication>();
  for (const snap of snaps) {
    for (const d of snap.docs) {
      if (byId.has(d.id)) continue;
      const rec = storedFromDoc(d.id, d.data() as StoredPublicationData);
      if (rec) byId.set(d.id, rec);
    }
  }
  return [...byId.values()];
}

/** Every (non-rejected) record whose identity key is one of `keys`. */
export function recordsByIdentityKeys(db: Firestore, collegeId: string, keys: readonly string[]): Promise<StoredPublication[]> {
  return collect(db, collegeId, IDENTITY_KEY_FIELD, keys);
}

/** Every (non-rejected) record carrying this bare DOI. */
export function recordsByDoiKey(db: Firestore, collegeId: string, doiKey: string): Promise<StoredPublication[]> {
  return collect(db, collegeId, DOI_KEY_FIELD, [doiKey]);
}

/** One record as the duplicate check sees it (null when it does not exist or was rejected) - the "previous" of an edit. */
export async function storedPublicationById(db: Firestore, collegeId: string, id: string): Promise<StoredPublication | null> {
  const snap = await publications(db, collegeId).doc(id).get();
  return snap.exists ? storedFromDoc(snap.id, snap.data() as StoredPublicationData) : null;
}
