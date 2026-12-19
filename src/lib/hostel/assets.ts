import type { Firestore } from "firebase-admin/firestore";
import type { HostelAsset, HostelAssetEvent, HostelAssetRequest, HostelBlock, HostelRoom } from "@/types/hostel";
import {
  HostelRefused,
  canWorkOnBlock,
  cleanAssetBatchInput,
  cleanAssetInput,
  cleanAssetRequestBatchInput,
} from "./rules";
import { hostelCol, listBlocks, type HostelActor } from "./server";

const NOT_FOUND = (what: string) => new HostelRefused("NOT_FOUND", `${what} not found.`, 404);
const WRITER_ONLY = () => new HostelRefused("NO_ACCESS", "Only Wardens or the Deputy Chief Warden can maintain block assets and raise requests.", 403);
const NO_BLOCK_ACCESS = () => new HostelRefused("NO_ACCESS", "You can only work on blocks assigned to you.", 403);
const ADMIN_APPROVER_ONLY = () => new HostelRefused("NO_ACCESS", "Only Administration can approve or reject asset requests.", 403);

const isAssetWriter = (role: string) => role === "WARDEN" || role === "DEPUTY_CHIEF_WARDEN";
const isAssetApprover = (role: string) => role === "ADMINISTRATION" || role === "SUPER_ADMIN";
const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

async function requireAssetWriterBlock(db: Firestore, locationId: string, actor: HostelActor, blockId: string): Promise<HostelBlock> {
  if (!isAssetWriter(actor.role)) throw WRITER_ONLY();
  const snap = await hostelCol(db, locationId, "hostelBlocks").doc(blockId).get();
  if (!snap.exists) throw NOT_FOUND("Block");
  const block = withId<HostelBlock>(snap);
  if (actor.role === "WARDEN" && !canWorkOnBlock(actor, block)) throw NO_BLOCK_ACCESS();
  return block;
}

export async function listAssetsAndRequests(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  blockId?: string,
): Promise<{ assets: HostelAsset[]; requests: HostelAssetRequest[] }> {
  const [blocks, assetSnap, reqSnap] = await Promise.all([
    actor.role === "WARDEN" ? listBlocks(db, locationId) : Promise.resolve(null),
    hostelCol(db, locationId, "hostelAssets").get(),
    hostelCol(db, locationId, "hostelAssetRequests").get(),
  ]);
  const allowed = blocks ? new Set(blocks.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id)) : null;
  if (blockId && allowed && !allowed.has(blockId)) throw NO_BLOCK_ACCESS();

  const keep = (bId: string) => (!allowed || allowed.has(bId)) && (!blockId || bId === blockId);

  const assets = assetSnap.docs
    .map((d) => withId<HostelAsset>(d))
    .filter((a) => keep(a.blockId))
    .sort((a, b) => a.name.localeCompare(b.name) || (a.roomNo ?? "").localeCompare(b.roomNo ?? "", undefined, { numeric: true }));

  const requests = reqSnap.docs
    .map((d) => withId<HostelAssetRequest>(d))
    .filter((r) => keep(r.blockId))
    .sort((a, b) => b.requestedAtMs - a.requestedAtMs);

  return { assets, requests };
}

