import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { asFirestore, FakeFirestore } from "@/test-support/fakeFirestore";

// An in-memory stand-in for the Vercel Runtime Cache with the same contract (ttl, tags, expireSharedTags).
const store = new Map<string, { at: number; value: unknown; ttl: number; tags: string[] }>();
vi.mock("@/lib/cache/sharedCache", () => ({
  sharedCached: async (key: string, ttlMs: number, load: () => Promise<unknown>, tags: string[] = []) => {
    const hit = store.get(key);
    if (hit && Date.now() - hit.at < hit.ttl) return JSON.parse(JSON.stringify(hit.value));
    const value = await load();
    store.set(key, { at: Date.now(), value: JSON.parse(JSON.stringify(value)), ttl: ttlMs, tags });
    return value;
  },
  expireSharedTags: (tags: string[]) => { for (const [k, v] of store) if (v.tags.some((t) => tags.includes(t))) store.delete(k); },
}));

let fake: FakeFirestore;
let session = { uid: "u-caller", email: "caller@college.edu", collegeId: "c1" };
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeContext: async () => session }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => asFirestore(fake) }));

import { formatDisplayName } from "@/lib/faculty/displayNameSettings";
import { loadDisplayNameDirectory, namesForCaller, expireDisplayNames, DISPLAY_NAMES_TTL_MS } from "./displayNameDirectory";
import { GET } from "@/app/api/college/faculty-display-names/route";

type Db = FirebaseFirestore.Firestore;
const db = () => asFirestore(fake) as unknown as Db;
const T0 = new Date("2026-12-15T05:00:00Z");
beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0); });
afterAll(() => { vi.useRealTimers(); });

// REFERENCE: the route exactly as it was before the cache - the setting and every faculty record read on every call.
async function legacyNames(collegeId: string, caller: { uid: string; email?: string | null }): Promise<Record<string, string>> {
  const { effectiveDisplayNameSettings } = await import("@/lib/faculty/displayNameSettings");
  const collegeRef = db().collection("colleges").doc(collegeId);
  const settings = effectiveDisplayNameSettings((await collegeRef.collection("settings").doc("displayName").get()).data());
  if (!Object.values(settings).some(Boolean)) return {};
  const snap = await collegeRef.collection("facultyMembers").where("displaySurname", ">", "").get();
  const names: Record<string, string> = {};
  const ownEmail = caller.email?.trim().toLowerCase();
  for (const d of snap.docs) {
    const f = d.data() as { displaySurname?: string; displayName?: string; honorific?: string; userUid?: string; collegeEmail?: string };
    const surname = f.displaySurname?.trim();
    const name = f.displayName?.trim();
    if (!surname || !name) continue;
    const shown = formatDisplayName(surname, name, f.honorific);
    names[d.id] = shown;
    if (f.userUid) names[f.userUid] = shown;
    if (ownEmail && f.collegeEmail?.trim().toLowerCase() === ownEmail && !names[caller.uid]) names[caller.uid] = shown;
  }
  return names;
}

const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

async function seed(collegeId: string, opts: { on: boolean; seedNo?: number; count?: number } = { on: true }) {
  fake = new FakeFirestore({ latencyMs: 0 });
  store.clear();
  const col = (n: string) => db().collection("colleges").doc(collegeId).collection(n);
  if (opts.on) await col("settings").doc("displayName").set({ surfaces: { publicProfile: true } });
  const r = rng(opts.seedNo ?? 1);
  for (let i = 0; i < (opts.count ?? 25); i++) {
    await col("facultyMembers").doc(`f${i}`).set({
      // Some have only one part (skipped), some a blank, some an honorific, some a login, some only a college email.
      ...(r() < 0.8 ? { displaySurname: r() < 0.9 ? `S${i}.` : "  " } : {}),
      ...(r() < 0.9 ? { displayName: r() < 0.9 ? `Name ${i}` : " " } : {}),
      ...(r() < 0.3 ? { honorific: r() < 0.5 ? "Dr" : "mrs." } : {}),
      ...(r() < 0.5 ? { userUid: `u${i}` } : {}),
      ...(r() < 0.5 ? { collegeEmail: r() < 0.5 ? `Person${i}@College.edu` : `person${i}@college.edu` } : {}),
    });
  }
}

describe("the shared directory gives every caller exactly what the route always returned", () => {
  it("matches for randomised faculty and several callers (linked login, email-matched login, stranger)", async () => {
    for (let seedNo = 1; seedNo <= 25; seedNo++) {
      await seed("c1", { on: true, seedNo, count: 5 + seedNo });
      const dir = await loadDisplayNameDirectory(db(), "c1");
      for (const caller of [
        { uid: "u3", email: "someone@else.edu" },        // linked by uid
        { uid: "login-x", email: "PERSON4@college.EDU" }, // matched by college email, different case
        { uid: "u2", email: "person2@college.edu" },      // uid AND email both match the same record
        { uid: "nobody", email: null },
        { uid: "nobody", email: "  " },
      ]) {
        expect(namesForCaller(dir, caller), `seed ${seedNo} caller ${caller.uid}/${caller.email}`).toEqual(await legacyNames("c1", caller));
      }
    }
  });

  it("answers {} and lists nothing when the college ticked no place", async () => {
    await seed("c1", { on: false });
    const dir = await loadDisplayNameDirectory(db(), "c1");
    expect(dir).toEqual({ on: false, entries: [] });
    expect(namesForCaller(dir, { uid: "u1", email: "a@b.c" })).toEqual({});
    expect(await legacyNames("c1", { uid: "u1" })).toEqual({});
  });
});

