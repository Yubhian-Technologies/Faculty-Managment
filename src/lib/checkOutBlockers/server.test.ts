import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Firestore } from "firebase-admin/firestore";

const settings = vi.hoisted(() => ({ value: { enabled: false, types: [] as string[], allowOverride: true } }));
const sources = vi.hoisted(() => ({ GATE_PASSES: vi.fn(), LEAVE: vi.fn() }));
vi.mock("./settings", () => ({ getCheckOutBlockerSettings: async () => settings.value }));
vi.mock("./sources", () => ({ SOURCES: sources }));

import { checkOutBlockerState, mustWait } from "./server";

const db = {} as Firestore;
const ctx = { collegeId: "c1", uid: "u1", name: "A", role: "HOD", roles: ["HOD"] };

beforeEach(() => {
  settings.value = { enabled: false, types: [], allowOverride: true };
  sources.GATE_PASSES.mockReset().mockResolvedValue({ count: 2, capped: false });
  sources.LEAVE.mockReset().mockResolvedValue({ count: 0, capped: false });
});

describe("checkOutBlockerState", () => {
  it("does nothing when the college has it off", async () => {
    const s = await checkOutBlockerState(db, ctx);
    expect(s.total).toBe(0);
    expect(mustWait(s)).toBe(false);
    expect(sources.GATE_PASSES).not.toHaveBeenCalled();
  });

  it("blocks while a ticked kind has something waiting; unticked kinds are never read", async () => {
    settings.value = { enabled: true, types: ["GATE_PASSES"], allowOverride: true };
    const s = await checkOutBlockerState(db, ctx);
    expect(s.total).toBe(2);
    expect(s.items.map((i) => i.type)).toEqual(["GATE_PASSES"]);
    expect(mustWait(s)).toBe(true);
    expect(sources.LEAVE).not.toHaveBeenCalled();
  });

  it("lets a recent check out anyway through, and an old one not", async () => {
    settings.value = { enabled: true, types: ["GATE_PASSES"], allowOverride: true };
    const now = 5_000_000;
    const good = await checkOutBlockerState(db, ctx, async () => ({ checkOutBlockerOverride: { atMs: now - 60_000 } }), now);
    expect(good.overridden).toBe(true);
    expect(mustWait(good)).toBe(false);
    const old = await checkOutBlockerState(db, ctx, async () => ({ checkOutBlockerOverride: { atMs: now - 3_600_000 } }), now);
    expect(mustWait(old)).toBe(true);
  });

  it("never locks anyone in because a kind could not be read", async () => {
    settings.value = { enabled: true, types: ["GATE_PASSES", "LEAVE"], allowOverride: true };
    sources.GATE_PASSES.mockRejectedValue(new Error("boom"));
    sources.LEAVE.mockResolvedValue({ count: 1, capped: false });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const s = await checkOutBlockerState(db, ctx);
    expect(s.items.map((i) => i.type)).toEqual(["LEAVE"]);
    spy.mockRestore();
  });

  it("is clear once everything waiting has been decided - by whoever decided it", async () => {
    settings.value = { enabled: true, types: ["GATE_PASSES"], allowOverride: true };
    expect(mustWait(await checkOutBlockerState(db, ctx))).toBe(true);
    sources.GATE_PASSES.mockResolvedValue({ count: 0, capped: false }); // the Vice Principal decided it
    expect(mustWait(await checkOutBlockerState(db, ctx))).toBe(false);
  });
});
