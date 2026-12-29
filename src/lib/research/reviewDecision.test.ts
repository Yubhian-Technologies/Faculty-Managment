import { describe, expect, it } from "vitest";
import type { DocumentReference, Firestore } from "firebase-admin/firestore";
import { fakeFs } from "@/lib/testing/fakeFirestore.testutil";
import { applyReviewDecision, parseExpectedVersion, ReviewConflict, updateIfUnchanged } from "./reviewDecision";
import { recordVersion } from "./recordVersion";

// R3: an R&D decision (and an edit made beside it) must be one atomic, status-checked, version-checked step.

const PATH = "colleges/c1/hackathons/h1";
const T0 = new Date("2026-12-01T10:00:00.123Z");
const T1 = new Date("2026-12-02T10:00:00.456Z");
const NOW = new Date("2026-12-03T09:00:00.000Z");

function setup(over: Record<string, unknown> = {}) {
  const fs = fakeFs({ [PATH]: { status: "PENDING", eventTitle: "Hack", updatedAt: T0, ...over } });
  const db = fs.db as unknown as Firestore;
  const ref = fs.db.collection("colleges").doc("c1").collection("hackathons").doc("h1") as unknown as DocumentReference;
  const rec = () => fs.db.docs.get(PATH) as Record<string, unknown>;
  return { fs, db, ref, rec };
}
const input = (over: Record<string, unknown> = {}) => ({
  decision: "APPROVED" as const, expectedVersion: T0.getTime(), reviewerUid: "rnd", reviewerName: "R&D Head", now: NOW, ...over,
});
const failure = async (p: Promise<unknown>) => { try { await p; } catch (e) { return e as ReviewConflict; } throw new Error("expected a ReviewConflict"); };

describe("recordVersion", () => {
  it("reads the same millisecond from a Timestamp-like, a JSON Timestamp, a Date, an ISO string and a number", () => {
    const ms = T0.getTime();
    const sec = Math.floor(ms / 1000), nanos = (ms % 1000) * 1e6;
    expect(recordVersion(T0)).toBe(ms);
    expect(recordVersion({ toMillis: () => ms })).toBe(ms);
    expect(recordVersion({ _seconds: sec, _nanoseconds: nanos })).toBe(ms);
    expect(recordVersion({ seconds: sec, nanoseconds: nanos })).toBe(ms);
    expect(recordVersion(T0.toISOString())).toBe(ms);
    expect(recordVersion(ms)).toBe(ms);
    expect(recordVersion(undefined)).toBe(0);
  });
  it("parseExpectedVersion accepts a number or numeric string only", () => {
    expect(parseExpectedVersion(5)).toBe(5);
    expect(parseExpectedVersion("5")).toBe(5);
    for (const bad of [undefined, null, "", "abc", NaN, {}]) expect(parseExpectedVersion(bad)).toBeNull();
  });
});

