import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// R6 - ROUTE LEVEL: the real R&D handlers on an in-memory Firestore. Invalid input is a 400 with a message (never a 500, never a
// write); valid input still saves exactly as before; a record that already exists can still be edited on its other fields;
// authorization is decided before validation. Nothing here touches a real project.

type Data = Record<string, unknown>;
const h = vi.hoisted(() => ({ session: null as unknown, db: null as unknown, denied: false }));
vi.mock("@/lib/auth/verifySession", () => ({
  requireCollegeMember: async () => { if (h.denied) throw new Error("UNAUTHORIZED"); return h.session; },
  verifySession: async () => null,
}));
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

import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { POST as publicationsPost } from "./publications/route";
import { PATCH as publicationsPatch } from "./publications/[id]/route";
import { POST as publicationsImport } from "./publications/import/route";
import { POST as phdPost } from "./phd-supervision/route";
import { PATCH as phdPatch } from "./phd-supervision/[id]/route";
import { POST as servicesPost } from "./research-services/route";
import { PATCH as servicesPatch } from "./research-services/[id]/route";
import { POST as seedPost } from "./seed-funding/route";
import { PATCH as seedPatch } from "./seed-funding/[id]/route";
import { POST as profilePost } from "./research-profile/route";
import { PATCH as profileDecide } from "./research-profile/[uid]/route";
import { POST as citationPost } from "./citation-metrics/route";
import { PATCH as citationDecide } from "./citation-metrics/[uid]/route";
import { POST as consultancyPost } from "./consultancy-projects/route";
import { PATCH as consultancyPatch } from "./consultancy-projects/[id]/route";
import { POST as iprPost } from "./discovery-innovation/route";
import { PATCH as iprPatch } from "./discovery-innovation/[id]/route";
import { POST as hackathonPost } from "./hackathons/route";
import { PATCH as hackathonPatch } from "./hackathons/[id]/route";
import { POST as innovationPost } from "./innovations/route";
import { PATCH as innovationPatch } from "./innovations/[id]/route";
import { POST as sponsoredPost } from "./sponsored-projects/route";
import { PATCH as sponsoredPatch } from "./sponsored-projects/[id]/route";

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the handlers take differently-keyed `params`
type Handler = (req: Request, ctx?: any) => Promise<Response>;
const OWNER = "u1";
let n = 0;

function world(seed: Record<string, Data> = {}, role = "PANEL_MEMBER") {
  const c = `col${++n}`;
  const path = (p: string) => `colleges/${c}/${p}`;
  const fs = fakeFs({
    [path(`users/${OWNER}`)]: { name: "Owner One", role: "PANEL_MEMBER" },
    [path("users/rnd")]: { name: "R&D Head", role: "R_AND_D" },
    ...Object.fromEntries(Object.entries(seed).map(([k, v]) => [path(k), v])),
  });
  h.db = fs.db;
  h.denied = false;
  h.session = { uid: OWNER, role, roles: [role], collegeId: c };
  const stored = (coll: string): (Data & { path: string })[] => [...fs.db.docs.entries()].filter(([p]) => p.startsWith(`colleges/${c}/${coll}/`)).map(([p, d]) => ({ path: p, ...(d as Data) }));
  return { c, fs, stored, path };
}
const post = (handler: Handler, body: unknown) =>
  handler(new Request("http://x/api", { method: "POST", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }));
