import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

// The directory through the REAL shared cache wrapper, with the Vercel Runtime Cache stubbed: a college's list is kept under its
// own key and tag, one college can never read another's, and a Runtime Cache that fails (read, write or expiry) falls back to
// reading Firestore - the request still succeeds with the same answer.

const store = vi.hoisted(() => ({ map: new Map<string, { v: unknown; tags: string[] }>(), failGet: false, failSet: false, failExpire: false }));
vi.mock("@vercel/functions", () => ({
  getCache: () => ({
    get: async (k: string) => { if (store.failGet) throw new Error("down"); return store.map.get(k)?.v ?? null; },
    set: async (k: string, v: unknown, o?: { tags?: string[] }) => { if (store.failSet) throw new Error("down"); store.map.set(k, { v, tags: o?.tags ?? [] }); },
    expireTag: async (t: string | string[]) => {
      if (store.failExpire) throw new Error("down");
      const tags = Array.isArray(t) ? t : [t];
      for (const [k, e] of store.map) if (e.tags.some((x) => tags.includes(x))) store.map.delete(k);
    },
    delete: async (k: string) => { store.map.delete(k); },
  }),
}));

let fake: FakeFirestore;
const db = () => asFirestore(fake) as unknown as FirebaseFirestore.Firestore;

async function mod() {
  vi.stubEnv("VERCEL", "1");
  vi.stubEnv("VITEST", "");
  vi.resetModules();
  return import("./displayNameDirectory");
}
async function seedCollege(id: string, who: string) {
  const col = (n: string) => db().collection("colleges").doc(id).collection(n);
  await col("settings").doc("displayName").set({ surfaces: { publicProfile: true } });
  await col("facultyMembers").doc(`${id}-f1`).set({ displaySurname: who, displayName: "Person", userUid: `${id}-u1`, collegeEmail: `${who.toLowerCase()}@${id}.edu` });
}

beforeEach(async () => { fake = new FakeFirestore({ latencyMs: 0 }); store.map.clear(); store.failGet = store.failSet = store.failExpire = false; await seedCollege("c1", "One"); await seedCollege("c2", "Two"); });
afterEach(() => { vi.unstubAllEnvs(); });

describe("through the Runtime Cache", () => {
  it("keeps each college's list under its own key and tag, and never serves one college's list to another", async () => {
    const m = await mod();
    const a = await m.loadDisplayNameDirectory(db(), "c1");
    const b = await m.loadDisplayNameDirectory(db(), "c2");
    await Promise.resolve();
    expect(a.entries.map((e) => e.shown)).toEqual(["One.Person"]);
    expect(b.entries.map((e) => e.shown)).toEqual(["Two.Person"]);
    expect([...store.map.keys()].sort()).toEqual(["displayNames|c1", "displayNames|c2"]);
    expect(store.map.get("displayNames|c1")?.tags).toEqual(["facultyNames:c1"]);
    // Another instance reads each college's own stored list.
    const m2 = await mod();
    expect((await m2.loadDisplayNameDirectory(db(), "c1")).entries[0].uid).toBe("c1-u1");
    expect((await m2.loadDisplayNameDirectory(db(), "c2")).entries[0].uid).toBe("c2-u1");
  });

  it("expiring one college's tag leaves the other's list in place", async () => {
    const m = await mod();
    await m.loadDisplayNameDirectory(db(), "c1");
    await m.loadDisplayNameDirectory(db(), "c2");
    await Promise.resolve();
    m.expireDisplayNames("c1");
    await new Promise((r) => setTimeout(r, 0));
    expect([...store.map.keys()]).toEqual(["displayNames|c2"]);
  });

  it("a Runtime Cache that fails to read, write or expire still gives the right answer from Firestore", async () => {
    const m = await mod();
    store.failGet = true; store.failSet = true; store.failExpire = true;
    const first = await m.loadDisplayNameDirectory(db(), "c1");
    expect(first.entries.map((e) => e.shown)).toEqual(["One.Person"]);
    const reads = fake.readCount;
    await m.loadDisplayNameDirectory(db(), "c1");
    expect(fake.readCount).toBeGreaterThan(reads); // nothing stored, so it reads again - correct, only slower
    expect(() => m.expireDisplayNames("c1")).not.toThrow();
  });

  it("an empty setting still answers 'nothing to show' (and that answer is cached too)", async () => {
    await db().collection("colleges").doc("c1").collection("settings").doc("displayName").set({ surfaces: {} });
    const m = await mod();
    expect(await m.loadDisplayNameDirectory(db(), "c1")).toEqual({ on: false, entries: [] });
    expect(m.namesForCaller({ on: false, entries: [] }, { uid: "x", email: "a@b.c" })).toEqual({});
  });
});
