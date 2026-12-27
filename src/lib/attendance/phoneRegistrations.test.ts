import { describe, expect, it } from "vitest";
import { phoneRegistrationOf, phoneRegistrations } from "./phoneRegistrations";

type Passkey = { uid: string; createdAt?: Date };

// A tiny in-memory Firestore: settings/selfCheckIn + passkeys, counting the passkey documents read.
function fakeDb(method: string | undefined, passkeys: Passkey[]) {
  const reads = { passkeys: 0 };
  const passkeyQuery = (rows: Passkey[]) => ({
    select: () => passkeyQuery(rows),
    where: (field: string, _op: string, value: string) => passkeyQuery(rows.filter((r) => (r as Record<string, unknown>)[field] === value)),
    get: async () => {
      reads.passkeys += rows.length;
      return { docs: rows.map((r) => ({ data: () => r })) };
    },
  });
  const college = {
    collection: (name: string) => {
      if (name === "settings") return { doc: () => ({ get: async () => ({ data: () => (method ? { method } : undefined) }) }) };
      if (name === "passkeys") return passkeyQuery(passkeys);
      throw new Error(`unexpected collection ${name}`);
    },
  };
  const db = { collection: () => ({ doc: () => college }) } as unknown as FirebaseFirestore.Firestore;
  return { db, reads };
}

const d = (s: string) => new Date(`${s}T00:00:00Z`);
const KEYS: Passkey[] = [
  { uid: "a", createdAt: d("2026-11-10") },
  { uid: "a", createdAt: d("2026-10-01") },
  { uid: "b", createdAt: d("2026-12-01") },
  { uid: "c" },
];

describe("phoneRegistrationOf", () => {
  it("reads only that person's passkeys and returns the earliest date", async () => {
    const { db, reads } = fakeDb("PASSKEY", KEYS);
    expect(await phoneRegistrationOf(db, "c1", "a")).toEqual(d("2026-10-01"));
    expect(reads.passkeys).toBe(2);
  });

  it("is null when the college checks in by face only, without reading passkeys", async () => {
    const { db, reads } = fakeDb("FACE", KEYS);
    expect(await phoneRegistrationOf(db, "c1", "a")).toBeNull();
    expect(reads.passkeys).toBe(0);
  });

  it("is null for someone with no passkey or no date", async () => {
    const { db } = fakeDb("EITHER", KEYS);
    expect(await phoneRegistrationOf(db, "c1", "z")).toBeNull();
    expect(await phoneRegistrationOf(db, "c1", "c")).toBeNull();
  });

  it("gives the same answer as the college-wide map", async () => {
    const { db } = fakeDb("EITHER", KEYS);
    const all = await phoneRegistrations(db, "c-same");
    for (const uid of ["a", "b", "c", "z"]) {
      expect(await phoneRegistrationOf(db, "c-same", uid)).toEqual(all.get(uid) ?? null);
    }
  });
});
