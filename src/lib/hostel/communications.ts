import type { Firestore } from "firebase-admin/firestore";
import type { HostelNotice, HostelRule } from "@/types/hostel";
import { HostelRefused, canWorkOnBlock, cleanNoticeInput, cleanRuleInput } from "./rules";
import { notifyStudentsInBlocks } from "./notifyHostel";
import { hostelCol, listBlocks, type HostelActor } from "./server";

const NOT_FOUND = (what: string) => new HostelRefused("NOT_FOUND", `${what} not found.`, 404);
const WRITER_ONLY = () => new HostelRefused("NO_ACCESS", "Only Wardens or the Deputy Chief Warden can post or update notices and rules.", 403);
const NO_BLOCK_ACCESS = () => new HostelRefused("NO_ACCESS", "You can only post or edit notices and rules for blocks assigned to you.", 403);
const withId = <T>(snap: { id: string; data: () => unknown }) => ({ ...(snap.data() as T), id: snap.id });

const canManageCommunications = (role: string) => role === "WARDEN" || role === "DEPUTY_CHIEF_WARDEN";

async function resolveAllowedBlocks(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
): Promise<{ blocks: Map<string, string>; allowedIds: Set<string> | null }> {
  const all = await listBlocks(db, locationId);
  const blocks = new Map(all.map((b) => [b.id, b.name]));
  const allowedIds = actor.role === "WARDEN"
    ? new Set(all.filter((b) => canWorkOnBlock(actor, b)).map((b) => b.id))
    : null;
  return { blocks, allowedIds };
}

// ─── Notices & Updates ────────────────────────────────────────────────────────

export async function listHostelNotices(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
): Promise<HostelNotice[]> {
  const [{ allowedIds }, snap] = await Promise.all([
    actor.role === "WARDEN" ? resolveAllowedBlocks(db, locationId, actor) : Promise.resolve({ allowedIds: null }),
    hostelCol(db, locationId, "hostelNotices").get(),
  ]);

  return snap.docs
    .map((d) => withId<HostelNotice>(d))
    .filter((n) => !allowedIds || n.blockIds.length === 0 || n.blockIds.some((id) => allowedIds.has(id)))
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.createdAtMs - a.createdAtMs);
}

export async function listStudentNotices(
  db: Firestore,
  locationId: string,
  blockId: string,
): Promise<HostelNotice[]> {
  const snap = await hostelCol(db, locationId, "hostelNotices").get();
  return snap.docs
    .map((d) => withId<HostelNotice>(d))
    .filter((n) => n.blockIds.length === 0 || (blockId !== "" && n.blockIds.includes(blockId)))
    .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.createdAtMs - a.createdAtMs);
}

