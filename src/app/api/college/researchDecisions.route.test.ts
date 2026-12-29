import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

// R3 - ROUTE LEVEL, all nine id-keyed R&D modules: R&D's decision needs a PENDING record at the version R&D was shown, is
// atomic, and sends its notification / audit entry exactly once; an owner edit racing a decision can never leave unseen
// content approved or a change trail cleared; the Coordinator's forward keeps working (and is single-shot too).

type Data = Record<string, unknown>;
const h = vi.hoisted(() => ({
  session: null as unknown, db: null as unknown,
  notify: vi.fn(async () => undefined), notifyRole: vi.fn(async () => undefined), audit: vi.fn(async () => undefined),
}));
vi.mock("@/lib/auth/verifySession", () => ({ requireCollegeMember: async () => h.session, verifySession: async () => null }));
vi.mock("@/lib/firebase/admin", () => ({ getAdminDb: () => h.db }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: h.audit }));
vi.mock("@/lib/notify", () => ({ notify: h.notify, notifyRole: h.notifyRole }));
vi.mock("@/lib/publications/resolveOwnerDesignation", () => ({ resolveOwnerDesignation: async () => undefined }));
vi.mock("@/lib/research/coordinatorReview", async (orig) => ({
  ...(await orig<typeof import("@/lib/research/coordinatorReview")>()),
  resolveSubmissionRoute: async () => ({ status: "PENDING" }),
  routeFields: () => ({}),
  notifyReviewer: async () => undefined,
  getCoordinatorDepartments: async () => ["CSE"],
}));

import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { PATCH as publications } from "./publications/[id]/route";
import { PATCH as consultancy } from "./consultancy-projects/[id]/route";
import { PATCH as ipr } from "./discovery-innovation/[id]/route";
import { PATCH as hackathons } from "./hackathons/[id]/route";
import { PATCH as innovations } from "./innovations/[id]/route";
import { PATCH as phd } from "./phd-supervision/[id]/route";
import { PATCH as services } from "./research-services/[id]/route";
import { PATCH as seed } from "./seed-funding/[id]/route";
import { PATCH as sponsored } from "./sponsored-projects/[id]/route";
import { PATCH as coordinator } from "./research-review/route";

type Patch = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
interface Mod { slug: string; collection: string; patch: Patch; minimalOwnerEdit: boolean; editField?: string; buildsTrail?: boolean }
// minimalOwnerEdit: the module accepts `{ title: ... }` as an owner edit (the others validate a full form first)
const MODULES: Mod[] = [
  { slug: "publications", collection: "publications", patch: publications as Patch, minimalOwnerEdit: true, editField: "title" },
  { slug: "consultancy-projects", collection: "consultancyProjects", patch: consultancy as Patch, minimalOwnerEdit: false },
  { slug: "discovery-innovation", collection: "discoveryInnovations", patch: ipr as Patch, minimalOwnerEdit: false },
  { slug: "hackathons", collection: "hackathons", patch: hackathons as Patch, minimalOwnerEdit: false },
  { slug: "innovations", collection: "innovations", patch: innovations as Patch, minimalOwnerEdit: false },
  { slug: "phd-supervision", collection: "phdSupervisions", patch: phd as Patch, minimalOwnerEdit: true, editField: "scholarName", buildsTrail: true },
  { slug: "research-services", collection: "researchServices", patch: services as Patch, minimalOwnerEdit: true, editField: "title", buildsTrail: true },
  { slug: "seed-funding", collection: "seedFundingProjects", patch: seed as Patch, minimalOwnerEdit: true, editField: "title", buildsTrail: true },
  { slug: "sponsored-projects", collection: "sponsoredProjects", patch: sponsored as Patch, minimalOwnerEdit: false },
];

const T0 = new Date("2026-12-01T10:00:00.123Z");
const OWNER = "u-owner", RND = "u-rnd";
let n = 0;

