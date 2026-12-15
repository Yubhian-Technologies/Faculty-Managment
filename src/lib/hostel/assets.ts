import type { Firestore } from "firebase-admin/firestore";
import type { HostelAsset, HostelAssetEvent, HostelAssetRequest, HostelBlock, HostelRoom } from "@/types/hostel";
import { HostelRefused, canWorkOnBlock, cleanAssetInput, cleanAssetRequestInput } from "./rules";
import { hostelCol, listBlocks, type HostelActor } from "./server";

const NOT_FOUND = (what: string) => new HostelRefused("NOT_FOUND", `${what} not found.`, 404);
const WARDEN_ONLY = () => new HostelRefused("NO_ACCESS", "Only the assigned Warden can maintain block assets.", 403);
const NO_BLOCK_ACCESS = () => new HostelRefused("NO_ACCESS", "You can only work on blocks assigned to you.", 403);
const HEAD_ONLY = () => new HostelRefused("NO_ACCESS", "Only Deputy Chief Warden or Administration can approve or reject asset requests.", 403);

const isUpperAuthority = (role: string) => role === "ADMINISTRATION" || role === "DEPUTY_CHIEF_WARDEN" || role === "SUPER_ADMIN";
const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

async function requireWardenBlock(db: Firestore, locationId: string, actor: HostelActor, blockId: string): Promise<HostelBlock> {
  if (actor.role !== "WARDEN") throw WARDEN_ONLY();
  const snap = await hostelCol(db, locationId, "hostelBlocks").doc(blockId).get();
  if (!snap.exists) throw NOT_FOUND("Block");
  const block = withId<HostelBlock>(snap);
  if (!canWorkOnBlock(actor, block)) throw NO_BLOCK_ACCESS();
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

export async function createAsset(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelAsset> {
  const clean = cleanAssetInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  await requireWardenBlock(db, locationId, actor, clean.value.blockId);

  let roomNo = "";
  if (clean.value.roomId) {
    const rSnap = await hostelCol(db, locationId, "hostelRooms").doc(clean.value.roomId).get();
    if (!rSnap.exists) throw NOT_FOUND("Room");
    const r = rSnap.data() as HostelRoom;
    if (r.blockId !== clean.value.blockId) throw new HostelRefused("BAD_INPUT", "Selected room does not belong to this block.", 400);
    roomNo = r.roomNo;
  }

  const existing = await hostelCol(db, locationId, "hostelAssets").where("blockId", "==", clean.value.blockId).get();
  const dup = existing.docs.find((d) => {
    const a = d.data() as HostelAsset;
    return a.name.toLowerCase() === clean.value.name.toLowerCase() && (a.roomId ?? "") === clean.value.roomId;
  });
  if (dup) {
    throw new HostelRefused("DUPLICATE", `${clean.value.name}${roomNo ? ` in room ${roomNo}` : " for this block"} already exists. Update its count instead.`);
  }

  const ref = hostelCol(db, locationId, "hostelAssets").doc();
  const ev: HostelAssetEvent = {
    atMs: now,
    byUid: actor.uid,
    byName: actor.name,
    summary: `Added ${clean.value.totalCount} (${clean.value.damagedCount} damaged)`,
  };
  const asset: Omit<HostelAsset, "id"> = {
    blockId: clean.value.blockId,
    ...(clean.value.roomId ? { roomId: clean.value.roomId, roomNo } : {}),
    name: clean.value.name,
    totalCount: clean.value.totalCount,
    damagedCount: clean.value.damagedCount,
    ...(clean.value.notes ? { notes: clean.value.notes } : {}),
    createdByUid: actor.uid,
    createdByName: actor.name,
    createdAtMs: now,
    updatedAtMs: now,
    history: [ev],
  };
  await ref.set(asset);
  return { ...asset, id: ref.id };
}

export async function updateAsset(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelAsset> {
  if (actor.role !== "WARDEN") throw WARDEN_ONLY();
  const ref = hostelCol(db, locationId, "hostelAssets").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Asset");
  const cur = withId<HostelAsset>(snap);
  await requireWardenBlock(db, locationId, actor, cur.blockId);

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

export async function createAssetRequest(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelAssetRequest> {
  const clean = cleanAssetRequestInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  await requireWardenBlock(db, locationId, actor, clean.value.blockId);

  let assetName = clean.value.assetName;
  if (clean.value.assetId) {
    const aSnap = await hostelCol(db, locationId, "hostelAssets").doc(clean.value.assetId).get();
    if (!aSnap.exists) throw NOT_FOUND("Asset");
    const a = aSnap.data() as HostelAsset;
    if (a.blockId !== clean.value.blockId) throw new HostelRefused("BAD_INPUT", "Asset does not belong to this block.", 400);
    assetName = a.roomNo ? `${a.name} (${a.roomNo})` : a.name;
  }

  const ref = hostelCol(db, locationId, "hostelAssetRequests").doc();
  const reqDoc: Omit<HostelAssetRequest, "id"> = {
    blockId: clean.value.blockId,
    ...(clean.value.assetId ? { assetId: clean.value.assetId } : {}),
    assetName,
    requestType: clean.value.requestType,
    quantity: clean.value.quantity,
    reason: clean.value.reason,
    status: "PENDING",
    requestedByUid: actor.uid,
    requestedByName: actor.name,
    requestedAtMs: now,
  };
  await ref.set(reqDoc);
  return { ...reqDoc, id: ref.id };
}

export async function decideAssetRequest(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  requestId: string,
  input: { action: "APPROVE" | "REJECT" | "FULFILL"; reviewNote?: string },
  now: number,
): Promise<HostelAssetRequest> {
  const ref = hostelCol(db, locationId, "hostelAssetRequests").doc(requestId);
  const note = String(input.reviewNote ?? "").trim().replace(/\s+/g, " ").slice(0, 250);

  if (input.action === "APPROVE" || input.action === "REJECT") {
    if (!isUpperAuthority(actor.role)) throw HEAD_ONLY();
    return db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) throw NOT_FOUND("Asset request");
      const cur = withId<HostelAssetRequest>(snap);
      if (cur.status !== "PENDING") {
        throw new HostelRefused("CONFLICT", `This request has already been ${cur.status.toLowerCase()}.`, 409);
      }
      const status = input.action === "APPROVE" ? "APPROVED" : "REJECTED";
      const patch = {
        status,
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
      } else if (!isUpperAuthority(actor.role)) {
        throw HEAD_ONLY();
      }
      if (cur.status !== "APPROVED") {
        throw new HostelRefused("CONFLICT", "Only approved requests can be marked as fulfilled.", 409);
      }

      if (cur.assetId) {
        const assetRef = hostelCol(db, locationId, "hostelAssets").doc(cur.assetId);
        const aSnap = await tx.get(assetRef);
        if (aSnap.exists) {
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
        }
      } else if (cur.requestType === "NEW_REQUIREMENT") {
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