export async function createHostelNotice(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelNotice> {
  if (!canManageCommunications(actor.role)) throw WRITER_ONLY();
  const clean = cleanNoticeInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  const { blocks, allowedIds } = await resolveAllowedBlocks(db, locationId, actor);
  if (actor.role === "WARDEN" && v.blockIds.length === 0) {
    throw new HostelRefused("BAD_INPUT", "Select at least one of your assigned blocks for this notice.", 400);
  }
  for (const id of v.blockIds) {
    if (!blocks.has(id)) throw NOT_FOUND("Block");
    if (allowedIds && !allowedIds.has(id)) throw NO_BLOCK_ACCESS();
  }
  const blockNames = v.blockIds.map((id) => blocks.get(id)!);

  const ref = hostelCol(db, locationId, "hostelNotices").doc();
  const notice: Omit<HostelNotice, "id"> = {
    title: v.title,
    message: v.message,
    blockIds: v.blockIds,
    blockNames,
    pinned: v.pinned,
    postedByUid: actor.uid,
    postedByName: actor.name,
    postedByRole: actor.role,
    createdAtMs: now,
    updatedAtMs: now,
  };
  await ref.set(notice);

  await notifyStudentsInBlocks(
    db,
    locationId,
    v.blockIds,
    "HOSTEL_NOTICE",
    `Hostel Notice: ${v.title}`,
    v.message.slice(0, 140),
    "/student/hostel-notices",
  );

  return { ...notice, id: ref.id };
}

export async function updateHostelNotice(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelNotice> {
  if (!canManageCommunications(actor.role)) throw WRITER_ONLY();
  const ref = hostelCol(db, locationId, "hostelNotices").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Notice");
  const cur = withId<HostelNotice>(snap);

  if (actor.role === "WARDEN" && cur.postedByUid !== actor.uid) {
    throw new HostelRefused("NO_ACCESS", "You can only update notices that you posted.", 403);
  }

  const clean = cleanNoticeInput({
    title: raw.title ?? cur.title,
    message: raw.message ?? cur.message,
    blockIds: raw.blockIds ?? cur.blockIds,
    pinned: raw.pinned ?? cur.pinned,
  });
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  const { blocks, allowedIds } = await resolveAllowedBlocks(db, locationId, actor);
  if (actor.role === "WARDEN" && v.blockIds.length === 0) {
    throw new HostelRefused("BAD_INPUT", "Select at least one of your assigned blocks for this notice.", 400);
  }
  for (const bid of v.blockIds) {
    if (!blocks.has(bid)) throw NOT_FOUND("Block");
    if (allowedIds && !allowedIds.has(bid)) throw NO_BLOCK_ACCESS();
  }

  const patch = {
    title: v.title,
    message: v.message,
    blockIds: v.blockIds,
    blockNames: v.blockIds.map((bid) => blocks.get(bid)!),
    pinned: v.pinned,
    updatedAtMs: now,
  };
  await ref.update(patch);
  return { ...cur, ...patch };
}

export async function deleteHostelNotice(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
): Promise<void> {
  if (!canManageCommunications(actor.role)) throw WRITER_ONLY();
  const ref = hostelCol(db, locationId, "hostelNotices").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Notice");
  const cur = withId<HostelNotice>(snap);
  if (actor.role === "WARDEN" && cur.postedByUid !== actor.uid) {
    throw new HostelRefused("NO_ACCESS", "You can only delete notices that you posted.", 403);
  }
  await ref.delete();
}

// ─── Rules & Guidelines ───────────────────────────────────────────────────────

export async function listHostelRules(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
): Promise<HostelRule[]> {
  const [{ allowedIds }, snap] = await Promise.all([
    actor.role === "WARDEN" ? resolveAllowedBlocks(db, locationId, actor) : Promise.resolve({ allowedIds: null }),
    hostelCol(db, locationId, "hostelRules").get(),
  ]);

  return snap.docs
    .map((d) => withId<HostelRule>(d))
    .filter((r) => !allowedIds || r.blockId === "" || allowedIds.has(r.blockId))
    .sort((a, b) => a.order - b.order || b.updatedAtMs - a.updatedAtMs);
}

export async function listStudentRules(
  db: Firestore,
  locationId: string,
  blockId: string,
): Promise<HostelRule[]> {
  const snap = await hostelCol(db, locationId, "hostelRules").get();
  return snap.docs
    .map((d) => withId<HostelRule>(d))
    .filter((r) => r.active !== false && (r.blockId === "" || (blockId !== "" && r.blockId === blockId)))
    .sort((a, b) => a.order - b.order || b.updatedAtMs - a.updatedAtMs);
}

export async function createHostelRule(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelRule> {
  if (!canManageCommunications(actor.role)) throw WRITER_ONLY();
  const clean = cleanRuleInput(raw);
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  const { blocks, allowedIds } = await resolveAllowedBlocks(db, locationId, actor);
  if (actor.role === "WARDEN" && !v.blockId) {
    throw new HostelRefused("BAD_INPUT", "Select one of your assigned blocks for this rule.", 400);
  }
  let blockName = "All Hostel Blocks";
  if (v.blockId) {
    if (!blocks.has(v.blockId)) throw NOT_FOUND("Block");
    if (allowedIds && !allowedIds.has(v.blockId)) throw NO_BLOCK_ACCESS();
    blockName = blocks.get(v.blockId)!;
  }

  const ref = hostelCol(db, locationId, "hostelRules").doc();
  const rule: Omit<HostelRule, "id"> = {
    title: v.title,
    description: v.description,
    category: v.category,
    blockId: v.blockId,
    blockName,
    order: v.order,
    active: v.active,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedByRole: actor.role,
    createdAtMs: now,
    updatedAtMs: now,
  };
  await ref.set(rule);
  return { ...rule, id: ref.id };
}

export async function updateHostelRule(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
  raw: Record<string, unknown>,
  now: number,
): Promise<HostelRule> {
  if (!canManageCommunications(actor.role)) throw WRITER_ONLY();
  const ref = hostelCol(db, locationId, "hostelRules").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Rule");
  const cur = withId<HostelRule>(snap);

  const { blocks, allowedIds } = await resolveAllowedBlocks(db, locationId, actor);
  if (actor.role === "WARDEN" && (!cur.blockId || (allowedIds && !allowedIds.has(cur.blockId)))) {
    throw NO_BLOCK_ACCESS();
  }

  const clean = cleanRuleInput({
    title: raw.title ?? cur.title,
    description: raw.description ?? cur.description,
    category: raw.category ?? cur.category,
    blockId: raw.blockId ?? cur.blockId,
    order: raw.order ?? cur.order,
    active: raw.active ?? cur.active,
  });
  if (!clean.ok) throw new HostelRefused("BAD_INPUT", clean.error, 400);
  const v = clean.value;

  if (actor.role === "WARDEN" && !v.blockId) {
    throw new HostelRefused("BAD_INPUT", "Select one of your assigned blocks for this rule.", 400);
  }
  let blockName = "All Hostel Blocks";
  if (v.blockId) {
    if (!blocks.has(v.blockId)) throw NOT_FOUND("Block");
    if (allowedIds && !allowedIds.has(v.blockId)) throw NO_BLOCK_ACCESS();
    blockName = blocks.get(v.blockId)!;
  }

  const patch = {
    title: v.title,
    description: v.description,
    category: v.category,
    blockId: v.blockId,
    blockName,
    order: v.order,
    active: v.active,
    updatedByUid: actor.uid,
    updatedByName: actor.name,
    updatedByRole: actor.role,
    updatedAtMs: now,
  };
  await ref.update(patch);
  return { ...cur, ...patch };
}

export async function deleteHostelRule(
  db: Firestore,
  locationId: string,
  actor: HostelActor,
  id: string,
): Promise<void> {
  if (!canManageCommunications(actor.role)) throw WRITER_ONLY();
  const ref = hostelCol(db, locationId, "hostelRules").doc(id);
  const snap = await ref.get();
  if (!snap.exists) throw NOT_FOUND("Rule");
  const cur = withId<HostelRule>(snap);
  const { allowedIds } = await resolveAllowedBlocks(db, locationId, actor);
  if (actor.role === "WARDEN" && (!cur.blockId || (allowedIds && !allowedIds.has(cur.blockId)))) {
    throw NO_BLOCK_ACCESS();
  }
  await ref.delete();
}
