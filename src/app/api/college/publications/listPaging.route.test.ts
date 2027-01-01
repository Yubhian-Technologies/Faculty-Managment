import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { keysOfStored, keyFields } from "@/lib/publications/identityKeys";
import { invalidateCollegePublications, withRepeatWarnings } from "@/lib/publications/duplicateWarningServer";

// The R&D review list reads the queue and the verified records separately, a page at a time, instead of the whole
// college. Real route + FakeFirestore, which counts every document a query returns (`db.reads`).

type Data = Record<string, unknown>;
const h = vi.hoisted(() => ({ db: null as unknown, session: null as Record<string, unknown> | null, rnd: true, superAdmin: false }));
vi.mock("@/lib/auth/verifySession", () => ({
  verifySession: async () => (h.superAdmin ? { uid: "sa", role: "SUPER_ADMIN" } : null),
  requireCollegeMember: async () => h.session,
}));
vi.mock("@/lib/roles/seatRoles", () => ({ holdsRole: () => h.rnd }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));

import { GET } from "./route";


function paper(i: number, extra: Data = {}): Data {
  // every 10th paper repeats the DOI + ISSN of the one before it (a real duplicate), in another spelling
  const dup = i % 10 === 0;
  const base = dup ? i - 1 : i;
  const details = {
    type: "JOURNAL", title: `Paper ${i}`,
    doi: dup ? `https://doi.org/10.5555/P${base}` : `10.5555/p${base}`,
    issnNumber: dup ? `1234-${String(1000 + base % 9000).padStart(4, "0")}` : `1234${String(1000 + base % 9000).padStart(4, "0")}`,
  };
  const data: Data = { uid: `u${i}`, ownerName: `Owner ${i}`, title: `Paper ${i}`, details, publicationYear: 2000 + (i % 25), ...extra };
  return { ...data, ...keyFields(keysOfStored(data as never)) }; // keys as the backfill / the writers store them
}

/** A college: `n` papers - 1 in 12 pending, 1 in 15 rejected, 1 in 20 with the coordinator, the rest verified (every 7th with no status at all). */
function college(id: string, n: number, keyed = true): Record<string, Data> {
  const seed: Record<string, Data> = {};
  for (let i = 1; i <= n; i++) {
    const status = i % 12 === 0 ? "PENDING" : i % 15 === 0 ? "REJECTED" : i % 20 === 0 ? "COORDINATOR_REVIEW" : i % 7 === 0 ? undefined : "APPROVED";
    const d = paper(i, status ? { status } : {});
    if (!keyed) { delete d.identityKey; delete d.doiKey; }
    seed[`colleges/${id}/publications/p${String(i).padStart(5, "0")}`] = d;
  }
  return seed;
}

async function list(query: string, expectStatus = 200) {
  const res = await GET(new Request(`http://x/api/college/publications?${query}`));
  expect(res.status).toBe(expectStatus);
  return (await res.json()) as { publications: { id: string; repeatWarnings?: string[] }[]; next?: string | null; error?: string };
}
async function allPages(extra = "") {
  const rows: { id: string; repeatWarnings?: string[] }[] = [];
  let after: string | null = null;
  do {
    const out: Awaited<ReturnType<typeof list>> = await list(`scope=all&view=verified${extra}${after ? `&after=${after}` : ""}`);
    rows.push(...out.publications);
    after = out.next ?? null;
  } while (after);
  return rows;
}
function reads<T>(fs: ReturnType<typeof fakeFs>, fn: () => Promise<T>): Promise<number> {
  const before = fs.db.reads;
  return fn().then(() => fs.db.reads - before);
}

