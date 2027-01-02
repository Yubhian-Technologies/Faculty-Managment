import { fuApi } from "@/components/functionalUnits/client";
import type { SongInput } from "@/lib/songs/rules";
import type { Song } from "@/lib/songs/types";

export const SONGS_QUERY = ["songs"];
export const fetchSongs = () => fuApi<{ songs: Song[]; canManage: boolean }>("/api/college/songs");
export const saveSong = (body: Partial<SongInput>, id?: string) => fuApi<{ song: Song }>(id ? `/api/college/songs/${id}` : "/api/college/songs", id ? "PATCH" : "POST", body);
export const removeSong = (id: string) => fuApi<{ ok: true }>(`/api/college/songs/${id}`, "DELETE");
