import { FieldValue } from "firebase-admin/firestore";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ROUTE-LEVEL: the real create / edit / delete / import / coordinator-edit handlers against an in-memory Firestore that
// records every write. Checks WHAT is stored (identityKey / doiKey), that a write that does not change an identity leaves the
// keys alone, and - round trip - that a record created through the real create route is then found by the real keyed lookup.

type Data = Record<string, unknown>;
const h = vi.hoisted(() => ({ session: null as null | Record<string, unknown>, db: null as unknown }));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => h.session, verifySession: async () => null }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: async () => undefined }));
vi.mock("@/lib/notify", () => ({ notify: async () => undefined, notifyRole: async () => undefined }));
vi.mock("@/lib/publications/resolveOwnerDesignation", () => ({ resolveOwnerDesignation: async () => undefined }));
vi.mock("@/lib/research/coordinatorReview", async (orig) => ({
  ...(await orig<typeof import("@/lib/research/coordinatorReview")>()),
  resolveSubmissionRoute: async () => ({ status: "PENDING" }),
  routeFields: () => ({}),
  notifyReviewer: async () => undefined,
  getCoordinatorDepartments: async () => ["CSE"],
}));

import { POST as createPublication } from "./route";
import { PATCH as editPublication, DELETE as deletePublication } from "./[id]/route";
import { POST as importPublications } from "./import/route";
import { PATCH as coordinatorReview } from "../research-review/route";
import { collegePublications } from "@/lib/publications/duplicateWarningServer";

// ---------------------------------------------------------------- the in-memory Firestore
interface Write { op: "add" | "set" | "update" | "delete"; path: string; data?: Data }
function makeStore(seed: Record<string, Data>) {
  const docs = new Map<string, Data>(Object.entries(seed));
  const writes: Write[] = [];
  let auto = 0;
  const idOf = (p: string) => p.slice(p.lastIndexOf("/") + 1);
  const childrenOf = (collPath: string) =>
    [...docs.entries()].filter(([p]) => p.startsWith(`${collPath}/`) && !p.slice(collPath.length + 1).includes("/")).sort(([a], [b]) => (a < b ? -1 : 1));
  const snapshot = (entries: [string, Data][]) => ({
    docs: entries.map(([p, d]) => ({ id: idOf(p), ref: docRef(p), data: () => d })), size: entries.length, empty: entries.length === 0,
  });
  const docRef = (path: string): Record<string, unknown> => ({
    id: idOf(path), path,
    get: async () => ({ exists: docs.has(path), id: idOf(path), data: () => docs.get(path) }),
    update: async (data: Data) => { writes.push({ op: "update", path, data }); },
    set: async (data: Data) => { writes.push({ op: "set", path, data }); docs.set(path, data); },
    delete: async () => { writes.push({ op: "delete", path }); docs.delete(path); },
    collection: (n: string) => collection(`${path}/${n}`),
  });
  const query = (collPath: string, filters: { f: string; op: string; v: unknown }[]): Record<string, unknown> => ({
    where: (f: string, op: string, v: unknown) => query(collPath, [...filters, { f, op, v }]),
    limit: () => query(collPath, filters),
    get: async () => snapshot(childrenOf(collPath).filter(([, d]) => filters.every((x) =>
      x.op === "==" ? d[x.f] === x.v
        : x.op === "in" ? (x.v as unknown[]).includes(d[x.f])
          : x.op === "array-contains" ? ((d[x.f] as unknown[]) ?? []).includes(x.v) : false))),
  });
  const collection = (path: string): Record<string, unknown> => ({
    ...query(path, []),
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${++auto}`}`),
    add: async (data: Data) => { const id = `new${++auto}`; writes.push({ op: "add", path: `${path}/${id}`, data }); docs.set(`${path}/${id}`, data); return { id }; },
  });
  const db = {
    collection: (n: string) => collection(n),
    // the guarded decision / edit writes run in a transaction: reads see the store, updates are recorded like any other write
    runTransaction: async <T,>(fn: (tx: { get: (r: { get: () => Promise<unknown> }) => Promise<unknown>; update: (r: { update: (d: Data) => Promise<void> }, d: Data) => void }) => Promise<T>) =>
      fn({ get: (r) => r.get(), update: (r, d) => { void r.update(d); } }),
    batch: () => {
      const ops: { op: "set" | "update"; path: string; data: Data }[] = [];
      return {
        set: (ref: { path: string }, data: Data) => { ops.push({ op: "set", path: ref.path, data }); },
        update: (ref: { path: string }, data: Data) => { ops.push({ op: "update", path: ref.path, data }); },
        commit: async () => { for (const o of ops) { writes.push(o); if (o.op === "set") docs.set(o.path, o.data); } },
      };
    },
  };
  return { db, docs, writes };
}

