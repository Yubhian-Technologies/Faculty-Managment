import { describe, expect, it } from "vitest";
import { applyKeyChanges, backfillPayload, planKeyBackfill, revertPayload, type BackfillDoc, type KeyWrite, type KeyWriter } from "./keyBackfill";

const REMOVE = Symbol("FieldValue.delete()");

const journal = (extra: Record<string, unknown> = {}): BackfillDoc => ({
  id: "j", data: { details: { type: "JOURNAL", doi: "https://doi.org/10.1000/ABC", issnNumber: "1234-5678" } as never, ...extra },
});

describe("planKeyBackfill", () => {
  it("plans the two keys for a record that has none, and nothing for one that is already right", () => {
    const fresh = journal();
    const right = journal({ identityKey: "JOURNAL|12345678|10.1000/abc", doiKey: "10.1000/abc" });
    right.id = "right";
    const plan = planKeyBackfill([fresh, right]);
    expect(plan.total).toBe(2);
    expect(plan.unchanged).toBe(1);
    expect(plan.changes).toEqual([{
      id: "j",
      before: { identityKey: null, doiKey: null },
      after: { identityKey: "JOURNAL|12345678|10.1000/abc", doiKey: "10.1000/abc" },
    }]);
  });

  it("is idempotent: applying the plan and planning again finds nothing", () => {
    const docs: BackfillDoc[] = [
      journal(),
      { id: "tb", data: { details: { type: "TEXT_BOOK", isbnNumber: "978-0-306-40615-7" } as never } },
      { id: "flat", data: { venueType: "Conference", isbnIssn: "9780306406157", driveLink: "https://doi.org/10.5555/Z" } },
      { id: "none", data: { title: "no identifiers" } },
    ];
    const applied = docs.map((d) => {
      const change = planKeyBackfill([d]).changes[0];
      return change ? { ...d, data: { ...d.data, ...backfillPayload(change, REMOVE) } } : d;
    });
    const again = planKeyBackfill(applied);
    expect(again.changes).toEqual([]);
    expect(again.unchanged).toBe(4);
    expect(again.withoutKeys).toBe(1); // the one with nothing to key
  });

  it("removes a stale key (the pair changed or became incomplete) instead of leaving it", () => {
    const stale: BackfillDoc = { id: "s", data: { details: { type: "JOURNAL", doi: "10.1/x" } as never, identityKey: "JOURNAL|1|old", doiKey: "10.1/x" } };
    const { changes } = planKeyBackfill([stale]);
    expect(changes).toHaveLength(1);
    expect(backfillPayload(changes[0], REMOVE)).toEqual({ identityKey: REMOVE }); // doiKey was right: not rewritten
  });

  it("writes ONLY the key fields that differ - never updatedAt or any other field", () => {
    const { changes } = planKeyBackfill([journal({ doiKey: "10.1000/abc" })]);
    expect(Object.keys(backfillPayload(changes[0], REMOVE))).toEqual(["identityKey"]);
    for (const c of planKeyBackfill([journal(), { id: "t", data: { details: { type: "TEXT_BOOK", isbnNumber: "9780306406157" } as never } }]).changes) {
      for (const k of Object.keys(backfillPayload(c, REMOVE))) expect(["identityKey", "doiKey"]).toContain(k);
    }
  });

  it("keys a REJECTED record too (the lookup, not the key, leaves it out)", () => {
    const { changes } = planKeyBackfill([journal({ status: "REJECTED" })]);
    expect(changes[0].after.identityKey).toBeTruthy();
  });

  it("revertPayload puts the key fields back as they were (absent = removed)", () => {
    const { changes } = planKeyBackfill([journal()]);
    expect(revertPayload(changes[0], REMOVE)).toEqual({ identityKey: REMOVE, doiKey: REMOVE });
    const had: BackfillDoc = journal({ identityKey: "OLD", doiKey: "old" });
    const change = planKeyBackfill([had]).changes[0];
    expect(revertPayload(change, REMOVE)).toEqual({ identityKey: "OLD", doiKey: "old" });
  });
});

describe("applyKeyChanges: a record edited since it was read is never overwritten", () => {
  // A writer that records every call, and refuses an update whose precondition no longer matches the "live" update time.
  function fakeWriter(live: Record<string, string>, opts: { failBatch?: boolean } = {}) {
    const calls: { via: "batch" | "single"; id: string; payload: unknown; pre?: unknown }[] = [];
    const refOf = (collegeId: string, id: string) => ({
      id,
      update: async (payload: Record<string, unknown>, pre?: { lastUpdateTime: unknown }) => {
        if (pre && pre.lastUpdateTime !== live[id]) throw new Error("FAILED_PRECONDITION: the document changed");
        calls.push({ via: "single", id, payload, pre });
      },
    });
    const writer: KeyWriter = {
      refOf,
      batch: () => {
        const pending: { id: string; payload: unknown; pre?: unknown }[] = [];
        return {
          update: (ref: unknown, payload: Record<string, unknown>, pre?: { lastUpdateTime: unknown }) => { pending.push({ id: (ref as { id: string }).id, payload, pre }); },
          commit: async () => {
            if (opts.failBatch || pending.some((p) => (p.pre as { lastUpdateTime: unknown } | undefined) && (p.pre as { lastUpdateTime: unknown }).lastUpdateTime !== live[p.id])) throw new Error("batch refused");
            for (const p of pending) calls.push({ via: "batch", ...p });
          },
        };
      },
    };
    return { writer, calls };
  }
  const item = (id: string, t: string): KeyWrite => ({ collegeId: "c", id, payload: { identityKey: `K-${id}` }, lastUpdateTime: t });

  it("writes everything in one batch when nothing changed, each write guarded by its read time", async () => {
    const { writer, calls } = fakeWriter({ a: "t1", b: "t2" });
    const out = await applyKeyChanges(writer, [item("a", "t1"), item("b", "t2")]);
    expect(out).toEqual({ written: 2, skipped: [] });
    expect(calls.map((c) => [c.via, c.id, c.pre])).toEqual([["batch", "a", { lastUpdateTime: "t1" }], ["batch", "b", { lastUpdateTime: "t2" }]]);
  });

  it("a record edited meanwhile is skipped and reported; the others are still written (one by one)", async () => {
    const { writer, calls } = fakeWriter({ a: "t1", b: "CHANGED", c: "t3" });
    const out = await applyKeyChanges(writer, [item("a", "t1"), item("b", "t2"), item("c", "t3")]);
    expect(out.written).toBe(2);
    expect(out.skipped).toHaveLength(1);
    expect(out.skipped[0]).toMatchObject({ id: "b", collegeId: "c" });
    expect(out.skipped[0].reason).toContain("changed");
    expect(calls.map((c) => c.id)).toEqual(["a", "c"]);
    expect(calls.every((c) => c.via === "single")).toBe(true); // retried individually after the batch was refused
  });

  it("splits into batches of the given size", async () => {
    const live = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`r${i}`, "t"]));
    const { writer, calls } = fakeWriter(live);
    const out = await applyKeyChanges(writer, Array.from({ length: 5 }, (_, i) => item(`r${i}`, "t")), 2);
    expect(out.written).toBe(5);
    expect(calls).toHaveLength(5);
  });

  it("without a read time there is no precondition (the call is still a plain update of the key fields)", async () => {
    const { writer, calls } = fakeWriter({ a: "x" });
    await applyKeyChanges(writer, [{ collegeId: "c", id: "a", payload: { doiKey: "d" } }]);
    expect(calls[0].pre).toBeUndefined();
  });
});
