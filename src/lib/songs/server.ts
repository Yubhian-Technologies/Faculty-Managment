import type { Firestore } from "firebase-admin/firestore";
import { writeAuditLogSafe } from "@/lib/audit/safeAuditLog";
import { UnitError } from "@/lib/functionalUnits/rules";
import type { Actor } from "@/lib/functionalUnits/server";
import { keepsSongList } from "./desk";
import { songInputSchema, songKey } from "./rules";
import type { EventSong, Song } from "./types";

export const songsCol = (db: Firestore, locationId: string) => db.collection("locations").doc(locationId).collection("songs");

const notFound = () => new UnitError("Song not found. It may have been deleted.", 404, "NOT_FOUND");

async function mustKeep(db: Firestore, actor: Actor) {
  if (actor.kind !== "STAFF" || !(await keepsSongList(db, actor))) throw new UnitError("Only the unit that keeps the song list changes it.", 403, "FORBIDDEN");
  return actor;
}

export async function listSongs(db: Firestore, actor: Actor): Promise<{ songs: Song[]; canManage: boolean }> {
  const [snap, canManage] = await Promise.all([songsCol(db, actor.locationId).get(), keepsSongList(db, actor)]);
  const songs = snap.docs.map((d) => ({ ...(d.data() as Song), id: d.id })).sort((a, b) => a.title.localeCompare(b.title));
  return { songs, canManage };
}

/** Adds a song, or changes the song `id`. The same title + film / album is listed once. */
export async function saveSong(db: Firestore, actor: Actor, raw: unknown, id?: string): Promise<Song> {
  const staff = await mustKeep(db, actor);
  const parsed = songInputSchema.safeParse(raw);
  if (!parsed.success) throw new UnitError(parsed.error.issues[0]?.message ?? "Enter the song title.");
  const col = songsCol(db, staff.locationId);
  const ref = id ? col.doc(id) : col.doc();
  const key = songKey(parsed.data);
  const song = await db.runTransaction(async (tx) => {
    const old = id ? await tx.get(ref) : null;
    if (old && !old.exists) throw notFound();
    const same = await tx.get(col.where("key", "==", key));
    if (same.docs.some((d) => d.id !== ref.id)) throw new UnitError("This song is already in the list.", 409, "DUPLICATE");
    const next: Song = JSON.parse(JSON.stringify({
      ...parsed.data, id: ref.id, key,
      addedByUid: (old?.data() as Song | undefined)?.addedByUid ?? staff.uid,
      addedByName: (old?.data() as Song | undefined)?.addedByName ?? staff.name,
      updatedAt: new Date().toISOString(),
    }));
    tx.set(ref, next);
    return next;
  });
  await writeAuditLogSafe(db, staff.collegeId, { action: "SONG_SAVED", performedBy: staff.uid, performedByName: staff.name, targetId: song.id, details: { title: song.title, added: !id } });
  return song;
}

export async function removeSong(db: Firestore, actor: Actor, id: string): Promise<void> {
  const staff = await mustKeep(db, actor);
  const ref = songsCol(db, staff.locationId).doc(id);
  const old = (await ref.get()).data() as Song | undefined;
  if (!old) throw notFound();
  await ref.delete();
  await writeAuditLogSafe(db, staff.collegeId, { action: "SONG_REMOVED", performedBy: staff.uid, performedByName: staff.name, targetId: id, details: { title: old.title } });
}

/** The chosen songs as the list has them now, in the order chosen. Null = one of them is no longer listed. */
export async function songsForEvent(db: Firestore, locationId: string, ids: readonly string[]): Promise<EventSong[] | null> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const docs = await db.getAll(...unique.map((id) => songsCol(db, locationId).doc(id)));
  if (docs.some((d) => !d.exists)) return null;
  return docs.map((d) => {
    const { title, album, artist, language, link } = d.data() as Song;
    return JSON.parse(JSON.stringify({ id: d.id, title, album, artist, language, link })) as EventSong;
  });
}