describe("applyReviewDecision", () => {
  it("approves a PENDING record at the version the reviewer saw and clears the change trail", async () => {
    const { db, ref, rec } = setup({ verifiedSnapshot: { a: 1 }, pendingChanges: [{ field: "a" }], rejectionReason: "old" });
    await applyReviewDecision(db, ref, input());
    expect(rec()).toMatchObject({ status: "APPROVED", reviewedBy: "rnd", reviewedByName: "R&D Head", reviewedAt: NOW, updatedAt: NOW });
    expect(rec().verifiedSnapshot).toBeUndefined();
    expect(rec().pendingChanges).toBeUndefined();
    expect(rec().rejectionReason).toBeUndefined();
  });

  it("rejects with the reason and keeps the change trail for the owner", async () => {
    const { db, ref, rec } = setup({ pendingChanges: [{ field: "a" }] });
    await applyReviewDecision(db, ref, input({ decision: "REJECTED", rejectionReason: "Incomplete" }));
    expect(rec()).toMatchObject({ status: "REJECTED", rejectionReason: "Incomplete" });
    expect(rec().pendingChanges).toEqual([{ field: "a" }]);
  });

  it.each(["COORDINATOR_REVIEW", "SENT_BACK", "REJECTED", "APPROVED"])("refuses a %s record with 409 BAD_STATE and writes nothing", async (status) => {
    const { db, ref, rec } = setup({ status });
    const e = await failure(applyReviewDecision(db, ref, input()));
    expect([e.status, e.code]).toEqual([409, "BAD_STATE"]);
    expect(e.message).toMatch(/Reload the page/);
    expect(rec()).toMatchObject({ status, updatedAt: T0 });
    expect(rec().reviewedBy).toBeUndefined();
  });

  it("refuses a decision made on a version the owner has since edited (409 STALE) - nothing unseen is approved", async () => {
    const { db, ref, rec } = setup({ updatedAt: T1, eventTitle: "Edited after R&D opened it" });
    const e = await failure(applyReviewDecision(db, ref, input({ expectedVersion: T0.getTime() })));
    expect([e.status, e.code]).toEqual([409, "STALE"]);
    expect(rec().status).toBe("PENDING");
  });

  it.each([undefined, null, "", "x"])("refuses a missing / invalid version (%s) with 400", async (bad) => {
    const { db, ref } = setup();
    const e = await failure(applyReviewDecision(db, ref, input({ expectedVersion: bad })));
    expect([e.status, e.code]).toEqual([400, "VERSION_REQUIRED"]);
  });

  it("answers 404 for a record that is gone", async () => {
    const { db, fs } = setup();
    const gone = fs.db.collection("colleges").doc("c1").collection("hackathons").doc("nope") as unknown as DocumentReference;
    expect((await failure(applyReviewDecision(db, gone, input()))).status).toBe(404);
  });

  it("a double click (two decisions at once) is decided exactly once", async () => {
    const { db, ref, rec } = setup();
    const results = await Promise.allSettled([applyReviewDecision(db, ref, input()), applyReviewDecision(db, ref, input())]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const lost = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
    expect((lost.reason as ReviewConflict).code).toMatch(/BAD_STATE|STALE/);
    expect(rec().status).toBe("APPROVED");
  });

  it("two reviewers pressing different buttons at once: one decision wins, the other gets 409", async () => {
    const { db, ref, rec } = setup();
    const results = await Promise.allSettled([
      applyReviewDecision(db, ref, input()),
      applyReviewDecision(db, ref, input({ decision: "REJECTED", rejectionReason: "No", reviewerUid: "rnd2" })),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(["APPROVED", "REJECTED"]).toContain(rec().status);
  });

  it("an owner edit committed between the reviewer's page load and the decision wins: the decision is refused", async () => {
    const { fs, db, ref, rec } = setup();
    const original = fs.db.runTransaction.bind(fs.db);
    // the owner's edit lands first, just before the decision's transaction runs
    fs.db.runTransaction = ((fn: never) => { fs.db.docs.set(PATH, { ...rec(), eventTitle: "Changed", updatedAt: T1 }); return original(fn); }) as typeof fs.db.runTransaction;
    const e = await failure(applyReviewDecision(db, ref, input()));
    expect(e.code).toBe("STALE");
    expect(rec()).toMatchObject({ status: "PENDING", eventTitle: "Changed" });
  });
});

describe("updateIfUnchanged (owner / R&D edit)", () => {
  it("writes when status and version are what the route read", async () => {
    const { db, ref, rec } = setup();
    const seen = await ref.get();
    await updateIfUnchanged(db, ref, seen, { eventTitle: "New", updatedAt: NOW });
    expect(rec()).toMatchObject({ eventTitle: "New", status: "PENDING" });
  });

  it("refuses to write over a decision made while the route was working (the edit cannot undo or reuse it)", async () => {
    const { fs, db, ref, rec } = setup();
    const seen = await ref.get();
    // R&D approves between the route's read and its write
    await applyReviewDecision(db, ref, input());
    const e = await failure(updateIfUnchanged(db, ref, seen, { eventTitle: "Late edit", status: "PENDING", pendingChanges: [{ field: "x" }], updatedAt: NOW }));
    expect([e.status, e.code]).toEqual([409, "STALE"]);
    expect(rec()).toMatchObject({ status: "APPROVED", eventTitle: "Hack" });
    expect(rec().pendingChanges).toBeUndefined();
    void fs;
  });

  it("refuses when another edit changed the version", async () => {
    const { fs, db, ref, rec } = setup();
    const seen = await ref.get();
    fs.db.docs.set(PATH, { ...rec(), eventTitle: "Other edit", updatedAt: T1 });
    expect((await failure(updateIfUnchanged(db, ref, seen, { eventTitle: "Mine", updatedAt: NOW }))).code).toBe("STALE");
    expect(rec().eventTitle).toBe("Other edit");
  });

  it("two edits at once: one saves, the other is told to reload", async () => {
    const { db, ref, rec } = setup();
    const seen = await ref.get();
    const r = await Promise.allSettled([
      updateIfUnchanged(db, ref, seen, { eventTitle: "A", updatedAt: new Date(NOW.getTime() + 1) }),
      updateIfUnchanged(db, ref, seen, { eventTitle: "B", updatedAt: new Date(NOW.getTime() + 2) }),
    ]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(["A", "B"]).toContain(rec().eventTitle);
  });
});