describe("what it saves, and when it stays fresh", () => {
  const reads = async (fn: () => Promise<unknown>) => { const b = fake.readCount; await fn(); return fake.readCount - b; };

  it("the first call reads the setting and the faculty; later calls (any caller) read nothing", async () => {
    await seed("c1", { on: true, count: 40 });
    const first = await reads(() => loadDisplayNameDirectory(db(), "c1"));
    expect(first).toBeGreaterThan(1);
    expect(await reads(() => loadDisplayNameDirectory(db(), "c1"))).toBe(0);
    expect(await reads(async () => { await loadDisplayNameDirectory(db(), "c1"); })).toBe(0);
  });

  it("a college that ticked nothing is cached too (no setting read on every call)", async () => {
    await seed("c1", { on: false });
    expect(await reads(() => loadDisplayNameDirectory(db(), "c1"))).toBe(1);
    expect(await reads(() => loadDisplayNameDirectory(db(), "c1"))).toBe(0);
  });

  it("is kept per college", async () => {
    await seed("c1", { on: true, count: 5 });
    await db().collection("colleges").doc("c2").collection("settings").doc("displayName").set({ surfaces: { publicProfile: true } });
    await db().collection("colleges").doc("c2").collection("facultyMembers").doc("x").set({ displaySurname: "Z", displayName: "Other" });
    expect((await loadDisplayNameDirectory(db(), "c1")).entries.some((e) => e.shown.includes("Other"))).toBe(false);
    expect((await loadDisplayNameDirectory(db(), "c2")).entries.map((e) => e.shown)).toEqual(["Z.Other"]);
  });

  it("a change shows at once after the writer expires it, and not before (the TTL is the bound)", async () => {
    await seed("c1", { on: true, count: 3 });
    const col = db().collection("colleges").doc("c1").collection("facultyMembers");
    await col.doc("fnew").set({ displaySurname: "New", displayName: "Person", userUid: "unew" });
    await col.doc("fnew").update({ displayName: "Changed" });
    await loadDisplayNameDirectory(db(), "c1");
    await col.doc("fnew").update({ displayName: "Edited again" });
    expect(namesForCaller(await loadDisplayNameDirectory(db(), "c1"), { uid: "x" })["fnew"]).toBe("New.Changed");
    expireDisplayNames("c1"); // what the editing routes call after they save
    expect(namesForCaller(await loadDisplayNameDirectory(db(), "c1"), { uid: "x" })["fnew"]).toBe("New.Edited again");
  });

  it("ticking a place in the setting shows after the expiry; and the entry ends after 10 minutes on its own", async () => {
    await seed("c1", { on: false });
    expect((await loadDisplayNameDirectory(db(), "c1")).on).toBe(false);
    await db().collection("colleges").doc("c1").collection("settings").doc("displayName").set({ surfaces: { publicProfile: true } });
    await db().collection("colleges").doc("c1").collection("facultyMembers").doc("f1").set({ displaySurname: "A", displayName: "B" });
    expect((await loadDisplayNameDirectory(db(), "c1")).on).toBe(false); // still the cached answer
    vi.setSystemTime(new Date(T0.getTime() + DISPLAY_NAMES_TTL_MS + 1000));
    expect((await loadDisplayNameDirectory(db(), "c1")).on).toBe(true);   // the TTL ended
    vi.setSystemTime(T0);
  });
});

describe("GET /api/college/faculty-display-names", () => {
  const call = async () => { const res = await GET(new Request("http://x/api/college/faculty-display-names")); expect(res.status).toBe(200); return (await res.json()) as { names: Record<string, string> }; };

  it("returns the same body as before for different callers, reading the faculty only once", async () => {
    await seed("c1", { on: true, seedNo: 7, count: 30 });
    session = { uid: "u3", email: "x@y.z", collegeId: "c1" };
    const b = fake.readCount;
    const a = await call();
    const firstReads = fake.readCount - b;
    expect(a.names).toEqual(await legacyNames("c1", { uid: "u3", email: "x@y.z" }));
    const afterFirst = fake.readCount;
    session = { uid: "other-login", email: "PERSON4@college.edu", collegeId: "c1" };
    const other = await call();
    expect(fake.readCount - afterFirst).toBe(0); // a second caller: nothing read
    expect(other.names).toEqual(await legacyNames("c1", { uid: "other-login", email: "PERSON4@college.edu" }));
    expect(firstReads).toBeGreaterThan(1);
  });

  it("answers {names:{}} when no place is ticked", async () => {
    await seed("c1", { on: false });
    session = { uid: "u1", email: "a@b.c", collegeId: "c1" };
    expect(await call()).toEqual({ names: {} });
  });

  it("never sends another person's college email or the directory to the browser", async () => {
    await seed("c1", { on: true, seedNo: 3, count: 20 });
    session = { uid: "u1", email: "a@b.c", collegeId: "c1" };
    const body = JSON.stringify(await call());
    expect(body).not.toMatch(/@college\.edu/i);
  });
});