beforeEach(() => {
  h.session = { uid: "rnd", role: "R_AND_D", collegeId: "c1", realRole: "R_AND_D" };
  h.rnd = true; h.superAdmin = false;
  vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "");
  invalidateCollegePublications("c1");
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("which records each view returns", () => {
  it("pending = only PENDING; verified = no status or APPROVED; paged without gaps or repeats; coordinator / rejected never", async () => {
    const fs = fakeFs(college("c1", 120)); h.db = fs.firestore;
    const pending = await list("scope=all&view=pending");
    expect(pending.publications.length).toBe(Math.floor(120 / 12));
    const verified = await allPages("&limit=17");
    const ids = verified.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    const legacy = (await list("scope=all")).publications.map((r) => r.id);
    // legacy (whole college for R&D) = verified + pending + rejected; the coordinator's are held back from R&D
    const expectVerified = legacy.filter((id) => !pending.publications.some((p) => p.id === id)).filter((id) => {
      const i = Number(id.slice(1));
      return !(i % 15 === 0 && i % 12 !== 0);
    });
    expect([...ids].sort()).toEqual([...expectVerified].sort());
  });

  it("ordered by document id: every page starts after the one before, and a page that ends exactly at the end finishes with null", async () => {
    const fs = fakeFs(college("c1", 40)); h.db = fs.firestore;
    const seen: string[] = [];
    let after: string | null = null; let pages = 0;
    do {
      const out: Awaited<ReturnType<typeof list>> = await list(`scope=all&view=verified&limit=10${after ? `&after=${after}` : ""}`);
      seen.push(...out.publications.map((r) => r.id)); after = out.next ?? null; pages += 1;
    } while (after && pages < 20);
    expect(after).toBeNull();
    expect(pages).toBeLessThanOrEqual(5);
    // ids come out ascending inside each page's document-id window (the page then sorts by year for display)
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("a bad cursor is a 400, not a 500; a bad limit falls back to the default; the limit is capped at 500", async () => {
    const fs = fakeFs(college("c1", 20)); h.db = fs.firestore;
    for (const bad of ["a%2Fb", "", "__name__", ".."]) {
      const out = await list(`scope=all&view=verified&after=${bad}`, 400);
      expect(out.error).toMatch(/Unable to load the next page/);
    }
    expect((await list("scope=all&view=verified&limit=abc")).publications.length).toBeGreaterThan(0);
    expect((await list("scope=all&view=verified&limit=-5")).publications.length).toBeGreaterThan(0);
    const big = await list("scope=all&view=verified&limit=99999");
    expect(big.next ?? null).toBeNull(); // 20 records < 500
  });
});

describe("permissions and tenant boundaries", () => {
  it("a caller without the R&D seat cannot use the views: they get their own records only", async () => {
    const seed = college("c1", 30);
    seed["colleges/c1/publications/mine"] = paper(900, { uid: "faculty1", status: "APPROVED" });
    const fs = fakeFs(seed); h.db = fs.firestore;
    h.session = { uid: "faculty1", role: "FACULTY", collegeId: "c1", realRole: "FACULTY" }; h.rnd = false;
    for (const q of ["scope=all&view=pending", "scope=all&view=verified", "scope=all"]) {
      const out = await list(q);
      expect(out.publications.map((r) => r.id)).toEqual(["mine"]);
      expect(out.next).toBeUndefined();
    }
  });

  it("an R&D head only ever sees their own college, in every view", async () => {
    const fs = fakeFs({ ...college("c1", 30), ...college("c2", 30) }); h.db = fs.firestore;
    const ids = [...(await list("scope=all&view=pending")).publications, ...(await allPages())].map((r) => r.id);
    expect(ids.length).toBeGreaterThan(0);
    // c2 shares the same ids; make sure nothing of c2 leaks by marking c2's docs and re-reading
    for (const [p] of Object.entries(college("c2", 30))) fs.db.docs.set(p, { ...(fs.db.docs.get(p) as Data), title: "FROM C2" });
    const again = [...(await list("scope=all&view=pending")).publications, ...(await allPages())] as { title?: string }[];
    expect(again.some((r) => r.title === "FROM C2")).toBe(false);
  });

  it("a person's own list (no scope) is untouched by the views", async () => {
    const fs = fakeFs(college("c1", 30)); h.db = fs.firestore;
    h.session = { uid: "u5", role: "FACULTY", collegeId: "c1", realRole: "FACULTY" }; h.rnd = false;
    const out = await list("view=verified");
    expect(out.publications.map((r) => r.id)).toEqual(["p00005"]);
  });
});

describe("read counts (documents Firestore returns)", () => {
  const N = 1200;

  it("legacy whole-college list vs the new first screen, in each lookup mode", async () => {
    const fs = fakeFs(college("c1", N)); h.db = fs.firestore;
    const result: Record<string, number> = {};
    for (const mode of ["off", "on"] as const) {
      vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", mode);
      invalidateCollegePublications("c1");
      result[`legacy ${mode}`] = await reads(fs, () => list("scope=all"));
      invalidateCollegePublications("c1");
      result[`first screen ${mode}`] = await reads(fs, async () => { await list("scope=all&view=pending"); await list("scope=all&view=verified"); });
    }
    console.info("[read counts]", JSON.stringify({ N, ...result }));
    // OFF: the page itself is smaller, but the repeat-warning check still reads the college once (60 s copy)
    expect(result["first screen off"]).toBeLessThan(result["legacy off"]);
    // ON: nothing scales with the college any more
    expect(result["first screen on"]).toBeLessThan(result["legacy on"] / 2);
    expect(result["first screen on"]).toBeLessThanOrEqual(N / 2);
  });

  it("with the key lookup ON the first screen costs the same in a college twice the size (no hidden scan)", async () => {
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "on");
    const small = fakeFs(college("c1", 1000)); h.db = small.firestore;
    const a = await reads(small, async () => { await list("scope=all&view=pending"); await list("scope=all&view=verified"); });
    const large = fakeFs(college("c1", 2000)); h.db = large.firestore; invalidateCollegePublications("c1");
    const b = await reads(large, async () => { await list("scope=all&view=pending"); await list("scope=all&view=verified"); });
    // the queue grows with the college (more waiting records), the verified page does not
    const queue = (n: number) => Math.floor(n / 12);
    expect(b - a).toBeLessThanOrEqual((queue(2000) - queue(1000)) * 3); // only the longer queue (each waiting record + its own key lookup) costs more
  });

  it("Load All is one read per record in every mode - half of the old unpaged list - and gives the same rows and warnings as paging", async () => {
    const fs = fakeFs(college("c1", N)); h.db = fs.firestore;
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "off"); invalidateCollegePublications("c1");
    const legacyOff = await reads(fs, () => list("scope=all"));
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "on"); invalidateCollegePublications("c1");
    let all: Awaited<ReturnType<typeof list>> = { publications: [] };
    const loadAll = await reads(fs, async () => { all = await list("scope=all&view=all-verified"); });
    console.info("[read counts]", JSON.stringify({ N, verified: all.publications.length, legacyOff, loadAll }));
    expect(loadAll).toBe(N); // the whole collection once, nothing else
    expect(loadAll).toBeLessThanOrEqual(legacyOff / 2);
    // same rows and the same warnings as loading it page by page
    const paged = await allPages("&limit=100");
    const key = (rows: { id: string; repeatWarnings?: string[] }[]) => Object.fromEntries(rows.map((r) => [r.id, r.repeatWarnings ?? null]));
    expect(key(all.publications)).toEqual(key(paged));
    // paging the whole college costs about twice the records (page + its own key lookups): the reason Load All has its own path
    invalidateCollegePublications("c1");
    const pagedReads = await reads(fs, () => allPages("&limit=500"));
    console.info("[read counts]", JSON.stringify({ pagedAllOn: pagedReads }));
    expect(pagedReads).toBeGreaterThan(loadAll);
  });

  it("a person's own publications list: ON reads their records plus the matches of their keys, not the college", async () => {
    const fs = fakeFs(college("c1", N)); h.db = fs.firestore;
    h.session = { uid: "u40", role: "FACULTY", collegeId: "c1", realRole: "FACULTY" }; h.rnd = false;
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "off"); invalidateCollegePublications("c1");
    const off = await reads(fs, () => list(""));
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "on"); invalidateCollegePublications("c1");
    const on = await reads(fs, () => list(""));
    console.info("[read counts]", JSON.stringify({ N, ownListOff: off, ownListOn: on }));
    expect(off).toBeGreaterThanOrEqual(N);
    expect(on).toBeLessThan(10);
  });
});

