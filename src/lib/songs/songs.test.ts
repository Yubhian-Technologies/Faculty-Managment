import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFirestore, asFirestore } from "@/test-support/fakeFirestore";

vi.mock("@/lib/notify", () => ({ notify: async () => {}, batchNotify: async () => {}, notifyRole: async () => {}, getDepartmentHeadUids: async () => [] }));

import { updateUnit, type Actor } from "@/lib/functionalUnits/server";
import { cellEventInputSchema } from "@/lib/cells/rules";
import { clearSongDeskCache, keepsSongList } from "./desk";
import { songInputSchema } from "./rules";
import { listSongs, removeSong, saveSong, songsForEvent } from "./server";
import { searchSongs } from "./types";

let db: FirebaseFirestore.Firestore;
let fake: FakeFirestore;

const staff = (uid: string): Actor => ({ kind: "STAFF", uid, name: uid, collegeId: "c1", locationId: "l1", roles: ["PANEL_MEMBER"] });
const admin: Actor = { kind: "ADMIN", uid: "adm", name: "Admin", locationId: "l1" };
const unit = (extra: Record<string, unknown>) => ({ locationId: "l1", parentId: null, active: true, head: null, version: 1, code: "X", name: "Unit", ...extra });

beforeEach(async () => {
  clearSongDeskCache();
  fake = new FakeFirestore();
  db = asFirestore(fake);
  await db.doc("locations/l1/functionalUnits/radio").set(unit({ name: "Radio Vishnu", code: "RV", songDesk: true, head: { uid: "rj", collegeId: "c1" } }));
  await db.doc("locations/l1/functionalUnits/hub").set(unit({ name: "Admission Hub", code: "AH" }));
  await db.doc("colleges/c1/functionalUnitOf/member").set({ active: { unitId: "radio", parentId: null, role: "MEMBER" } });
  await db.doc("colleges/c1/functionalUnitOf/sub").set({ active: { unitId: "radio-sub", parentId: "radio", role: "HEAD" } });
  await db.doc("colleges/c1/functionalUnitOf/other").set({ active: { unitId: "hub", parentId: null, role: "MEMBER" } });
});

describe("who keeps the song list", () => {
  it("the unit's head, its members and its sub-units' people; nobody else", async () => {
    for (const uid of ["rj", "member", "sub"]) expect(await keepsSongList(db, staff(uid))).toBe(true);
    for (const uid of ["other", "faculty"]) expect(await keepsSongList(db, staff(uid))).toBe(false);
    expect(await keepsSongList(db, admin)).toBe(false);
  });
  it("only the song desk adds, changes and removes; every staff login reads", async () => {
    const song = await saveSong(db, staff("rj"), { title: " Vaathi Coming ", album: "Master" });
    await expect(saveSong(db, staff("faculty"), { title: "Other" })).rejects.toMatchObject({ status: 403 });
    await expect(removeSong(db, staff("other"), song.id)).rejects.toMatchObject({ status: 403 });
    expect(await listSongs(db, staff("faculty"))).toMatchObject({ canManage: false, songs: [{ title: "Vaathi Coming", album: "Master" }] });
    await removeSong(db, staff("member"), song.id);
    expect((await listSongs(db, staff("rj"))).songs).toEqual([]);
  });
  it("lists a song once, and an edit keeps its place", async () => {
    const song = await saveSong(db, staff("rj"), { title: "Naatu Naatu", album: "RRR" });
    await expect(saveSong(db, staff("rj"), { title: "naatu  naatu", album: "rrr" })).rejects.toMatchObject({ status: 409 });
    await expect(saveSong(db, staff("rj"), { title: "Naatu Naatu", album: "RRR", language: "Telugu" }, song.id)).resolves.toMatchObject({ id: song.id, language: "Telugu" });
    await expect(saveSong(db, staff("rj"), { title: "X" }, "missing")).rejects.toMatchObject({ status: 404 });
  });
  it("only the Administration chooses the song desk, one per campus", async () => {
    await expect(updateUnit(db, staff("rj"), "radio", { songDesk: false })).rejects.toMatchObject({ status: 403 });
    await expect(updateUnit(db, admin, "hub", { songDesk: true })).rejects.toMatchObject({ code: "SONG_DESK_TAKEN" });
    await updateUnit(db, admin, "radio", { songDesk: false });
    await expect(updateUnit(db, admin, "hub", { songDesk: true })).resolves.toMatchObject({ songDesk: true });
  });
});

describe("songs of an event", () => {
  it("copies the chosen songs in order, and says when one is gone", async () => {
    const a = await saveSong(db, staff("rj"), { title: "A", link: "https://youtu.be/abc" });
    const b = await saveSong(db, staff("rj"), { title: "B" });
    const copied = await songsForEvent(db, "l1", [b.id, a.id, b.id]);
    expect(copied).toEqual([{ id: b.id, title: "B" }, { id: a.id, title: "A", link: "https://youtu.be/abc" }]);
    await removeSong(db, staff("rj"), a.id);
    expect(await songsForEvent(db, "l1", [a.id])).toBeNull();
    expect(await songsForEvent(db, "l1", [])).toEqual([]);
  });
  it("takes only a web link, and at most 50 songs on an event", () => {
    expect(songInputSchema.safeParse({ title: "A", link: "javascript:alert(1)" }).success).toBe(false);
    expect(songInputSchema.safeParse({ title: " " }).success).toBe(false);
    const ids = cellEventInputSchema.shape.songIds;
    expect(ids.safeParse(Array.from({ length: 51 }, (_, i) => `s${i}`)).success).toBe(false);
    expect(ids.safeParse(undefined).success).toBe(true);
    expect(searchSongs([{ id: "1", title: "A", artist: "Anirudh" }], "anir")).toHaveLength(1);
  });
});