// ---------------------------------------------------------------- scenario helpers
let n = 0;
const OWNER = "u-owner", OTHER = "u-other", RND = "u-rnd";
const USERS = (c: string): Record<string, Data> => ({
  [`colleges/${c}/users/${OWNER}`]: { name: "Owner One", role: "PANEL_MEMBER" },
  [`colleges/${c}/users/${OTHER}`]: { name: "Other Two", role: "PANEL_MEMBER" },
  [`colleges/${c}/users/${RND}`]: { name: "R&D Head", role: "R_AND_D" },
});
function world(extra: (c: string) => Record<string, Data> = () => ({}), who = OWNER, role = "PANEL_MEMBER") {
  const c = `col${++n}`; // a fresh college per test: the per-instance copy of the college never leaks between tests
  const store = makeStore({ ...USERS(c), ...extra(c) });
  h.db = store.db;
  h.session = { uid: who, role, roles: [role], collegeId: c };
  return { c, ...store };
}
const asRnd = () => { h.session = { ...(h.session as Data), uid: RND, role: "R_AND_D", roles: ["R_AND_D"] }; };
const req = (method: string, body: unknown) => new Request("http://x/api/college/publications", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

const journal = (over: Data = {}): Data => ({
  type: "JOURNAL", title: "A Paper", journalName: "Journal of Things", issnNumber: "1234-5678", doi: "https://doi.org/10.1000/ABC",
  monthYearOfPublication: "2026-03", indexedIn: [],
  authors: [{ name: "Ext Author", category: "FIRST_AUTHOR", authorType: "FACULTY", isInternal: false, affiliationCollegeId: "OTHERS", affiliationCollegeName: "" }],
  ...over,
});
const KEY = "JOURNAL|12345678|10.1000/abc";
const isDelete = (v: unknown) => !!v && typeof (v as { isEqual?: unknown }).isEqual === "function" && (v as FieldValue).isEqual(FieldValue.delete());
const updateOf = (w: Write[], path: string) => w.filter((x) => x.op === "update" && x.path === path).map((x) => x.data as Data);

beforeEach(() => { vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", ""); });
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

// ================================================================= CREATE
describe("POST /api/college/publications stores the duplicate-lookup keys", () => {
  it("a journal with an ISSN and a DOI is stored with both keys, in the normal form", async () => {
    const { writes } = world();
    const res = await createPublication(req("POST", { details: journal() }));
    expect(res.status).toBe(201);
    const add = writes.find((w) => w.op === "add")!.data as Data;
    expect(add.identityKey).toBe(KEY);
    expect(add.doiKey).toBe("10.1000/abc");
    // The record itself is what it always was.
    expect(add.uid).toBe(OWNER);
    expect(add.status).toBe("PENDING");
    expect((add.details as Data).doi).toBe("https://doi.org/10.1000/ABC"); // the typed value is kept as typed
  });

  it("an incomplete pair stores no identityKey (nothing is compared) but still the doiKey", async () => {
    const { writes } = world();
    await createPublication(req("POST", { details: journal({ issnNumber: "" }) }));
    const add = writes.find((w) => w.op === "add")!.data as Data;
    expect(add).not.toHaveProperty("identityKey");
    expect(add.doiKey).toBe("10.1000/abc");
  });

  it("no DOI and no ISSN: neither key is stored", async () => {
    const { writes } = world();
    await createPublication(req("POST", { details: journal({ issnNumber: "", doi: "" }) }));
    const add = writes.find((w) => w.op === "add")!.data as Data;
    expect(add).not.toHaveProperty("identityKey");
    expect(add).not.toHaveProperty("doiKey");
  });

  it("a text book is keyed by its ISBN alone", async () => {
    const { writes } = world();
    await createPublication(req("POST", { details: { ...journal(), type: "TEXT_BOOK", isbnNumber: "978-0-306-40615-7", issnNumber: undefined, doi: undefined, bookName: "Book", publisherName: "P" } }));
    const add = writes.find((w) => w.op === "add")!.data as Data;
    expect(add.identityKey).toBe("TEXT_BOOK|9780306406157");
    expect(add).not.toHaveProperty("doiKey");
  });

  it("a refused duplicate writes nothing at all", async () => {
    const { writes } = world((c) => ({ [`colleges/${c}/publications/old`]: { uid: OTHER, title: "Earlier", ownerName: "Other Two", status: "APPROVED", details: journal() } }));
    const res = await createPublication(req("POST", { details: journal() }));
    expect(res.status).toBe(409);
    expect(writes.filter((w) => w.op === "add")).toEqual([]);
  });

  it("drops this instance's copy of the college, so the next list on it sees the new record", async () => {
    const { c, db } = world();
    expect((await collegePublications(db as never, c)).length).toBe(0); // now cached
    await createPublication(req("POST", { details: journal() }));
    expect((await collegePublications(db as never, c)).length).toBe(1);
  });

  it("ROUND TRIP: a record the create route stored is found by the keyed lookup (mode on), and refused as a duplicate", async () => {
    const { writes, docs, c } = world();
    await createPublication(req("POST", { details: journal() }));
    const add = writes.find((w) => w.op === "add")!;
    expect(docs.get(add.path)).toBeDefined(); // as Firestore would hold it, keys included
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "on");
    h.session = { uid: OTHER, role: "PANEL_MEMBER", roles: ["PANEL_MEMBER"], collegeId: c };
    const again = await createPublication(req("POST", { details: journal({ title: "Same paper, entered again" }) }));
    expect(again.status).toBe(409);
    expect((await again.json() as { error: string }).error).toContain("already recorded");
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "off");
    expect((await createPublication(req("POST", { details: journal() }))).status).toBe(409); // the scan agrees
  });
});

// ================================================================= EDIT
const EXISTING = (over: Data = {}): Data => ({ uid: OWNER, title: "A Paper", ownerName: "Owner One", status: "APPROVED", internalAuthorUids: [], details: journal(), identityKey: KEY, doiKey: "10.1000/abc", ...over });

describe("PATCH /api/college/publications/[id] keeps the keys true to the identity the record holds afterwards", () => {
  it("owner edit: a new DOI moves both keys", async () => {
    const { writes, c } = world((c) => ({ [`colleges/${c}/publications/p1`]: EXISTING() }));
    const res = await editPublication(req("PATCH", { details: journal({ doi: "10.1000/NEW" }) }), idParams("p1"));
    expect(res.status).toBe(200);
    const [u] = updateOf(writes, `colleges/${c}/publications/p1`);
    expect(u.identityKey).toBe("JOURNAL|12345678|10.1000/new");
    expect(u.doiKey).toBe("10.1000/new");
  });

  it("owner edit that leaves the identity alone rewrites the same keys (never drops them)", async () => {
    const { writes, c } = world((c) => ({ [`colleges/${c}/publications/p1`]: EXISTING() }));
    await editPublication(req("PATCH", { details: journal({ title: "Better title" }) }), idParams("p1"));
    const [u] = updateOf(writes, `colleges/${c}/publications/p1`);
    expect(u.identityKey).toBe(KEY);
    expect(u.doiKey).toBe("10.1000/abc");
  });

  it("owner edit that makes the pair incomplete REMOVES the identityKey (not left stale), keeps the doiKey", async () => {
    const { writes, c } = world((c) => ({ [`colleges/${c}/publications/p1`]: EXISTING() }));
    await editPublication(req("PATCH", { details: journal({ issnNumber: "" }) }), idParams("p1"));
    const [u] = updateOf(writes, `colleges/${c}/publications/p1`);
    expect(isDelete(u.identityKey)).toBe(true);
    expect(u.doiKey).toBe("10.1000/abc");
  });

  it("owner edit without details (title / link only) keeps the keys of the details the record already holds", async () => {
    const { writes, c } = world((c) => ({ [`colleges/${c}/publications/p1`]: EXISTING() }));
    await editPublication(req("PATCH", { title: "Renamed", driveLink: "https://example.org/p" }), idParams("p1"));
    const [u] = updateOf(writes, `colleges/${c}/publications/p1`);
    expect(u.title).toBe("Renamed");
    expect(u.identityKey).toBe(KEY);
    expect(u.doiKey).toBe("10.1000/abc");
  });

  it("an edit that would introduce a pair already recorded elsewhere is refused and writes nothing", async () => {
    const other = journal({ doi: "10.1000/other" });
    const { writes } = world((c) => ({
      [`colleges/${c}/publications/p1`]: EXISTING(),
      [`colleges/${c}/publications/p2`]: { uid: OTHER, title: "Other", ownerName: "Other Two", status: "APPROVED", details: other, identityKey: "JOURNAL|12345678|10.1000/other", doiKey: "10.1000/other" },
    }));
    const res = await editPublication(req("PATCH", { details: other }), idParams("p1"));
    expect(res.status).toBe(409);
    expect(writes.filter((w) => w.op === "update")).toEqual([]);
  });

  it("R&D editing someone else's record: details move the keys", async () => {
    const { writes, c } = world((c) => ({ [`colleges/${c}/publications/p1`]: EXISTING() }));
    asRnd();
    const res = await editPublication(req("PATCH", { details: journal({ doi: "10.1000/RND" }) }), idParams("p1"));
    expect(res.status).toBe(200);
    const [u] = updateOf(writes, `colleges/${c}/publications/p1`);
    expect(u.doiKey).toBe("10.1000/rnd");
    expect(u.identityKey).toBe("JOURNAL|12345678|10.1000/rnd");
  });

  it("R&D editing a bulk-imported record's flat fields moves its keys with them", async () => {
    const flat: Data = { uid: OTHER, title: "Imported", ownerName: "Other Two", status: "APPROVED", venueType: "Journal", isbnIssn: "1234-5678", driveLink: "https://doi.org/10.5555/A", identityKey: "JOURNAL|12345678|10.5555/a", doiKey: "10.5555/a" };
    const { writes, c } = world((c) => ({ [`colleges/${c}/publications/imp`]: flat }));
    asRnd();
    await editPublication(req("PATCH", { driveLink: "https://doi.org/10.5555/B", isbnIssn: "9999-8888" }), idParams("imp"));
    const [u] = updateOf(writes, `colleges/${c}/publications/imp`);
    expect(u.identityKey).toBe("JOURNAL|99998888|10.5555/b");
    expect(u.doiKey).toBe("10.5555/b");
  });

  it("an R&D approve / reject decision does not touch the keys (the identity did not change)", async () => {
    const { writes, c } = world((c) => ({ [`colleges/${c}/publications/p1`]: EXISTING({ status: "PENDING" }) }));
    asRnd();
    const res = await editPublication(req("PATCH", { decision: "REJECTED", rejectionReason: "no", expectedUpdatedAt: 0 }), idParams("p1"));
    expect(res.status).toBe(200);
    const [u] = updateOf(writes, `colleges/${c}/publications/p1`);
    expect(u.status).toBe("REJECTED");
    expect(u).not.toHaveProperty("identityKey");
    expect(u).not.toHaveProperty("doiKey");
  });

  it("a REJECTED record leaves the duplicate check at once on this instance (its copy of the college is dropped)", async () => {
    const { c, db } = world((c) => ({ [`colleges/${c}/publications/p1`]: EXISTING({ status: "PENDING" }) }));
    expect((await collegePublications(db as never, c)).map((r) => r.id)).toEqual(["p1"]);
    asRnd();
    await editPublication(req("PATCH", { decision: "REJECTED", rejectionReason: "no", expectedUpdatedAt: 0 }), idParams("p1"));
    // The fake does not apply updates, so what is checked is that the cached copy was dropped and re-read.
    const reread = vi.spyOn(db as unknown as { collection: (n: string) => unknown }, "collection");
    await collegePublications(db as never, c);
    expect(reread).toHaveBeenCalled();
  });

  it("delete removes the record and its copy on this instance", async () => {
    const { writes, c, db } = world((c) => ({ [`colleges/${c}/publications/p1`]: EXISTING() }));
    expect((await collegePublications(db as never, c)).length).toBe(1);
    const res = await deletePublication(req("DELETE", {}), idParams("p1"));
    expect(res.status).toBe(200);
    expect(writes.some((w) => w.op === "delete" && w.path === `colleges/${c}/publications/p1`)).toBe(true);
    expect((await collegePublications(db as never, c)).length).toBe(0);
  });
});

// ================================================================= BULK IMPORT
describe("POST /api/college/publications/import", () => {
  const row = (over: Data = {}) => ({
    ownerName: "Owner One", citation: 'Rao A., "A Fresh Paper", Journal of Things, vol. 1, 2026', year: "2026", sourceTitle: "Journal of Things",
    venueType: "Journal", isbnIssn: "1111-2222", paperLink: "10.1000/aaa", ...over,
  });

  it("stores both keys on each imported record, judges rows by the index, and catches a repeat inside the same file", async () => {
    const { writes, c } = world((c) => ({
      [`colleges/${c}/publications/old`]: { uid: OTHER, title: "Already here", ownerName: "Other Two", status: "APPROVED", venueType: "Journal", isbnIssn: "3333-4444", driveLink: "https://doi.org/10.1000/old", identityKey: "JOURNAL|33334444|10.1000/old", doiKey: "10.1000/old" },
    }), RND, "R_AND_D");
    const res = await importPublications(req("POST", { records: [
      row(),                                              // new
      row({ paperLink: "10.1000/old", isbnIssn: "3333-4444" }), // already recorded in the college
      row(),                                              // the first row again, in the same file
    ] }));
    expect(res.status).toBe(201);
    const body = await res.json() as { created: number; failed: { row: number; error: string }[] };
    expect(body.created).toBe(1);
    expect(body.failed.map((f) => f.row)).toEqual([3, 4]);
    expect(body.failed.every((f) => f.error.includes("already recorded"))).toBe(true);
    const sets = writes.filter((w) => w.op === "set" && w.path.startsWith(`colleges/${c}/publications/`));
    expect(sets).toHaveLength(1);
    expect(sets[0].data).toMatchObject({ identityKey: "JOURNAL|11112222|10.1000/aaa", doiKey: "10.1000/aaa", venueType: "Journal", isbnIssn: "1111-2222" });
  });

  it("the same verdicts with the key lookup on (the college is not read; only the rows' identities are looked up)", async () => {
    const { writes } = world((c) => ({
      [`colleges/${c}/publications/old`]: { uid: OTHER, title: "Already here", ownerName: "Other Two", status: "APPROVED", venueType: "Journal", isbnIssn: "3333-4444", driveLink: "https://doi.org/10.1000/old", identityKey: "JOURNAL|33334444|10.1000/old", doiKey: "10.1000/old" },
    }), RND, "R_AND_D");
    vi.stubEnv("PUBLICATIONS_KEY_LOOKUP", "on");
    const res = await importPublications(req("POST", { records: [row(), row({ paperLink: "10.1000/old", isbnIssn: "3333-4444" }), row()] }));
    const body = await res.json() as { created: number; failed: { row: number }[] };
    expect(body.created).toBe(1);
    expect(body.failed.map((f) => f.row)).toEqual([3, 4]);
    expect(writes.filter((w) => w.op === "set")).toHaveLength(1);
  });
});

// ================================================================= COORDINATOR EDIT
describe("PATCH /api/college/research-review (an R&D Coordinator's correction)", () => {
  const record = (): Data => ({ uid: OWNER, title: "A Paper", status: "COORDINATOR_REVIEW", reviewDepartment: "CSE", details: journal({ doi: "10.1000/old" }), identityKey: "JOURNAL|12345678|10.1000/old", doiKey: "10.1000/old" });
  const patch = (body: Data) => coordinatorReview(req("PATCH", body));

  it("correcting a publication's DOI moves its keys in the same update", async () => {
    const { writes, c } = world((c) => ({ [`colleges/${c}/publications/p1`]: record() }), "u-coord", "RND_COORDINATOR");
    const res = await patch({ module: "publications", id: "p1", action: "EDIT", edits: { "details.doi": "10.1000/Fixed" } });
    expect(res.status).toBe(200);
    const [u] = updateOf(writes, `colleges/${c}/publications/p1`);
    expect(u["details.doi"]).toBe("10.1000/Fixed");
    expect(u.doiKey).toBe("10.1000/fixed");
    expect(u.identityKey).toBe("JOURNAL|12345678|10.1000/fixed");
  });

  it("an action with no edit (forward / reject) leaves the keys alone", async () => {
    const { writes, c } = world((c) => ({ [`colleges/${c}/publications/p1`]: record() }), "u-coord", "RND_COORDINATOR");
    const res = await patch({ module: "publications", id: "p1", action: "REJECT", reason: "wrong paper" });
    expect(res.status).toBe(200);
    const [u] = updateOf(writes, `colleges/${c}/publications/p1`);
    expect(u.status).toBe("REJECTED");
    expect(u).not.toHaveProperty("identityKey");
    expect(u).not.toHaveProperty("doiKey");
  });

  it("another module's correction never gets publication keys", async () => {
    const { writes, c } = world((cc) => ({ [`colleges/${cc}/hackathons/h1`]: { uid: OWNER, title: "Hack", status: "COORDINATOR_REVIEW", reviewDepartment: "CSE", organizer: "A" } }), "u-coord", "RND_COORDINATOR");
    const res = await patch({ module: "hackathons", id: "h1", action: "EDIT", edits: { organizer: "B" } });
    expect(res.status).toBe(200);
    const [u] = updateOf(writes, `colleges/${c}/hackathons/h1`);
    expect(u.organizer).toBe("B");
    expect(u).not.toHaveProperty("identityKey");
    expect(u).not.toHaveProperty("doiKey");
  });
});