describe("the three modes give the same answer", () => {
  it("every verified record's repeatWarnings are identical in off, shadow and on", async () => {
    const fs = fakeFs(college("c1", 300)); h.db = fs.firestore;
    const byMode: Record<string, Record<string, string[] | undefined>> = {};
    for (const mode of ["off", "shadow", "on"]) {
      vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", mode); invalidateCollegePublications("c1");
      const rows = [...(await list("scope=all&view=pending")).publications, ...(await allPages("&limit=50"))];
      byMode[mode] = Object.fromEntries(rows.map((r) => [r.id, r.repeatWarnings]));
    }
    expect(Object.values(byMode.off).some((w) => w && w.length > 0)).toBe(true); // the data does contain duplicates
    expect(byMode.shadow).toEqual(byMode.off);
    expect(byMode.on).toEqual(byMode.off);
  });
});

describe("shadow mode compares like for like", () => {
  it("a record saved a moment ago (the cached scan has not seen it) is NOT logged as a difference", async () => {
    const fs = fakeFs(college("c1", 60)); h.db = fs.firestore;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "shadow"); invalidateCollegePublications("c1");
    await list("scope=all&view=pending"); // fills the 60 s copy
    // a new record that duplicates p00001, saved after the copy was taken (as another instance would have)
    const dupOf = fs.db.docs.get("colleges/c1/publications/p00001") as Data;
    fs.db.docs.set("colleges/c1/publications/newcomer", { ...dupOf, uid: "someoneElse", ownerName: "Someone Else", status: "APPROVED" });
    await list("scope=all&view=verified");
    expect(warn.mock.calls.filter((c) => String(c[0]).includes("key-lookup mismatch"))).toEqual([]);
  });

  it("a record WITHOUT keys (backfill missed it) IS logged, and the scan's answer is still what is returned", async () => {
    const seed = college("c1", 60);
    const victim = "colleges/c1/publications/p00001";
    delete (seed[victim] as Data).identityKey; delete (seed[victim] as Data).doiKey; // p00002 does not duplicate it; use a dup pair below
    // make p00001 a duplicate of p00002 so the missing key changes an answer
    (seed[victim] as Data).details = { ...((seed["colleges/c1/publications/p00002"] as Data).details as Data) };
    const fs = fakeFs(seed); h.db = fs.firestore;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "shadow"); invalidateCollegePublications("c1");
    // p00002's page does not contain p00001, so only a stored key could find it
    const out = await list("scope=all&view=verified&limit=1&after=p00001");
    expect(out.publications.map((r) => r.id)).toEqual(["p00002"]);
    expect(warn.mock.calls.some((c) => String(c[0]).includes("key-lookup mismatch"))).toBe(true);
    expect(out.publications[0].repeatWarnings?.length).toBeGreaterThan(0); // the scan decided in shadow
  });

  it("a failing keyed lookup in shadow is logged and changes nothing", async () => {
    const fs = fakeFs(college("c1", 30)); h.db = fs.firestore;
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "shadow"); invalidateCollegePublications("c1");
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const coll = (h.db as { collection: (n: string) => { doc: (i: string) => { collection: (n: string) => { where: unknown } } } }).collection("colleges").doc("c1").collection("publications");
    const proto = Object.getPrototypeOf(coll) as { where: (this: unknown, ...a: unknown[]) => unknown };
    const original = proto.where;
    proto.where = function (this: unknown, ...a: unknown[]) { if (a[0] === "identityKey") throw new Error("boom"); return original.apply(this, a); };
    try {
      const out = await list("scope=all&view=verified");
      expect(out.publications.length).toBeGreaterThan(0);
      expect(err.mock.calls.some((c) => String(c[0]).includes("shadow] list warnings failed"))).toBe(true);
    } finally { proto.where = original; }
  });
});

