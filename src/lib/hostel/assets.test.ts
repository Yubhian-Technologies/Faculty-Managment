/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/notify", () => ({ batchNotify: vi.fn(async () => undefined), notify: vi.fn(async () => undefined) }));
vi.mock("@/lib/audit/safeAuditLog", () => ({ writeAuditLogSafe: vi.fn() }));

const { createBlock, addRooms } = await import("./server");
const {
  createAsset,
  createAssetsBatch,
  updateAsset,
  listAssetsAndRequests,
  createAssetRequest,
  createAssetRequestsBatch,
  decideAssetRequest,
} = await import("./assets");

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
  it("lets Wardens and DCW add & update block assets, prevents duplicates and non-writer edits, and lets Admin view", async () => {
    const fans = await createAsset(db, L, wardenA, { blockId: blockAId, name: "Fan", totalCount: 20, damagedCount: 2 }, 10);
    expect(fans.totalCount).toBe(20);

    const dcwAsset = await createAsset(db, L, dcw, { blockId: blockBId, name: "Table", totalCount: 12 }, 10);
    expect(dcwAsset.totalCount).toBe(12);

    await expect(createAsset(db, L, wardenA, { blockId: blockAId, name: "fan", totalCount: 5 }, 11)).rejects.toThrow();
    await expect(createAsset(db, L, admin, { blockId: blockAId, name: "Mat", totalCount: 30 }, 12)).rejects.toThrow();
    await expect(createAsset(db, L, wardenB, { blockId: blockAId, name: "Mat", totalCount: 30 }, 13)).rejects.toThrow();

    const updated = await updateAsset(db, L, wardenA, fans.id, { damagedCount: 3, eventNote: "3 fans stopped" }, 14);
    expect(updated.damagedCount).toBe(3);
    expect(updated.history).toHaveLength(2);

    const dcwView = await listAssetsAndRequests(db, L, dcw);
    expect(dcwView.assets).toHaveLength(2);
    expect((await listAssetsAndRequests(db, L, wardenB)).assets).toHaveLength(1);
  });

  it("lets Wardens add multiple assets at once, prevents duplicates, and auto-marks/restores damaged counts across request lifecycles", async () => {
    const added = await createAssetsBatch(db, L, wardenA, {
      blockId: blockAId,
      items: [
        { name: "Mat", totalCount: 30 },
        { name: "Chair", totalCount: 15 },
      ],
    }, 10);
    expect(added.map((a) => `${a.name}:${a.totalCount}:${a.damagedCount}`)).toEqual(["Mat:30:0", "Chair:15:0"]);

    // Rejects duplicate name inside the same batch or against existing block assets.
    await expect(createAssetsBatch(db, L, wardenA, {
      blockId: blockAId,
      items: [
        { name: "Cot", totalCount: 10 },
        { name: "cot", totalCount: 5 },
      ],
    }, 11)).rejects.toThrow(/Duplicate/i);
    await expect(createAssetsBatch(db, L, wardenA, {
      blockId: blockAId,
      items: [{ name: "mat", totalCount: 5 }],
    }, 12)).rejects.toThrow(/already exists/i);

    const mats = added[0];
    const chairs = added[1];

    // Cannot request replacement/repair without picking an existing asset, nor exceed working units.
    await expect(createAssetRequest(db, L, wardenA, {
      blockId: blockAId, requestType: "DAMAGED_REPLACEMENT", assetName: "Mat", quantity: 2, reason: "Torn",
    }, 15)).rejects.toThrow(/existing block asset/i);

    await expect(createAssetRequest(db, L, wardenA, {
      blockId: blockAId, assetId: chairs.id, requestType: "REPAIR", quantity: 16, reason: "All broken",
    }, 16)).rejects.toThrow(/working/i);

    // Batch request marks damaged units immediately and rejects cumulative over-allocation.
    await expect(createAssetRequestsBatch(db, L, wardenA, {
      blockId: blockAId,
      items: [
        { assetId: chairs.id, requestType: "REPAIR", quantity: 10, reason: "Legs bent" },
        { assetId: chairs.id, requestType: "DAMAGED_REPLACEMENT", quantity: 6, reason: "Cracked" },
      ],
    }, 17)).rejects.toThrow(/Only 5 working/i);

    const reqs = await createAssetRequestsBatch(db, L, wardenA, {
      blockId: blockAId,
      items: [
        { assetId: mats.id, requestType: "DAMAGED_REPLACEMENT", quantity: 4, reason: "4 mats torn" },
        { assetId: mats.id, requestType: "REPAIR", quantity: 2, reason: "2 covers stitched" },
        { assetId: "", assetName: "Mat", requestType: "NEW_REQUIREMENT", quantity: 10, reason: "New batch joining" },
      ],
    }, 20);
    const [repReq, repairReq, newReq] = reqs;

    // 4 + 2 = 6 mats immediately marked damaged while requests are PENDING.
    const mid = await listAssetsAndRequests(db, L, dcw, blockAId);
    const midMat = mid.assets.find((a) => a.id === mats.id)!;
    expect(midMat.totalCount).toBe(30);
    expect(midMat.damagedCount).toBe(6);

    // Warden cancels repairReq -> removes the pending request and restores 2 damaged units cleanly.
    await decideAssetRequest(db, L, wardenA, repairReq.id, { action: "CANCEL" }, 21);
    const afterCancel = await listAssetsAndRequests(db, L, dcw, blockAId);
    expect(afterCancel.requests.some((r) => r.id === repairReq.id)).toBe(false);
    expect(afterCancel.assets.find((a) => a.id === mats.id)!.damagedCount).toBe(4);

    // Neither Warden nor DCW can approve/reject requests (only Administration can).
    await expect(decideAssetRequest(db, L, wardenA, repReq.id, { action: "APPROVE" }, 22)).rejects.toThrow(/Administration/i);
    await expect(decideAssetRequest(db, L, dcw, repReq.id, { action: "APPROVE" }, 22)).rejects.toThrow(/Administration/i);
    await expect(decideAssetRequest(db, L, dcw, repReq.id, { action: "REJECT" }, 22)).rejects.toThrow(/Administration/i);

    // DCW cannot cancel a Warden's request, but can raise & cancel their own pending request.
    await expect(decideAssetRequest(db, L, dcw, repReq.id, { action: "CANCEL" }, 22)).rejects.toThrow(/you raised/i);
    const dcwReq = await createAssetRequest(db, L, dcw, {
      blockId: blockAId, assetId: chairs.id, requestType: "REPAIR", quantity: 2, reason: "DCW inspection repair",
    }, 22);
    expect((await listAssetsAndRequests(db, L, dcw, blockAId)).assets.find((a) => a.id === chairs.id)!.damagedCount).toBe(2);
    await decideAssetRequest(db, L, dcw, dcwReq.id, { action: "CANCEL" }, 22);
    expect((await listAssetsAndRequests(db, L, dcw, blockAId)).assets.find((a) => a.id === chairs.id)!.damagedCount).toBe(0);

    // Rejection restores damaged units cleanly if raised then rejected by Administration.
    const tmpReq = await createAssetRequest(db, L, wardenA, {
      blockId: blockAId, assetId: chairs.id, requestType: "DAMAGED_REPLACEMENT", quantity: 3, reason: "Broken legs",
    }, 22);
    expect((await listAssetsAndRequests(db, L, dcw, blockAId)).assets.find((a) => a.id === chairs.id)!.damagedCount).toBe(3);
    await decideAssetRequest(db, L, admin, tmpReq.id, { action: "REJECT", reviewNote: "Repair locally" }, 22);
    expect((await listAssetsAndRequests(db, L, dcw, blockAId)).assets.find((a) => a.id === chairs.id)!.damagedCount).toBe(0);

    // Administration approves repReq and newReq; second decision conflicts.
    const approvedRep = await decideAssetRequest(db, L, admin, repReq.id, { action: "APPROVE", reviewNote: "Ordered" }, 23);
    expect(approvedRep.status).toBe("APPROVED");
    await expect(decideAssetRequest(db, L, admin, repReq.id, { action: "REJECT" }, 24)).rejects.toThrow();

    await decideAssetRequest(db, L, admin, newReq.id, { action: "APPROVE" }, 25);

    // Fulfilling repReq restores damaged to 0, and fulfilling newReq ("Mat") merges into existing Mat stock (30 + 10 = 40) without duplicates!
    await decideAssetRequest(db, L, wardenA, repReq.id, { action: "FULFILL" }, 26);
    await decideAssetRequest(db, L, wardenA, newReq.id, { action: "FULFILL" }, 27);

    const after = await listAssetsAndRequests(db, L, dcw, blockAId);
    const finalMats = after.assets.filter((a) => a.name === "Mat");
    expect(finalMats).toHaveLength(1);
    expect(finalMats[0].totalCount).toBe(40);
    expect(finalMats[0].damagedCount).toBe(0);
  });
});
