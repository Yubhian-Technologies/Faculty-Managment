/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(async () => undefined), notify: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn() }));

const { createBlock, addRooms } = await import("./server");
const { createCaretaker, updateCaretaker, listCaretakers, recordCaretakerLeave, listCaretakerLeaves, endCaretakerLeave } = await import("./caretakers");

const store = new Map<string, Record<string, unknown>>();
let auto = 0;
function docRef(path: string): any {
  return {
    id: path.split("/").pop(), path,
    get: async () => snap(path),
    set: async (d: Record<string, unknown>) => { store.set(path, { ...d }); },
    update: async (d: Record<string, unknown>) => { if (!store.has(path)) throw new Error("NOT_FOUND"); store.set(path, { ...store.get(path), ...d }); },
    delete: async () => { store.delete(path); },
    collection: (n: string) => colRef(`${path}/${n}`),
  };
}
function snap(path: string) {
  const d = store.get(path);
  return { exists: d !== undefined, id: path.split("/").pop(), data: () => (d ? { ...d } : undefined), ref: docRef(path) };
}
function colRef(path: string, filters: [string, string, unknown][] = [], max = Infinity): any {
  const run = () => {
    const docs = [...store.keys()]
      .filter((k) => k.startsWith(`${path}/`) && !k.slice(path.length + 1).includes("/"))
      .map((k) => snap(k))
      .filter((s) => filters.every(([f, op, v]) => (op === "==" ? s.data()?.[f] === v : v === null ? s.data()?.[f] != null : s.data()?.[f] !== v)))
      .slice(0, max);
    return { docs, size: docs.length, empty: docs.length === 0 };
  };
  return {
    isQuery: true,
    doc: (id?: string) => docRef(`${path}/${id ?? `auto${++auto}`}`),
    where: (f: string, op: string, v: unknown) => colRef(path, [...filters, [f, op, v]], max),
    limit: (n: number) => colRef(path, filters, n),
    get: async () => run(),
  };
}
let txQueue: Promise<void> = Promise.resolve();
const db: any = {
  collection: (n: string) => colRef(n),
  runTransaction: (fn: (tx: any) => Promise<unknown>) => {
    const run = txQueue.then(async () => {
      const writes: (() => void)[] = [];
      const tx = {
        get: async (r: any) => (r.isQuery ? r.get() : snap(r.path)),
        set: (r: any, d: any) => writes.push(() => store.set(r.path, { ...d })),
        update: (r: any, d: any) => writes.push(() => store.set(r.path, { ...store.get(r.path), ...d })),
        delete: (r: any) => writes.push(() => store.delete(r.path)),
      };
      const out = await fn(tx);
      writes.forEach((w) => w());
      return out;
    });
    txQueue = run.then(() => undefined, () => undefined);
    return run;
  },
};

const L = "loc1";
const wardenA: any = { role: "WARDEN", uid: "wA", name: "Warden A" };
const wardenB: any = { role: "WARDEN", uid: "wB", name: "Warden B" };
const dcw: any = { role: "DEPUTY_CHIEF_WARDEN", uid: "dcw1", name: "DCW" };
const admin: any = { role: "ADMINISTRATION", uid: "adm1", name: "Admin" };

let blockAId: string;
let blockBId: string;

beforeEach(async () => {
  store.clear();
  const a = await createBlock(db, L, { name: "Block A", code: "A", gender: "BOYS", floors: 3 }, 1);
  const b = await createBlock(db, L, { name: "Block B", code: "B", gender: "GIRLS", floors: 2 }, 1);
  blockAId = a.id;
  blockBId = b.id;
  store.set(`locations/${L}/hostelBlocks/${blockAId}`, { ...store.get(`locations/${L}/hostelBlocks/${blockAId}`), wardenUids: ["wA"] });
  store.set(`locations/${L}/hostelBlocks/${blockBId}`, { ...store.get(`locations/${L}/hostelBlocks/${blockBId}`), wardenUids: ["wB"] });
  await addRooms(db, L, blockAId, [{ floor: 0, roomNo: "G01", beds: 4, ac: false }, { floor: 1, roomNo: "101", beds: 2, ac: true }], 1);
});

