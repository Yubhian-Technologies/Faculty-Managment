"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MAX_EVENT_SONGS, searchSongs } from "@/lib/songs/types";
import { SONGS_QUERY, fetchSongs } from "./api";
import { SongList } from "./SongList";

// The Songs tab of the event form: search the campus song list and click Add beside each song.
export function SongPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState("");
  const list = useQuery({ queryKey: SONGS_QUERY, queryFn: fetchSongs, staleTime: 60_000 });
  if (list.isLoading) return <div className="h-40 animate-pulse rounded-lg bg-muted" />;
  if (list.isError) return <p className="text-sm text-destructive">{(list.error as Error).message}</p>;
  const all = list.data?.songs ?? [];
  if (all.length === 0) return <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">No songs are listed yet. Ask Radio Vishnu to add them.</p>;

  const chosen = value.flatMap((id) => all.find((s) => s.id === id) ?? []);
  const shown = searchSongs(all, q);
  const remove = (id: string) => onChange(value.filter((x) => x !== id));
  return (
    <div className="space-y-4">
      {chosen.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-medium">Added ({chosen.length})</p>
          <SongList songs={chosen} action={(s) => <Button type="button" variant="ghost" size="icon" className="size-8 shrink-0 text-muted-foreground" aria-label={`Remove ${s.title}`} onClick={() => remove(s.id)}><X className="size-4" /></Button>} />
        </div>
      )}
      <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by song, film, singer or language" aria-label="Search songs" />
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">No song matches. Ask Radio Vishnu to add it.</p> : (
        <div className="max-h-96 overflow-y-auto">
          <SongList songs={shown.slice(0, 100)} action={(s) => value.includes(s.id)
            ? <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => remove(s.id)}><Check className="mr-1 size-4" />Added</Button>
            : <Button type="button" size="sm" className="shrink-0" disabled={value.length >= MAX_EVENT_SONGS} onClick={() => onChange([...value, s.id])}><Plus className="mr-1 size-4" />Add</Button>} />
          {shown.length > 100 && <p className="pt-2 text-xs text-muted-foreground">Showing 100 of {shown.length}. Search to narrow the list.</p>}
        </div>
      )}
    </div>
  );
}
