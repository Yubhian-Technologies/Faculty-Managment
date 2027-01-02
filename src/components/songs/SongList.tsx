import { ExternalLink } from "lucide-react";
import { songLine, type EventSong } from "@/lib/songs/types";

/** Songs in one bordered list; `action` puts a button beside each. */
export function SongList({ songs, action }: { songs: readonly EventSong[]; action?: (song: EventSong) => React.ReactNode }) {
  return (
    <ul className="divide-y rounded-lg border bg-card">
      {songs.map((s) => (
        <li key={s.id} className="flex items-center gap-3 px-3 py-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{s.title}</p>
            {songLine(s) && <p className="truncate text-xs text-muted-foreground">{songLine(s)}</p>}
          </div>
          {s.link && (
            <a href={s.link} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs text-primary hover:underline">
              <ExternalLink className="size-3.5" />Listen
            </a>
          )}
          {action?.(s)}
        </li>
      ))}
    </ul>
  );
}
