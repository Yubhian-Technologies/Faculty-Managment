"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { PageHeader } from "@/components/shared/PageHeader";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { SONGS_QUERY, fetchSongs, removeSong, saveSong } from "@/components/songs/api";
import { SongList } from "@/components/songs/SongList";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { searchSongs, type EventSong } from "@/lib/songs/types";

const FIELDS = [["title", "Song Title"], ["album", "Film / Album"], ["artist", "Singer"], ["language", "Language"], ["link", "Link"]] as const;
type Draft = Record<(typeof FIELDS)[number][0], string>;
const BLANK: Draft = { title: "", album: "", artist: "", language: "", link: "" };

// Radio Vishnu's song list: the songs people add to their events. Changes are refused by the server for anyone else.
export default function SongListPage() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: SONGS_QUERY, queryFn: fetchSongs });
  const [draft, setDraft] = useState<Draft>(BLANK);
  const [editing, setEditing] = useState<string | undefined>();
  const [removing, setRemoving] = useState<EventSong | null>(null);
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const canManage = !!list.data?.canManage;
  const shown = searchSongs(list.data?.songs ?? [], q);

  const reset = () => { setDraft(BLANK); setEditing(undefined); };
  const run = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      toast({ variant: "success", title: done });
      await qc.invalidateQueries({ queryKey: SONGS_QUERY });
      return true;
    } catch (err) {
      toast({ variant: "destructive", title: (err as Error).message });
      return false;
    } finally {
      setBusy(false);
    }
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await run(() => saveSong(draft, editing), editing ? "Song saved." : "Song added.")) reset();
  };

  return (
    <div className="space-y-5">
      <PageHeader title="Song List" description="Songs that can be added to events." />
      {list.isError && <p className="text-sm text-destructive">{(list.error as Error).message}</p>}
      {canManage && (
        <Card>
          <CardContent className="p-4">
            <form onSubmit={(e) => void submit(e)} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {FIELDS.map(([key, label]) => (
                <div key={key} className="space-y-1">
                  <Label htmlFor={`song-${key}`}>{label}</Label>
                  <Input id={`song-${key}`} value={draft[key]} required={key === "title"} placeholder={key === "link" ? "https://" : undefined} onChange={(e) => setDraft((d) => ({ ...d, [key]: e.target.value }))} />
                </div>
              ))}
              <div className="flex items-end gap-2">
                <Button type="submit" disabled={busy}>{!editing && <Plus className="mr-1 size-4" />}{editing ? "Save Song" : "Add Song"}</Button>
                {editing && <Button type="button" variant="ghost" onClick={reset}>Cancel</Button>}
              </div>
            </form>
          </CardContent>
        </Card>
      )}
      {list.isLoading ? <div className="h-40 animate-pulse rounded-lg bg-muted" /> : (
        <>
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by song, film, singer or language" aria-label="Search songs" className="sm:max-w-md" />
          {shown.length === 0 ? <p className="rounded-lg border bg-card px-4 py-8 text-center text-sm text-muted-foreground">{q ? "No song matches." : "No songs yet."}</p> : (
            <SongList songs={shown} action={canManage ? (s) => (
              <span className="flex shrink-0">
                <Button variant="ghost" size="icon" className="size-8" aria-label={`Edit ${s.title}`} onClick={() => { setEditing(s.id); setDraft({ title: s.title, album: s.album ?? "", artist: s.artist ?? "", language: s.language ?? "", link: s.link ?? "" }); window.scrollTo({ top: 0, behavior: "smooth" }); }}><Pencil className="size-4" /></Button>
                <Button variant="ghost" size="icon" className="size-8 text-destructive" aria-label={`Remove ${s.title}`} onClick={() => setRemoving(s)}><Trash2 className="size-4" /></Button>
              </span>
            ) : undefined} />
          )}
        </>
      )}
      <ConfirmDialog
        open={!!removing} onOpenChange={(o) => { if (!o) setRemoving(null); }}
        title="Remove Song" description={`Remove "${removing?.title}" from the list? Events that already have it keep it.`}
        confirmLabel="Remove" variant="destructive" loading={busy}
        onConfirm={() => { const s = removing; if (s) void run(() => removeSong(s.id), "Song removed.").then(() => { setRemoving(null); if (editing === s.id) reset(); }); }}
      />
    </div>
  );
}