export async function createAssetsBatch(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelAsset[]> {
  const normalized = Array.isArray(raw.items) ? raw : { blockId: raw.blockId, items: [raw] };
  const clean = cleanAssetBatchInput(normalized);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  await requireAssetWriterBlock(db, locationId, actor, clean.value.blockId);

  const uniqueRoomIds = Array.from(new Set(clean.value.items.map((i) => i.roomId).filter(Boolean)));

  return db.runTransaction(async (tx) => {
    const [existingSnap, ...roomSnaps] = await Promise.all([
      tx.get(hostelCol(db, locationId, "hostelAssets").where("blockId", "==", clean.value.blockId)),
      ...uniqueRoomIds.map((rid) => tx.get(hostelCol(db, locationId, "hostelRooms").doc(rid))),
    ]);

    const roomMap = new Map<string, HostelRoom>();
    roomSnaps.forEach((rSnap) => {
      if (!rSnap.exists) throw NOT_FOUND("Room");
      const r = rSnap.data() as HostelRoom;
      if (r.blockId !== clean.value.blockId) throw new HostelRefused("BAD_INPUT", "Selected room does not belong to this block.", 400);
      roomMap.set(rSnap.id, r);
    });

    const existingDocs = existingSnap.docs.map((d) => d.data() as HostelAsset);
    const created: HostelAsset[] = [];

    for (const item of clean.value.items) {
      const roomNo = item.roomId ? (roomMap.get(item.roomId)?.roomNo ?? "") : "";
      const dup = existingDocs.find(
        (a) => a.name.toLowerCase() === item.name.toLowerCase() && (a.roomId ?? "") === item.roomId,
      );
      if (dup) {
        throw new HostelRefused(
          "DUPLICATE",
          `${item.name}${roomNo ? ` in room ${roomNo}` : " for this block"} already exists. Update its count instead.`,
        );
      }

      const ref = hostelCol(db, locationId, "hostelAssets").doc();
      const ev: HostelAssetEvent = {
        atMs: now,
        byUid: actor.uid,
        byName: actor.name,
        summary: `Added ${item.totalCount} (${item.damagedCount} damaged)`,
      };
      const asset: Omit<HostelAsset, "id"> = {
        blockId: clean.value.blockId,
        ...(item.roomId ? { roomId: item.roomId, roomNo } : {}),
        name: item.name,
        totalCount: item.totalCount,
        damagedCount: item.damagedCount,
        ...(item.notes ? { notes: item.notes } : {}),
        createdByUid: actor.uid,
        createdByName: actor.name,
        createdAtMs: now,
        updatedAtMs: now,
        history: [ev],
      };
      tx.set(ref, asset);
      created.push({ ...asset, id: ref.id });
    }
    return created;
  });
}

export async function createAsset(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelAsset> {
  const created = await createAssetsBatch(db, locationId, actor, { blockId: raw.blockId, items: [raw] }, now);
  return created[0];
}

export async function updateAsset(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelAsset> {
  if (!isAssetWriter(actor.role)) throw WRITER_ONLY();
  const ref = hostelCol(db, locationId, "hostelAssets").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Asset");
  const cur = withId<HostelAsset>(snap);
  await requireAssetWriterBlock(db, locationId, actor, cur.blockId);

  const merged = {
    blockId: cur.blockId,
    roomId: raw.roomId !== undefined ? raw.roomId : (cur.roomId ?? ""),
    name: raw.name !== undefined ? raw.name : cur.name,
    totalCount: raw.totalCount !== undefined ? raw.totalCount : cur.totalCount,
    damagedCount: raw.damagedCount !== undefined ? raw.damagedCount : cur.damagedCount,
    notes: raw.notes !== undefined ? raw.notes : (cur.notes ?? ""),
  };
  const clean = cleanAssetInput(merged);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);

  const evSummary = String(raw.eventNote ?? "").trim().slice(0, 200)
    || `Updated count: ${clean.value.totalCount} total, ${clean.value.damagedCount} damaged`;
  const ev: HostelAssetEvent = { atMs: now, byUid: actor.uid, byName: actor.name, summary: evSummary };
  const history = [...(cur.history ?? []), ev].slice(-30);

  const patch: Record<string, unknown> = {
    name: clean.value.name,
    totalCount: clean.value.totalCount,
    damagedCount: clean.value.damagedCount,
    notes: clean.value.notes,
    updatedAtMs: now,
    history,
  };
  await ref.update(patch);
  return { ...cur, ...patch } as HostelAsset;
}

export async function createAssetRequestsBatch(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelAssetRequest[]> {
  const normalized = Array.isArray(raw.items) ? raw : { blockId: raw.blockId, items: [raw] };
  const clean = cleanAssetRequestBatchInput(normalized);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  await requireAssetWriterBlock(db, locationId, actor, clean.value.blockId);

  const uniqueAssetIds = Array.from(new Set(clean.value.items.map((i) => i.assetId).filter(Boolean)));

  return db.runTransaction(async (tx) => {
    const assetSnaps = await Promise.all(
      uniqueAssetIds.map((id) => tx.get(hostelCol(db, locationId, "hostelAssets").doc(id))),
    );
    const assetState = new Map<string, HostelAsset>();
    assetSnaps.forEach((snap) => {
      if (!snap.exists) throw NOT_FOUND("Asset");
      const a = withId<HostelAsset>(snap);
      if (a.blockId !== clean.value.blockId) throw new HostelRefused("BAD_INPUT", "Asset does not belong to this block.", 400);
      assetState.set(a.id, { ...a, history: [...(a.history ?? [])] });
    });

    const dirtyAssetIds = new Set<string>();
    const created: HostelAssetRequest[] = [];

    for (const item of clean.value.items) {
      let assetName = item.assetName;
      let markedDamagedOnRequest = 0;

      if (item.assetId) {
        const asset = assetState.get(item.assetId);
        if (!asset) throw NOT_FOUND("Asset");
        assetName = asset.roomNo ? `${asset.name} (${asset.roomNo})` : asset.name;

        if (item.requestType !== "NEW_REQUIREMENT") {
          const working = Math.max(0, asset.totalCount - asset.damagedCount);
          if (working === 0) {
            throw new HostelRefused(
              "INSUFFICIENT_WORKING",
              `All ${asset.totalCount} ${asset.name}(s) are already marked damaged.`,
              409,
            );
          }
          if (item.quantity > working) {
            throw new HostelRefused(
              "INSUFFICIENT_WORKING",
              `Only ${working} working ${asset.name}(s) available (${asset.totalCount} total, ${asset.damagedCount} already damaged).`,
              409,
            );
          }
          asset.damagedCount += item.quantity;
          markedDamagedOnRequest = item.quantity;
          asset.history.push({
            atMs: now,
            byUid: actor.uid,
            byName: actor.name,
            summary: `Marked ${item.quantity} damaged (${item.requestType === "REPAIR" ? "Repair" : "Replacement"} requested)`,
          });
          dirtyAssetIds.add(asset.id);
        }
      }

      const ref = hostelCol(db, locationId, "hostelAssetRequests").doc();
      const reqDoc: Omit<HostelAssetRequest, "id"> = {
        blockId: clean.value.blockId,
        ...(item.assetId ? { assetId: item.assetId } : {}),
        assetName,
        requestType: item.requestType,
        quantity: item.quantity,
        reason: item.reason,
        ...(markedDamagedOnRequest > 0 ? { markedDamagedOnRequest } : {}),
        status: "PENDING",
        requestedByUid: actor.uid,
        requestedByName: actor.name,
        requestedAtMs: now,
      };
      tx.set(ref, reqDoc);
      created.push({ ...reqDoc, id: ref.id });
    }

    for (const aid of dirtyAssetIds) {
      const a = assetState.get(aid)!;
      tx.update(hostelCol(db, locationId, "hostelAssets").doc(aid), {
        damagedCount: a.damagedCount,
        updatedAtMs: now,
        history: a.history.slice(-30),
      });
    }

    return created;
  });
}

export async function createAssetRequest(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelAssetRequest> {
  const created = await createAssetRequestsBatch(db, locationId, actor, { blockId: raw.blockId, items: [raw] }, now);
  return created[0];
}

export async function decideAssetRequest(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  requestId: string,
  input: { action: "APPROVE" | "REJECT" | "FULFILL" | "CANCEL"; reviewNote?: string },
  now: number,
): Promise<HostelAssetRequest> {
  const ref = hostelCol(db, locationId, "hostelAssetRequests").doc(requestId);
  const note = String(input.reviewNote ?? "").trim().replace(/\s+/g, " ").slice(0, 250);

  if (input.action === "APPROVE") {
    if (!isAssetApprover(actor.role)) throw ADMIN_APPROVER_ONLY();
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw NOT_FOUND("Asset request");
      const cur = withId<HostelAssetRequest>(snap);
      if (cur.status !== "PENDING") {
        throw new HostelRefused("CONFLICT", `This request has already been ${cur.status.toLowerCase()}.`, 409);
      }
      const patch = {
        status: "APPROVED" as const,
        reviewedByUid: actor.uid,
        reviewedByName: actor.name,
        reviewedByRole: actor.role,
        reviewedAtMs: now,
        ...(note ? { reviewNote: note } : {}),
      };
      tx.update(ref, patch);
      return { ...cur, ...patch } as HostelAssetRequest;
    });
  }

  if (input.action === "REJECT" || input.action === "CANCEL") {
    const isCancel = input.action === "CANCEL";
    if (!isCancel && !isAssetApprover(actor.role)) throw ADMIN_APPROVER_ONLY();
    if (isCancel && !isAssetWriter(actor.role)) {
      throw new HostelRefused("NO_ACCESS", "Only a Warden or Deputy Chief Warden can cancel a pending request.", 403);
    }

    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw NOT_FOUND("Asset request");
      const cur = withId<HostelAssetRequest>(snap);
      if (isCancel) {
        if (actor.role === "WARDEN") {
          const bSnap = await tx.get(hostelCol(db, locationId, "hostelBlocks").doc(cur.blockId));
          if (!bSnap.exists || !canWorkOnBlock(actor, bSnap.data() as HostelBlock)) throw NO_BLOCK_ACCESS();
        } else if (cur.requestedByUid !== actor.uid) {
          throw new HostelRefused("NO_ACCESS", "You can only cancel pending requests that you raised.", 403);
        }
      }
      if (cur.status !== "PENDING") {
        throw new HostelRefused("CONFLICT", `This request has already been ${cur.status.toLowerCase()}.`, 409);
      }

      const restoreQty = cur.markedDamagedOnRequest ?? 0;
      const assetRef = cur.assetId ? hostelCol(db, locationId, "hostelAssets").doc(cur.assetId) : null;
      const aSnap = assetRef && restoreQty > 0 ? await tx.get(assetRef) : null;

      if (assetRef && aSnap?.exists && restoreQty > 0) {
        const a = withId<HostelAsset>(aSnap);
        const damagedCount = Math.max(0, a.damagedCount - restoreQty);
        const ev: HostelAssetEvent = {
          atMs: now,
          byUid: actor.uid,
          byName: actor.name,
          summary: `Restored ${restoreQty} from damaged (${isCancel ? "request cancelled" : "request rejected"})`,
        };
        tx.update(assetRef, {
          damagedCount,
          updatedAtMs: now,
          history: [...(a.history ?? []), ev].slice(-30),
        });
      }

      if (isCancel) {
        tx.delete(ref);
        return cur;
      }

      const patch = {
        status: "REJECTED" as const,
        reviewedByUid: actor.uid,
        reviewedByName: actor.name,
        reviewedByRole: actor.role,
        reviewedAtMs: now,
        ...(note ? { reviewNote: note } : {}),
      };
      tx.update(ref, patch);
      return { ...cur, ...patch } as HostelAssetRequest;
    });
  }

  if (input.action === "FULFILL") {
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw NOT_FOUND("Asset request");
      const cur = withId<HostelAssetRequest>(snap);
      if (actor.role === "WARDEN") {
        const bSnap = await tx.get(hostelCol(db, locationId, "hostelBlocks").doc(cur.blockId));
        if (!bSnap.exists || !canWorkOnBlock(actor, bSnap.data() as HostelBlock)) throw NO_BLOCK_ACCESS();
      } else if (actor.role !== "DEPUTY_CHIEF_WARDEN" && !isAssetApprover(actor.role)) {
        throw ADMIN_APPROVER_ONLY();
      }
      if (cur.status !== "APPROVED") {
        throw new HostelRefused("CONFLICT", "Only approved requests can be marked as fulfilled.", 409);
      }

      const assetRef = cur.assetId ? hostelCol(db, locationId, "hostelAssets").doc(cur.assetId) : null;
      const aSnap = assetRef ? await tx.get(assetRef) : null;
      const blockAssetsSnap = !cur.assetId && cur.requestType === "NEW_REQUIREMENT"
        ? await tx.get(hostelCol(db, locationId, "hostelAssets").where("blockId", "==", cur.blockId))
        : null;

      if (assetRef && aSnap?.exists) {
        const a = withId<HostelAsset>(aSnap);
        let totalCount = a.totalCount;
        let damagedCount = a.damagedCount;
        if (cur.requestType === "NEW_REQUIREMENT") {
          totalCount += cur.quantity;
        } else {
          damagedCount = Math.max(0, damagedCount - cur.quantity);
        }
        const ev: HostelAssetEvent = {
          atMs: now,
          byUid: actor.uid,
          byName: actor.name,
          summary: `Fulfilled request (${cur.requestType.replace(/_/g, " ")}: ${cur.quantity})`,
        };
        tx.update(assetRef, {
          totalCount,
          damagedCount,
          updatedAtMs: now,
          history: [...(a.history ?? []), ev].slice(-30),
        });
      } else if (cur.requestType === "NEW_REQUIREMENT") {
        const matched = blockAssetsSnap?.docs.find(
          (d) => ((d.data() as HostelAsset).name ?? "").toLowerCase() === cur.assetName.toLowerCase() && !(d.data() as HostelAsset).roomId,
        );
        if (matched) {
          const a = withId<HostelAsset>(matched);
          const ev: HostelAssetEvent = {
            atMs: now,
            byUid: actor.uid,
            byName: actor.name,
            summary: `Added ${cur.quantity} from approved request`,
          };
          tx.update(matched.ref, {
            totalCount: a.totalCount + cur.quantity,
            updatedAtMs: now,
            history: [...(a.history ?? []), ev].slice(-30),
          });
        } else {
          const newAssetRef = hostelCol(db, locationId, "hostelAssets").doc();
          const ev: HostelAssetEvent = {
            atMs: now,
            byUid: actor.uid,
            byName: actor.name,
            summary: `Added ${cur.quantity} from approved request`,
          };
          tx.set(newAssetRef, {
            blockId: cur.blockId,
            name: cur.assetName,
            totalCount: cur.quantity,
            damagedCount: 0,
            createdByUid: actor.uid,
            createdByName: actor.name,
            createdAtMs: now,
            updatedAtMs: now,
            history: [ev],
          });
        }
      }

      const patch = {
        status: "FULFILLED" as const,
        fulfilledAtMs: now,
        fulfilledByName: actor.name,
      };
      tx.update(ref, patch);
      return { ...cur, ...patch };
    });
  }

  throw new HostelRefused("BAD_INPUT", "Invalid action.", 400);
}
