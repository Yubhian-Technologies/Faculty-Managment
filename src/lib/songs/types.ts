// The campus song list (Radio Vishnu): the unit marked "keeps the song list" adds the songs; whoever raises a forum event
// picks from it. Picking from this list is the approval, so there is no accept / reject step.

export const MAX_EVENT_SONGS = 50;

/** A song as an event keeps it: a copy, so editing or removing the list's song never changes a submitted event. */
export interface EventSong { id: string; title: string; album?: string; artist?: string; language?: string; link?: string }

export interface Song extends EventSong {
  /** Title + album, lower-cased: the same song is added once. */
  key: string;
  addedByUid: string;
  addedByName: string;
  updatedAt: string; // ISO
}

/** "Film · Singer · Language" under a song's title. */
export const songLine = (s: EventSong) => [s.album, s.artist, s.language].filter(Boolean).join(" · ");

/** Title, film / album, singer or language contains what was typed. */
export function searchSongs<T extends EventSong>(songs: readonly T[], q: string): T[] {
  const needle = q.trim().toLowerCase();
  return needle ? songs.filter((s) => [s.title, s.album, s.artist, s.language].some((x) => x?.toLowerCase().includes(needle))) : [...songs];
}