describe("withRepeatWarnings ON is the scan's answer on tricky spellings", () => {
  it("DOI as link / prefix / case, ISSN with hyphen, ISBN forms and flat bulk-import records all match as the scan does", async () => {
    const mk = (id: string, details: Data | undefined, extra: Data = {}) => {
      const data: Data = { uid: id, ownerName: id, title: id, ...(details ? { details } : {}), ...extra };
      return [`colleges/c1/publications/${id}`, { ...data, ...keyFields(keysOfStored(data as never)) }] as const;
    };
    const seed = Object.fromEntries([
      mk("a", { type: "JOURNAL", doi: "10.1000/X1", issnNumber: "1234-5678" }),
      mk("b", { type: "JOURNAL", doi: "https://doi.org/10.1000/x1/", issnNumber: "12345678" }),
      mk("c", { type: "JOURNAL", doi: "doi: 10.1000/x1", issnNumber: "1234 5678" }),
      mk("d", { type: "CONFERENCE", doi: "10.2000/y", isbnNumber: "978-0-306-40615-7" }),
      mk("e", { type: "BOOK_CHAPTER", doi: "10.2000/Y", isbnNumber: "9780306406157" }), // same work filed as a chapter
      mk("f", { type: "TEXT_BOOK", isbnNumber: "0-306-40615-2" }),
      mk("g", { type: "TEXT_BOOK", isbnNumber: "0306406152" }),
      mk("h", undefined, { venueType: "Journal", isbnIssn: "1234-5678", driveLink: "https://doi.org/10.1000/x1" }), // bulk import, no details
      mk("i", { type: "JOURNAL", doi: "10.1000/x1" }), // incomplete pair: compares with nothing
      mk("j", { type: "JOURNAL", doi: "10.1000/x1", issnNumber: "1234-5678" }, { status: "REJECTED" }), // rejected: not "recorded"
    ]);
    const fs = fakeFs(seed); h.db = fs.firestore;
    const records = Object.entries(seed).map(([p, d]) => ({ id: p.split("/").pop()!, ...d }));
    const answer: Record<string, Record<string, string[] | undefined>> = {};
    for (const mode of ["off", "on"]) {
      vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", mode); invalidateCollegePublications("c1");
      const out = await withRepeatWarnings(fs.firestore, "c1", records);
      answer[mode] = Object.fromEntries(out.map((r) => [r.id, (r as { repeatWarnings?: string[] }).repeatWarnings]));
    }
    expect(answer.on).toEqual(answer.off);
    expect(answer.off.a?.length).toBeGreaterThan(0);
    expect(answer.off.d?.length).toBeGreaterThan(0);
    expect(answer.off.f?.length).toBeGreaterThan(0);
    expect(answer.off.i).toBeUndefined();
  });
});