function world(mod: Mod, record: Data = {}) {
  const c = `col${++n}`;
  const path = `colleges/${c}/${mod.collection}/r1`;
  const fs = fakeFs({
    [`colleges/${c}/users/${RND}`]: { name: "R&D Head", role: "R_AND_D" },
    [`colleges/${c}/users/${OWNER}`]: { name: "Owner One", role: "PANEL_MEMBER" },
    [path]: { uid: OWNER, status: "PENDING", title: "A Title", eventTitle: "A Title", updatedAt: T0, ...record },
  });
  h.db = fs.db;
  const as = (who: "rnd" | "owner") => {
    h.session = who === "rnd"
      ? { uid: RND, role: "R_AND_D", roles: ["R_AND_D"], collegeId: c }
      : { uid: OWNER, role: "PANEL_MEMBER", roles: ["PANEL_MEMBER"], collegeId: c };
  };
  as("rnd");
  const rec = () => fs.db.docs.get(path) as Data;
  const send = (body: Data) => mod.patch(
    new Request("http://x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
    { params: Promise.resolve({ id: "r1" }) },
  );
  return { c, fs, path, as, rec, send };
}
const approve = (v: number | null = T0.getTime()) => ({ decision: "APPROVED", ...(v === null ? {} : { expectedUpdatedAt: v }) });

beforeEach(() => { h.notify.mockClear(); h.notifyRole.mockClear(); h.audit.mockClear(); });

describe.each(MODULES)("$slug: R&D decision", (mod) => {
  it("approves a PENDING record at the version R&D saw: one notification, one audit entry, trail cleared", async () => {
    const w = world(mod, { verifiedSnapshot: { x: 1 }, pendingChanges: { changes: [{ field: "x" }] } });
    const res = await w.send(approve());
    expect(res.status).toBe(200);
    expect(w.rec()).toMatchObject({ status: "APPROVED", reviewedBy: RND, reviewedByName: "R&D Head" });
    expect(w.rec().verifiedSnapshot).toBeUndefined();
    expect(w.rec().pendingChanges).toBeUndefined();
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledTimes(1);
  });

  it("rejects with the reason", async () => {
    const w = world(mod);
    const res = await w.send({ decision: "REJECTED", rejectionReason: "Incomplete", expectedUpdatedAt: T0.getTime() });
    expect(res.status).toBe(200);
    expect(w.rec()).toMatchObject({ status: "REJECTED", rejectionReason: "Incomplete" });
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it("a double click decides once: one 200, one 409, one notification, one audit entry", async () => {
    const w = world(mod);
    const [a, b] = await Promise.all([w.send(approve()), w.send(approve())]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(w.rec().status).toBe("APPROVED");
    expect(h.notify).toHaveBeenCalledTimes(1);
    expect(h.audit).toHaveBeenCalledTimes(1);
  });

  it("an approve and a reject at once: one decision wins, nothing is notified twice", async () => {
    const w = world(mod);
    const [a, b] = await Promise.all([w.send(approve()), w.send({ decision: "REJECTED", rejectionReason: "No", expectedUpdatedAt: T0.getTime() })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(h.notify).toHaveBeenCalledTimes(1);
  });

  it.each(["COORDINATOR_REVIEW", "SENT_BACK", "REJECTED", "APPROVED"])("refuses a %s record (409), changes nothing, sends nothing", async (status) => {
    const w = world(mod, { status });
    const res = await w.send(approve());
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("BAD_STATE");
    expect(w.rec()).toMatchObject({ status, updatedAt: T0 });
    expect(w.rec().reviewedBy).toBeUndefined();
    expect(h.notify).not.toHaveBeenCalled();
    expect(h.audit).not.toHaveBeenCalled();
  });

  it("refuses a decision made on an older version (the owner edited since R&D opened it)", async () => {
    const w = world(mod, { updatedAt: new Date(T0.getTime() + 5000) });
    const res = await w.send(approve(T0.getTime()));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { code: string }).code).toBe("STALE");
    expect(w.rec().status).toBe("PENDING");
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("refuses a decision that sends no version (400)", async () => {
    const w = world(mod);
    const res = await w.send(approve(null));
    expect(res.status).toBe(400);
    expect(w.rec().status).toBe("PENDING");
    expect(h.notify).not.toHaveBeenCalled();
  });

  it("only R&D decides: the owner gets 403 and nothing changes", async () => {
    const w = world(mod);
    w.as("owner");
    const res = await w.send(approve());
    expect(res.status).toBe(403);
    expect(w.rec().status).toBe("PENDING");
  });

  it("a missing record is a 404", async () => {
    const w = world(mod);
    w.fs.db.docs.delete(w.path);
    expect((await w.send(approve())).status).toBe(404);
  });
});

describe.each(MODULES.filter((m) => m.minimalOwnerEdit))("$slug: owner edit racing R&D", (mod) => {
  it("an edit of an approved record is refused when R&D rejected it meanwhile (the decision is not silently undone)", async () => {
    const w = world(mod, { status: "APPROVED", reviewedBy: RND, [mod.editField!]: "A Title" });
    w.as("owner");
    const run = w.fs.db.runTransaction.bind(w.fs.db);
    // R&D's change lands after the route read the record and before its guarded write
    w.fs.db.runTransaction = ((fn: never) => {
      w.fs.db.docs.set(w.path, { ...w.rec(), status: "REJECTED", rejectionReason: "Duplicate", updatedAt: new Date(T0.getTime() + 9000) });
      return run(fn);
    }) as typeof w.fs.db.runTransaction;
    const res = await w.send({ [mod.editField!]: "Edited" });
    expect(res.status).toBe(409);
    expect(w.rec()).toMatchObject({ status: "REJECTED", rejectionReason: "Duplicate" });
    expect(w.rec()[mod.editField!]).toBe("A Title");
    expect(h.notifyRole).not.toHaveBeenCalled();
  });

  it("owner edits, then R&D approves with the version it loaded BEFORE the edit: refused, edited content is not approved", async () => {
    const w = world(mod);
    w.as("owner");
    const edit = await w.send({ [mod.editField!]: "Edited after R&D opened it" });
    expect(edit.status).toBe(200);
    expect(w.rec()[mod.editField!]).toBe("Edited after R&D opened it");
    const editedAt = w.rec().updatedAt;
    expect(editedAt).not.toEqual(T0);

    w.as("rnd");
    const res = await w.send(approve(T0.getTime()));
    expect(res.status).toBe(409);
    expect(w.rec().status).not.toBe("APPROVED");
    expect(w.rec().reviewedBy).toBeUndefined();
    expect(h.notify).not.toHaveBeenCalled();
  });

  it.skipIf(!mod.buildsTrail)("an edit of an approved record reopens it with its change trail, and R&D's decision on the reopened version still works", async () => {
    const w = world(mod, { status: "APPROVED", reviewedBy: RND, [mod.editField!]: "A Title" });
    w.as("owner");
    expect((await w.send({ [mod.editField!]: "Corrected" })).status).toBe(200);
    expect(w.rec().status).toBe("PENDING");
    expect(w.rec().verifiedSnapshot).toBeDefined();
    const loaded = w.rec().updatedAt as Date;

    w.as("rnd");
    const res = await w.send(approve(loaded.getTime()));
    expect(res.status).toBe(200);
    expect(w.rec().status).toBe("APPROVED");
    expect(w.rec().verifiedSnapshot).toBeUndefined();
  });
});

describe("R&D Coordinator workflow is unchanged", () => {
  const coord = (c: string, body: Data) => {
    h.session = { uid: "u-coord", role: "RND_COORDINATOR", roles: ["RND_COORDINATOR"], collegeId: c };
    return coordinator(new Request("http://x", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  };
  const hackathon = MODULES.find((m) => m.slug === "hackathons")!;

  it("forward moves COORDINATOR_REVIEW to PENDING once; R&D can then approve at the new version; a second forward click is refused", async () => {
    const w = world(hackathon, { status: "COORDINATOR_REVIEW", reviewDepartment: "CSE" });
    const [a, b] = await Promise.all([
      coord(w.c, { module: "hackathons", id: "r1", action: "FORWARD" }),
      coord(w.c, { module: "hackathons", id: "r1", action: "FORWARD" }),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect(w.rec().status).toBe("PENDING");
    expect(h.notifyRole).toHaveBeenCalledTimes(1); // R&D told once

    w.as("rnd");
    const loaded = (w.rec().updatedAt as Date).getTime();
    const res = await w.send(approve(loaded));
    expect(res.status).toBe(200);
    expect(w.rec().status).toBe("APPROVED");
  });

  it("R&D cannot approve a record still with the Coordinator, and the Coordinator can still send it back", async () => {
    const w = world(hackathon, { status: "COORDINATOR_REVIEW", reviewDepartment: "CSE" });
    expect((await w.send(approve())).status).toBe(409);
    const back = await coord(w.c, { module: "hackathons", id: "r1", action: "SEND_BACK", reason: "Add the certificate" });
    expect(back.status).toBe(200);
    expect(w.rec()).toMatchObject({ status: "SENT_BACK", sentBackReason: "Add the certificate" });
  });

  it("a forward is refused when the owner edited the record after the Coordinator opened it", async () => {
    const w = world(hackathon, { status: "COORDINATOR_REVIEW", reviewDepartment: "CSE" });
    const run = w.fs.db.runTransaction.bind(w.fs.db);
    w.fs.db.runTransaction = ((fn: never) => {
      w.fs.db.docs.set(w.path, { ...w.rec(), title: "Edited", updatedAt: new Date(T0.getTime() + 7000) });
      return run(fn);
    }) as typeof w.fs.db.runTransaction;
    const res = await coord(w.c, { module: "hackathons", id: "r1", action: "FORWARD" });
    expect(res.status).toBe(409);
    expect(w.rec().status).toBe("COORDINATOR_REVIEW");
    expect(h.notifyRole).not.toHaveBeenCalled();
  });
});

describe("inventory: every id-keyed module routes its decision and edits through the guarded helpers", () => {
  const ROOT = join(__dirname);
  const files = [...MODULES.map((m) => join(ROOT, m.slug, "[id]", "route.ts")), join(ROOT, "research-review", "route.ts")];
  it.each(files.map((f) => [f.slice(ROOT.length + 1), f]))("%s has no unguarded ref.update on the record", (_name, file) => {
    const src = readFileSync(file, "utf8");
    const isModule = !file.includes("research-review");
    if (isModule) expect(src).toContain("applyReviewDecision(");
    expect(src).toContain("updateIfUnchanged(");
    expect(src).toContain("ReviewConflict");
    // the only `ref.update(` left would be an unguarded write; DELETE uses ref.delete()
    expect(src.match(/\bref\.update\(/g) ?? []).toEqual([]);
  });
});