describe("caretakers and ayahs", () => {
  it("lets a Warden create, dynamically assign rooms/floors, and lets DCW/Admin view read-only", async () => {
    const c1 = await createCaretaker(db, L, wardenA, {
      name: "Raju", role: "CARETAKER", mobile: "9876543210", aadharNumber: "123456789012", blockId: blockAId,
    }, 10);
    expect(c1.assignment.scope).toBe("BLOCK");

    const updated = await updateCaretaker(db, L, wardenA, c1.id, {
      blockId: blockAId,
      assignment: { scope: "ROOMS", roomIds: [`${blockAId}__G01`, "invalid-room"] },
    }, 20);
    expect(updated.assignment.scope).toBe("ROOMS");
    expect(updated.assignment.roomIds).toEqual([`${blockAId}__G01`]);

    // DCW and Administration cannot create or modify caretakers, but can list them.
    await expect(createCaretaker(db, L, dcw, {
      name: "X", role: "AYAH", mobile: "9876543211", aadharNumber: "123456789013", blockId: blockAId,
    }, 21)).rejects.toThrow();
    await expect(updateCaretaker(db, L, admin, c1.id, { active: false }, 22)).rejects.toThrow();

    expect((await listCaretakers(db, L, dcw)).length).toBe(1);
    expect((await listCaretakers(db, L, admin)).length).toBe(1);
    // Warden B cannot see Block A caretakers.
    expect((await listCaretakers(db, L, wardenB)).length).toBe(0);
  });

  it("records leave with a replacement and reason, and blocks self-replacement", async () => {
    const c1 = await createCaretaker(db, L, wardenA, {
      name: "Raju", role: "CARETAKER", mobile: "9876543210", aadharNumber: "123456789012", blockId: blockAId,
    }, 10);
    const c2 = await createCaretaker(db, L, wardenA, {
      name: "Lakshmi", role: "AYAH", mobile: "9876543211", aadharNumber: "123456789013", blockId: blockAId,
    }, 11);

    await expect(recordCaretakerLeave(db, L, wardenA, {
      caretakerId: c1.id, replacementId: c1.id, fromDate: "2026-12-12", toDate: "2026-12-13", reason: "Medical",
    }, 12)).rejects.toThrow();

    const leave = await recordCaretakerLeave(db, L, wardenA, {
      caretakerId: c1.id, replacementId: c2.id, fromDate: "2026-12-12", toDate: "2026-12-13", reason: "Medical leave",
    }, 13);
    expect(leave.status).toBe("ACTIVE");
    expect(leave.replacementName).toBe("Lakshmi");

    await endCaretakerLeave(db, L, wardenA, leave.id, 14);
    const allLeaves = await listCaretakerLeaves(db, L, dcw);
    expect(allLeaves[0].status).toBe("ENDED");
  });

  it("stores full profile details and optional initial floor/room assignment", async () => {
    const c = await createCaretaker(db, L, wardenA, {
      name: "Meena",
      role: "AYAH",
      mobile: "9876543212",
      aadharNumber: "987654321098",
      fatherName: "Subba Rao",
      dateOfJoining: "2026-12-01",
      address: "12 Main Road, Bhimavaram",
      spouseGuardianName: "Ramesh",
      spouseGuardianPhone: "9876543213",
      blockId: blockAId,
      assignment: { scope: "FLOORS", floors: [0, 1] },
    }, 20);

    expect(c.fatherName).toBe("Subba Rao");
    expect(c.dateOfJoining).toBe("2026-12-01");
    expect(c.address).toBe("12 Main Road, Bhimavaram");
    expect(c.spouseGuardianName).toBe("Ramesh");
    expect(c.spouseGuardianPhone).toBe("9876543213");
    expect(c.assignment.scope).toBe("FLOORS");
    expect(c.assignment.floors).toEqual([0, 1]);
  });
});