const patch = (handler: Handler, id: string, body: unknown, key = "id") =>
  handler(new Request("http://x/api", { method: "PATCH", headers: { "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) }), { params: Promise.resolve({ [key]: id }) });
const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => { errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); });

const AUTHOR = { name: "Ext Author", category: "FIRST_AUTHOR", authorType: "FACULTY", isInternal: false, affiliationCollegeId: "OTHERS", affiliationCollegeName: "Elsewhere" };
const JOURNAL = (over: Data = {}): Data => ({
  type: "JOURNAL", title: "A Paper", researchDomain: "AI", sdgGoals: [9], journalName: "Journal of Things", issnNumber: "1234-5678", publisherName: "Pub", indexedIn: ["SCOPUS"], quartile: "Q1",
  monthYearOfPublication: "2023-03", monthYearOfIndex: "2023-04", scopusOrWosLink: "https://scopus.com/x", publishedPaperLink: "https://doi.org/10.1000/abc", doi: "10.1000/abc",
  citeAs: "A. Author, 2023.", authors: [AUTHOR], hasInternationalCollaboration: false, hasIndustryCollaboration: false, ...over,
});

// ===================================================================== every handler: a malformed body is a 400, not a 500
const POST_HANDLERS: [string, Handler][] = [
  ["publications", publicationsPost], ["phd-supervision", phdPost], ["research-services", servicesPost], ["seed-funding", seedPost], ["research-profile", profilePost], ["citation-metrics", citationPost],
  ["consultancy-projects", consultancyPost], ["discovery-innovation", iprPost], ["hackathons", hackathonPost], ["innovations", innovationPost], ["sponsored-projects", sponsoredPost],
];
const PATCH_HANDLERS: [string, Handler, string][] = [
  ["publications", publicationsPatch, "id"], ["phd-supervision", phdPatch, "id"], ["research-services", servicesPatch, "id"], ["seed-funding", seedPatch, "id"],
  ["consultancy-projects", consultancyPatch, "id"], ["discovery-innovation", iprPatch, "id"], ["hackathons", hackathonPatch, "id"], ["innovations", innovationPatch, "id"],
  ["sponsored-projects", sponsoredPatch, "id"], ["research-profile review", profileDecide, "uid"], ["citation-metrics review", citationDecide, "uid"],
];
const MALFORMED: [string, string][] = [["null", "null"], ["a list", "[]"], ["a string", '"text"'], ["a number", "123"], ["a boolean", "true"], ["broken JSON", "{not json"], ["an empty body", ""]];

describe.each(POST_HANDLERS)("POST %s - malformed requests", (_name, handler) => {
  it.each(MALFORMED)("%s is a 400 and writes nothing", async (_label, raw) => {
    const w = world();
    const before = w.fs.db.docs.size;
    const res = await post(handler, raw);
    expect(res.status).toBe(400);
    expect(typeof (await errorOf(res))).toBe("string");
    expect(w.fs.db.docs.size).toBe(before);
    expect(errorLog).not.toHaveBeenCalled();
  });
  it("an unauthorized caller gets 401 before anything is looked at", async () => {
    world();
    h.denied = true;
    expect((await post(handler, "null")).status).toBe(401);
  });
  it("a body over the size limit is refused (Firestore documents are capped at 1 MiB)", async () => {
    const w = world();
    const before = w.fs.db.docs.size;
    const res = await post(handler, { rows: Array.from({ length: 30 }, () => ({ t: "x".repeat(19_000) })) });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(/too large/);
    expect(w.fs.db.docs.size).toBe(before);
  });
  it("a link with a script scheme anywhere in the body is refused", async () => {
    const w = world();
    const before = w.fs.db.docs.size;
    const res = await post(handler, { title: "x", extra: { nested: [{ proofUrl: "javascript:alert(document.cookie)" }] } });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(/web address/);
    expect(w.fs.db.docs.size).toBe(before);
  });
});

describe.each(PATCH_HANDLERS)("PATCH %s - malformed requests", (_name, handler, key) => {
  it.each(MALFORMED)("%s is a 400 and changes nothing", async (_label, raw) => {
    const w = world({ "phdSupervisions/r1": { uid: OWNER, status: "PENDING" } }, "R_AND_D");
    const before = JSON.stringify([...w.fs.db.docs.entries()]);
    const res = await patch(handler, "r1", raw, key);
    expect(res.status).toBe(400);
    expect(JSON.stringify([...w.fs.db.docs.entries()])).toBe(before);
    expect(errorLog).not.toHaveBeenCalled();
  });
  it("an unauthorized caller gets 401", async () => {
    world();
    h.denied = true;
    expect((await patch(handler, "r1", "null", key)).status).toBe(401);
  });
});

// ===================================================================== publications
describe("POST /api/college/publications", () => {
  it("a valid journal is saved with its authors, flat fields and the year it was published", async () => {
    const w = world();
    const res = await post(publicationsPost, { details: JOURNAL() });
    expect(res.status).toBe(201);
    const [rec] = w.stored("publications");
    expect(rec).toMatchObject({ title: "A Paper", journalOrConference: "Journal of Things", publicationYear: 2023, status: "PENDING", uid: OWNER });
    expect((rec.details as Data).authors).toHaveLength(1);
  });
  it("the legacy flat form still saves", async () => {
    const w = world();
    const res = await post(publicationsPost, { title: "Flat", journalOrConference: "J", publicationYear: 2020, coAuthors: "A, B", driveLink: "https://x.org/p" });
    expect(res.status).toBe(201);
    expect(w.stored("publications")[0]).toMatchObject({ publicationYear: 2020, driveLink: "https://x.org/p" });
  });

  it.each([
    ["no authors list (this was a TypeError and a 500)", JOURNAL({ authors: undefined }), /At least one author/],
    ["authors that is not a list", JOURNAL({ authors: { name: "x" } }), /At least one author/],
    ["an empty authors list", JOURNAL({ authors: [] }), /At least one author/],
    ["an author that is a string", JOURNAL({ authors: ["Ann"] }), /Author 1 is not valid/],
    ["an author with a blank name", JOURNAL({ authors: [{ ...AUTHOR, name: " " }] }), /Author 1 details are incomplete/],
    ["a bad ISSN", JOURNAL({ issnNumber: "1234" }), /ISSN Number must look like/],
    ["an unknown type", JOURNAL({ type: "PODCAST" }), /Type of Publication/],
    ["a javascript: paper link", JOURNAL({ publishedPaperLink: "javascript:alert(1)" }), /http/],
    ["a data: Scopus link", JOURNAL({ scopusOrWosLink: "data:text/html,<script>alert(1)</script>" }), /http/],
  ])("refuses %s with a 400 and saves nothing", async (_n, details, message) => {
    const w = world();
    const res = await post(publicationsPost, { details });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(message);
    expect(w.stored("publications")).toEqual([]);
    expect(errorLog).not.toHaveBeenCalled();
  });

  it.each(["soon", "2023", "2023-13", "March 2023", "0000-00"])("an invalid publication date %j is refused - it is NOT turned into the current year", async (date) => {
    const w = world();
    const res = await post(publicationsPost, { details: JOURNAL({ monthYearOfPublication: date }) });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(/Month & Year of Publication/);
    expect(w.stored("publications")).toEqual([]);
  });
  it("a missing publication date on a journal is refused", async () => {
    world();
    expect((await post(publicationsPost, { details: JOURNAL({ monthYearOfPublication: undefined }) })).status).toBe(400);
  });
  it("a book chapter with no date saves WITHOUT a made-up year", async () => {
    const w = world();
    const res = await post(publicationsPost, { details: { type: "BOOK_CHAPTER", title: "A Chapter", bookName: "The Book", isbnNumber: "9781234567897", authors: [AUTHOR] } });
    expect(res.status).toBe(201);
    const [rec] = w.stored("publications");
    expect(rec.publicationYear).toBeUndefined();
    expect(rec.title).toBe("A Chapter");
  });
  it("the year comes from the date the person entered, not the current year", async () => {
    const w = world();
    await post(publicationsPost, { details: JOURNAL({ monthYearOfPublication: "2019-12" }) });
    expect(w.stored("publications")[0].publicationYear).toBe(2019);
  });
  it("flat fields: a year that is text, and a script link, are refused", async () => {
    world();
    expect((await post(publicationsPost, { title: "T", journalOrConference: "J", publicationYear: "2020" })).status).toBe(400);
    expect((await post(publicationsPost, { title: "T", journalOrConference: "J", publicationYear: 2020, driveLink: "javascript:alert(1)" })).status).toBe(400);
  });
  it("a title that is an object is a 400 (it used to be stored as an object)", async () => {
    const w = world();
    const res = await post(publicationsPost, { title: { x: 1 }, journalOrConference: "J", publicationYear: 2020 });
    expect(res.status).toBe(400);
    expect(w.stored("publications")).toEqual([]);
  });
});

describe("PATCH /api/college/publications/[id]", () => {
  const record = (over: Data = {}): Data => ({ uid: OWNER, title: "A Paper", status: "PENDING", ownerName: "Owner One", ownerRole: "PANEL_MEMBER", publicationYear: 2023, internalAuthorUids: [], details: JOURNAL(), updatedAt: new Date(1000), ...over });

  it("a valid edit is saved", async () => {
    const w = world({ "publications/r1": record() });
    const res = await patch(publicationsPatch, "r1", { details: JOURNAL({ title: "A Better Title" }) });
    expect(res.status).toBe(200);
    expect(w.fs.db.docs.get(w.path("publications/r1"))).toMatchObject({ title: "A Better Title", publicationYear: 2023 });
  });
  it("an invalid date is refused and the stored year is NOT replaced", async () => {
    const w = world({ "publications/r1": record() });
    const res = await patch(publicationsPatch, "r1", { details: JOURNAL({ monthYearOfPublication: "not a date" }) });
    expect(res.status).toBe(400);
    expect(w.fs.db.docs.get(w.path("publications/r1"))).toMatchObject({ publicationYear: 2023, title: "A Paper" });
  });
  it("an old record with a legacy value (bad ISSN, odd link, no year) can still be corrected on another field - the year stays as it was", async () => {
    const legacy = JOURNAL({ issnNumber: "12345678", publishedPaperLink: "ftp://old.example/p", monthYearOfPublication: "March 2020" });
    const w = world({ "publications/r1": record({ details: legacy, publicationYear: 2020 }) });
    const res = await patch(publicationsPatch, "r1", { details: { ...legacy, title: "Typo fixed" } });
    expect(res.status).toBe(200);
    expect(w.fs.db.docs.get(w.path("publications/r1"))).toMatchObject({ title: "Typo fixed", publicationYear: 2020 }); // not the current year
  });
  it("...but changing the legacy value to another bad value is refused", async () => {
    const legacy = JOURNAL({ issnNumber: "12345678" });
    world({ "publications/r1": record({ details: legacy }) });
    expect((await patch(publicationsPatch, "r1", { details: { ...legacy, issnNumber: "9999" } })).status).toBe(400);
  });
  it("authorization is decided first: someone else's record is a 403, not a validation error", async () => {
    const w = world({ "publications/r1": record({ uid: "someone-else" }) });
    const res = await patch(publicationsPatch, "r1", { details: JOURNAL({ authors: [] }) });
    expect(res.status).toBe(403);
    expect(w.fs.db.docs.get(w.path("publications/r1"))).toMatchObject({ title: "A Paper" });
  });
  it("a missing record is a 404", async () => {
    world();
    expect((await patch(publicationsPatch, "nope", { title: "x" })).status).toBe(404);
  });
  it("R&D's decision request is still accepted by the validator (and judged by the decision code)", async () => {
    const w = world({ "publications/r1": record() }, "R_AND_D");
    const res = await patch(publicationsPatch, "r1", { decision: "APPROVED", expectedUpdatedAt: 1000 });
    expect(res.status).toBe(200);
    expect(w.fs.db.docs.get(w.path("publications/r1"))).toMatchObject({ status: "APPROVED" });
  });
  it("a decision that is not APPROVED / REJECTED, and a reason that is not text, are 400", async () => {
    world({ "publications/r1": record() }, "R_AND_D");
    expect((await patch(publicationsPatch, "r1", { decision: "MAYBE" })).status).toBe(400);
    expect((await patch(publicationsPatch, "r1", { decision: "REJECTED", rejectionReason: { a: 1 }, expectedUpdatedAt: 1000 })).status).toBe(400);
  });
});

describe("POST /api/college/publications/import", () => {
  it("a body that is not {records: [...]} is a 400", async () => {
    world({}, "R_AND_D");
    for (const body of [{}, { records: "x" }, { records: [] }, { records: {} }]) expect((await post(publicationsImport, body)).status).toBe(400);
  });
  it("a null row, a row of the wrong shape and a non-text field are reported on their own line; a good row still imports", async () => {
    const w = world({}, "R_AND_D");
    const good = { ownerName: "Owner One", citation: 'Ann, "A Title", Journal of Things, 2020', year: "2020", sourceTitle: "Journal of Things" };
    const res = await post(publicationsImport, { records: [good, null, "text", { ...good, ownerName: 5 }, { ...good, citation: { a: 1 } }, { ...good, sourceTitle: "x".repeat(501) }] });
    expect(res.status).toBe(201);
    const out = (await res.json()) as { created: number; failed: { row: number; error: string }[] };
    expect(out.created).toBe(1);
    expect(out.failed.map((x) => x.row)).toEqual([3, 4, 5, 6, 7]);
    expect(out.failed[0].error).toMatch(/not valid/);
    expect(w.stored("publications")).toHaveLength(1);
    expect(errorLog).not.toHaveBeenCalled();
  });
  it("more than 500 rows is refused, and a script link in a row is refused", async () => {
    world({}, "R_AND_D");
    expect((await post(publicationsImport, { records: Array.from({ length: 501 }, () => ({ citation: "x" })) })).status).toBe(400);
    expect((await post(publicationsImport, { records: [{ citation: "x", paperLink: "javascript:alert(1)" }] })).status).toBe(400);
  });
});

// ===================================================================== Ph.D. supervision
describe("Ph.D. supervision", () => {
  const OK = { recognizedSupervisor: "JNTUK", guideStatus: "SUPERVISOR", scholarName: "A Scholar", scholarPhone: "9876543210", yearOfAllocation: "2022", papersPublished: [{ title: "P", journalOrConference: "J" }], patents: [] };

  it("a valid record is saved", async () => {
    const w = world();
    const res = await post(phdPost, OK);
    expect(res.status).toBe(201);
    expect(w.stored("phdSupervisions")[0]).toMatchObject({ scholarName: "A Scholar", recognizedSupervisor: "JNTUK", guideStatus: "SUPERVISOR", status: "PENDING" });
  });
  it("what the form sends for empty choices (omitted enums, null numbers, empty text) still saves", async () => {
    const w = world();
    const res = await post(phdPost, { ...OK, degreeAwarded: undefined, yearsCompleted: undefined, dateOfAward: undefined, fellowshipType: undefined, fellowshipAmount: undefined, otherUniversityName: "" });
    expect(res.status).toBe(201);
    expect(w.stored("phdSupervisions")).toHaveLength(1);
  });
  it.each([
    ["a recognizedSupervisor outside JNTUK / OTHER", { recognizedSupervisor: "MIT" }, /Recognized Supervisor/],
    ["a guideStatus outside SUPERVISOR / CO_SUPERVISOR", { guideStatus: "BOSS" }, /Guide Status/],
    ["a scholarName that is an object", { scholarName: { first: "A" } }, /Scholar Name must be text/],
    ["a scholarName that is a number", { scholarName: 12345 }, /Scholar Name must be text/],
    ["a scholarName of 201 characters", { scholarName: "x".repeat(201) }, /200 characters/],
    ["a recognizedSupervisor that is a list", { recognizedSupervisor: ["JNTUK"] }, /Recognized Supervisor/],
    ["201 papers... 101 papers", { papersPublished: Array.from({ length: 101 }, () => ({ title: "P" })) }, /at most 100/],
    ["101 patents", { patents: Array.from({ length: 101 }, () => ({ patentTitle: "T" })) }, /at most 100/],
    ["a paper that is not an object", { papersPublished: ["x"] }, /entry 1 is not valid/],
    ["a javascript: allotment order link", { allotmentOrderUrl: "javascript:alert(1)" }, /http/],
    ["a negative years completed", { yearsCompleted: -3 }, /less than 0/],
    ["a date of award that is not a date", { dateOfAward: "31-02-2025" }, /valid date/],
    ["a fellowship amount as text", { fellowshipAmount: "lots" }, /must be a number/],
  ])("refuses %s with a 400 and saves nothing", async (_n, over, message) => {
    const w = world();
    const res = await post(phdPost, { ...OK, ...over });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(message);
    expect(w.stored("phdSupervisions")).toEqual([]);
    expect(errorLog).not.toHaveBeenCalled();
  });
  it("boundaries: a 200-character name and exactly 100 papers are accepted", async () => {
    const w = world();
    const res = await post(phdPost, { ...OK, scholarName: "x".repeat(200), papersPublished: Array.from({ length: 100 }, () => ({ title: "P" })) });
    expect(res.status).toBe(201);
    expect(w.stored("phdSupervisions")).toHaveLength(1);
  });

  describe("PATCH", () => {
    const record = (over: Data = {}): Data => ({ uid: OWNER, status: "PENDING", ...OK, ownerName: "Owner One", updatedAt: new Date(1000), ...over });
    it("a valid edit is saved", async () => {
      const w = world({ "phdSupervisions/r1": record() });
      expect((await patch(phdPatch, "r1", { ...OK, scholarName: "Renamed" })).status).toBe(200);
      expect(w.fs.db.docs.get(w.path("phdSupervisions/r1"))).toMatchObject({ scholarName: "Renamed" });
    });
    it("an invalid enum, an object name and an unsafe link are refused and nothing changes", async () => {
      const w = world({ "phdSupervisions/r1": record() });
      for (const bad of [{ guideStatus: "X" }, { scholarName: { a: 1 } }, { allotmentOrderUrl: "data:text/html,x" }, { papersPublished: "none" }]) {
        const res = await patch(phdPatch, "r1", { ...OK, ...bad });
        expect(res.status, JSON.stringify(bad)).toBe(400);
      }
      expect(w.fs.db.docs.get(w.path("phdSupervisions/r1"))).toMatchObject({ scholarName: "A Scholar", guideStatus: "SUPERVISOR" });
    });
    it("a record that already holds an odd legacy value can still be edited on another field", async () => {
      const legacy = { scholarPhone: "n/a", yearOfAllocation: "22-23", allotmentOrderUrl: "ftp://old.example/a" };
      const w = world({ "phdSupervisions/r1": record(legacy) });
      const res = await patch(phdPatch, "r1", { ...OK, ...legacy, scholarName: "Corrected Name" });
      expect(res.status).toBe(200);
      expect(w.fs.db.docs.get(w.path("phdSupervisions/r1"))).toMatchObject({ scholarName: "Corrected Name", scholarPhone: "n/a" });
    });
  });
});

// ===================================================================== research services
describe("Research services", () => {
  const OK = { serviceType: "CONFERENCE", organized: "YES", eventType: "NATIONAL", eventNature: "ONLINE", title: "ICAI", startDate: "2026-01-10", endDate: "2026-01-12", amountSanctioned: 1000, conveners: [{ name: "A", department: "CSE", type: "Convener" }] };
  it("a valid record is saved", async () => {
    const w = world();
    const res = await post(servicesPost, OK);
    expect(res.status).toBe(201);
    expect(w.stored("researchServices")[0]).toMatchObject({ serviceType: "CONFERENCE", title: "ICAI" });
  });
  it.each([
    ["a serviceType that is a number (it was .toLowerCase() on a number: a 500)", { serviceType: 5 }, /Service Type/],
    ["a serviceType that is an object", { serviceType: { a: 1 } }, /Service Type/],
    ["an unknown serviceType", { serviceType: "PARTY" }, /Service Type/],
    ["an end date before the start date", { startDate: "2026-02-10", endDate: "2026-02-01" }, /End Date cannot be before/],
    ["an impossible date", { startDate: "2026-02-30" }, /valid date/],
    ["a negative amount", { amountSanctioned: -10 }, /less than 0/],
    ["an amount as text", { amountReceived: "ten" }, /must be a number/],
    ["a javascript: brochure link", { brochureUrl: "javascript:alert(1)" }, /http/],
    ["101 conveners", { conveners: Array.from({ length: 101 }, () => ({ name: "A" })) }, /at most 100/],
    ["a convener that is not an object", { conveners: [7] }, /entry 1 is not valid/],
    ["an unknown event nature", { eventNature: "TELEPATHIC" }, /Event Nature/],
  ])("refuses %s", async (_n, over, message) => {
    const w = world();
    const res = await post(servicesPost, { ...OK, ...over });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(message);
    expect(w.stored("researchServices")).toEqual([]);
    expect(errorLog).not.toHaveBeenCalled();
  });
  it("PATCH: valid edit saved; invalid refused; legacy values tolerated", async () => {
    const legacy = { academicYear: "2025 batch", brochureUrl: "ftp://old.example/b" };
    const w = world({ "researchServices/r1": { uid: OWNER, status: "PENDING", ...OK, ...legacy, updatedAt: new Date(1000) } });
    expect((await patch(servicesPatch, "r1", { ...OK, ...legacy, title: "Renamed" })).status).toBe(200);
    expect(w.fs.db.docs.get(w.path("researchServices/r1"))).toMatchObject({ title: "Renamed" });
    expect((await patch(servicesPatch, "r1", { ...OK, ...legacy, eventType: "LOCAL" })).status).toBe(400);
    expect((await patch(servicesPatch, "r1", { ...OK, ...legacy, brochureUrl: "javascript:x" })).status).toBe(400);
  });
});

// ===================================================================== seed funding
describe("Seed funding", () => {
  const OK = { title: "Seed", objectives: "Build", piName: "Dr PI", projectStatus: "SANCTIONED", durationMonths: 12, totalAmountSanctioned: 100000, students: [{ name: "S", department: "CSE", regdNumber: "1", yearOfStudy: "3" }], equipmentProcured: [], papersPublished: [], patents: [] };
  it("a valid project is saved", async () => {
    const w = world();
    const res = await post(seedPost, OK);
    expect(res.status).toBe(201);
    expect(w.stored("seedFundingProjects")[0]).toMatchObject({ title: "Seed", piName: "Dr PI", projectStatus: "SANCTIONED" });
  });
  it.each([
    ["a title that is an object", { title: { a: 1 } }, /Title must be text/],
    ["a piName that is a number", { piName: 7 }, /PI Name must be text/],
    ["a duration of -1 months", { durationMonths: -1 }, /less than 0/],
    ["a duration of 601 months", { durationMonths: 601 }, /more than 600/],
    ["an amount of 1e12", { totalAmountSanctioned: 1e12 }, /more than/],
    ["a malformed financial year", { financialYearOfStart: "FY" }, /2025-26/],
    ["201 students", { students: Array.from({ length: 201 }, () => ({ name: "S" })) }, /at most 200/],
    ["an equipment amount as text", { equipmentProcured: [{ name: "x", amount: "5" }] }, /not allowed|must be a number/],
    ["a data: progress report link", { progressReportUrl: "data:application/pdf;base64,AA==" }, /http/],
    ["a paper with a javascript: link", { papersPublished: [{ title: "P", paperUrl: "javascript:alert(1)" }] }, /http/],
  ])("refuses %s", async (_n, over, message) => {
    const w = world();
    const res = await post(seedPost, { ...OK, ...over });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(message);
    expect(w.stored("seedFundingProjects")).toEqual([]);
    expect(errorLog).not.toHaveBeenCalled();
  });
  it("PATCH: valid edit saved, invalid refused", async () => {
    const w = world({ "seedFundingProjects/r1": { uid: OWNER, status: "PENDING", ...OK, updatedAt: new Date(1000) } });
    expect((await patch(seedPatch, "r1", { ...OK, title: "Renamed" })).status).toBe(200);
    expect(w.fs.db.docs.get(w.path("seedFundingProjects/r1"))).toMatchObject({ title: "Renamed" });
    expect((await patch(seedPatch, "r1", { ...OK, projectStatus: "DONE" })).status).toBe(400);
  });
});

// ===================================================================== research profile
describe("Research profile", () => {
  it("a valid submission is saved, trimmed", async () => {
    const w = world();
    const res = await post(profilePost, { orcidId: " 0000-0002-1825-0097 ", scopusAuthorId: "57200000000", researcherId: "", googleScholarId: "", irinsProfile: "https://vwu.irins.org/p/1" });
    expect(res.status).toBe(200);
    expect(w.fs.db.docs.get(w.path(`researchProfileRequests/${OWNER}`))).toMatchObject({ orcidId: "0000-0002-1825-0097", scopusAuthorId: "57200000000", status: "PENDING" });
  });
  it("one ID is enough", async () => {
    world();
    expect((await post(profilePost, { googleScholarId: "abcDEF123xyz" })).status).toBe(200);
  });
  it.each([
    ["no ID at all (the form requires one; the server never did)", {}, /at least one researcher ID/],
    ["only blank IDs", { orcidId: "  ", scopusAuthorId: "" }, /at least one researcher ID/],
    ["an ORCID that is a number (.trim() on a number: a 500)", { orcidId: 123 }, /ORCID iD must be text/],
    ["a Scopus ID that is an object", { scopusAuthorId: { a: 1 } }, /Scopus Author ID must be text/],
    ["a malformed ORCID", { orcidId: "12345" }, /0000-0000-0000-0000/],
    ["a 101-character Scopus ID", { scopusAuthorId: "1".repeat(101) }, /100 characters/],
    ["a javascript: IRINS profile", { irinsProfile: "javascript:alert(1)" }, /http/],
  ])("refuses %s", async (_n, body, message) => {
    const w = world();
    const res = await post(profilePost, body);
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(message);
    expect(w.fs.db.docs.has(w.path(`researchProfileRequests/${OWNER}`))).toBe(false);
    expect(errorLog).not.toHaveBeenCalled();
  });
  it("resubmitting a record that holds an older-format value is not blocked on that value", async () => {
    const w = world({ [`researchProfileRequests/${OWNER}`]: { uid: OWNER, status: "PENDING", orcidId: "orcid-pending", scopusAuthorId: "1", researcherId: "", googleScholarId: "", irinsProfile: "" } });
    const res = await post(profilePost, { orcidId: "orcid-pending", scopusAuthorId: "57200000000" });
    expect(res.status).toBe(200);
    expect(w.fs.db.docs.get(w.path(`researchProfileRequests/${OWNER}`))).toMatchObject({ scopusAuthorId: "57200000000" });
  });
  it("review decision: a bad decision or a non-text reason is a 400", async () => {
    world({ [`researchProfileRequests/${OWNER}`]: { uid: OWNER, status: "PENDING", orcidId: "0000-0002-1825-0097" } }, "R_AND_D");
    expect((await patch(profileDecide, OWNER, { decision: "MAYBE" }, "uid")).status).toBe(400);
    expect((await patch(profileDecide, OWNER, { decision: "REJECTED", rejectionReason: { a: 1 } }, "uid")).status).toBe(400);
  });
});

// ===================================================================== citation metrics
describe("Citation metrics", () => {
  const OK = { totalCitations: 1200, hIndex: 14, citationsExcludingSelf: 1100, hIndexExcludingSelf: 13 };
  it("valid numbers (and numeric text, as the form sends) are saved as numbers", async () => {
    const w = world();
    const res = await post(citationPost, { totalCitations: "1200", hIndex: 14, citationsExcludingSelf: " 1100 ", hIndexExcludingSelf: 0 });
    expect(res.status).toBe(200);
    expect(w.fs.db.docs.get(w.path(`citationMetricsRequests/${OWNER}`))).toMatchObject({ totalCitations: 1200, hIndex: 14, citationsExcludingSelf: 1100, hIndexExcludingSelf: 0, status: "PENDING" });
  });
  it.each([
    ["a missing value", { hIndex: undefined }, /required and must be valid numbers/],
    ["an empty value", { hIndex: "" }, /required and must be valid numbers/],
    ["text", { totalCitations: "many" }, /Total Citations must be a whole number/],
    ["Infinity (it used to pass the NaN check and be stored)", { totalCitations: "Infinity" }, /whole number/],
    ["a negative number", { hIndex: -4 }, /less than 0/],
    ["a negative number as text", { hIndex: "-4" }, /whole number/],
    ["a decimal", { citationsExcludingSelf: 10.5 }, /whole number/],
    ["a boolean (Number(true) is 1)", { hIndex: true }, /whole number/],
    ["an empty list (Number([]) is 0)", { hIndexExcludingSelf: [] }, /whole number/],
    ["a value over 100,000,000", { totalCitations: 100_000_001 }, /more than/],
  ])("refuses %s", async (_n, over, message) => {
    const w = world();
    const res = await post(citationPost, { ...OK, ...over });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(message);
    expect(w.fs.db.docs.has(w.path(`citationMetricsRequests/${OWNER}`))).toBe(false);
  });
  it("boundary: 100,000,000 is accepted", async () => {
    world();
    expect((await post(citationPost, { ...OK, totalCitations: 100_000_000 })).status).toBe(200);
  });
});

// ===================================================================== the five modules that only get the generic guard
describe.each([
  ["consultancy-projects", consultancyPost, consultancyPatch, "consultancyProjects"],
  ["discovery-innovation", iprPost, iprPatch, "discoveryInnovations"],
  ["hackathons", hackathonPost, hackathonPatch, "hackathons"],
  ["innovations", innovationPost, innovationPatch, "innovations"],
  ["sponsored-projects", sponsoredPost, sponsoredPatch, "sponsoredProjects"],
] as [string, Handler, Handler, string][])("%s: generic guard, module rules unchanged", (_n, create, edit, collection) => {
  it("an incomplete (but well-formed) submission still gets the module's own 400 message, not a 500", async () => {
    const w = world();
    const res = await post(create, { title: "Only a title" });
    expect(res.status).toBe(400);
    expect(typeof (await errorOf(res))).toBe("string");
    expect(w.stored(collection)).toEqual([]);
    expect(errorLog).not.toHaveBeenCalled();
  });
  it("PATCH: an unsafe link in an edit is refused and the record is untouched; a link the record already held is not judged", async () => {
    const w = world({ [`${collection}/r1`]: { uid: OWNER, status: "PENDING", title: "T", eventTitle: "T", brochureUrl: "ftp://old.example/b", updatedAt: new Date(1000) } });
    const res = await patch(edit, "r1", { title: "T2", sanctionedLetterUrl: "javascript:alert(1)" });
    expect(res.status).toBe(400);
    expect(await errorOf(res)).toMatch(/web address/);
    // the old link alone is not a reason to refuse (the request then falls to the module's own completeness check, a 400 or 200 - never a 500)
    const ok = await patch(edit, "r1", { title: "T2", brochureUrl: "ftp://old.example/b" });
    expect(ok.status).toBeLessThan(500);
    expect(errorLog).not.toHaveBeenCalled();
    expect(w.fs.db.docs.get(w.path(`${collection}/r1`))).not.toMatchObject({ sanctionedLetterUrl: "javascript:alert(1)" });
  });
});
