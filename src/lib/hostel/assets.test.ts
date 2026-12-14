/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(async () => undefined), notify: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn() }));

const { createBlock, addRooms } = await import("./server");
const { createAsset, updateAsset, listAssetsAndRequests, createAssetRequest, decideAssetRequest } = await import("./assets");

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
  const a = await createBlock(db, L, { name: "Block A", code: "A", gender: "BOYS", floors: 2 }, 1);
  const b = await createBlock(db, L, { name: "Block B", code: "B", gender: "GIRLS", floors: 1 }, 1);
  blockAId = a.id;
  blockBId = b.id;
  store.set(`locations/${L}/hostelBlocks/${blockAId}`, { ...store.get(`locations/${L}/hostelBlocks/${blockAId}`), wardenUids: ["wA"] });
  store.set(`locations/${L}/hostelBlocks/${blockBId}`, { ...store.get(`locations/${L}/hostelBlocks/${blockBId}`), wardenUids: ["wB"] });
  await addRooms(db, L, blockAId, [{ floor: 0, roomNo: "G01", beds: 4, ac: false }], 1);
});

describe("hostel asset management", () => {
  it("lets Wardens add & update block assets, prevents duplicates and non-warden edits, and lets DCW/Admin view", async () => {
    const fans = await createAsset(db, L, wardenA, { blockId: blockAId, name: "Fan", totalCount: 20, damagedCount: 2 }, 10);
    expect(fans.totalCount).toBe(20);

    await expect(createAsset(db, L, wardenA, { blockId: blockAId, name: "fan", totalCount: 5 }, 11)).rejects.toThrow();
    await expect(createAsset(db, L, dcw, { blockId: blockAId, name: "Mat", totalCount: 30 }, 12)).rejects.toThrow();
    await expect(createAsset(db, L, wardenB, { blockId: blockAId, name: "Mat", totalCount: 30 }, 13)).rejects.toThrow();

    const updated = await updateAsset(db, L, wardenA, fans.id, { damagedCount: 3, eventNote: "3 fans stopped" }, 14);
    expect(updated.damagedCount).toBe(3);
    expect(updated.history).toHaveLength(2);

    const dcwView = await listAssetsAndRequests(db, L, dcw);
    expect(dcwView.assets).toHaveLength(1);
    expect((await listAssetsAndRequests(db, L, wardenB)).assets).toHaveLength(0);
  });

  it("lets Wardens raise damaged/new asset requests, upper authority approve/reject, and updates stock on fulfillment", async () => {
    const mats = await createAsset(db, L, wardenA, { blockId: blockAId, name: "Mat", totalCount: 30, damagedCount: 4 }, 10);

    const repReq = await createAssetRequest(db, L, wardenA, {
      blockId: blockAId, assetId: mats.id, requestType: "DAMAGED_REPLACEMENT", quantity: 3, reason: "3 mats torn",
    }, 20);
    const newReq = await createAssetRequest(db, L, wardenA, {
      blockId: blockAId, assetId: mats.id, requestType: "NEW_REQUIREMENT", quantity: 10, reason: "New batch joining",
    }, 21);

    // Warden cannot approve their own request.
    await expect(decideAssetRequest(db, L, wardenA, repReq.id, { action: "APPROVE" }, 22)).rejects.toThrow();

    // Upper authority approves both; second decision conflicts.
    const approvedRep = await decideAssetRequest(db, L, dcw, repReq.id, { action: "APPROVE", reviewNote: "Ordered" }, 23);
    expect(approvedRep.status).toBe("APPROVED");
    await expect(decideAssetRequest(db, L, admin, repReq.id, { action: "REJECT" }, 24)).rejects.toThrow();

    await decideAssetRequest(db, L, admin, newReq.id, { action: "APPROVE" }, 25);

    // Fulfilling updates stock counts accurately.
    await decideAssetRequest(db, L, wardenA, repReq.id, { action: "FULFILL" }, 26);
    await decideAssetRequest(db, L, wardenA, newReq.id, { action: "FULFILL" }, 27);

    const after = await listAssetsAndRequests(db, L, dcw, blockAId);
    expect(after.assets[0].totalCount).toBe(40); // 30 + 10 new
    expect(after.assets[0].damagedCount).toBe(1); // 4 - 3 replaced
  });
});
