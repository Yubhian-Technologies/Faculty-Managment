"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { api, toIstLocalInput } from "@/lib/theatre/client";
import type { TheatreShow } from "@/types/theatre";

// Create / edit a show. Audience, time and the seat grid lock once seats are booked (the server refuses a change).
export function ShowForm({ show, onSaved }: { show?: TheatreShow; onSaved?: () => void }) {
  const router = useRouter();
  const locked = (show?.bookedCount ?? 0) > 0;
  const [movieName, setMovieName] = useState(show?.movieName ?? "");
  const [posterUrl, setPosterUrl] = useState(show?.posterUrl ?? "");
  const [audience, setAudience] = useState<"BOYS" | "GIRLS">(show?.audience ?? "BOYS");
  const [startsAt, setStartsAt] = useState(show ? toIstLocalInput(show.startsAtMs) : "");
  const [endsAt, setEndsAt] = useState(show ? toIstLocalInput(show.endsAtMs) : "");
  const [rows, setRows] = useState(String(show?.rows ?? 10));
  const [seatsPerRow, setSeatsPerRow] = useState(String(show?.seatsPerRow ?? 12));
  const [blocked, setBlocked] = useState((show?.blockedSeats ?? []).join(", "));
  const [max, setMax] = useState(String(show?.maxSeatsPerStudent ?? 1));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);

  async function upload(file: File) {
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append("file", file);
      const res = await fetch("/api/upload/theatre-poster", { method: "POST", body: fd });
      const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
      if (!res.ok || !json.url) throw new Error(json.error ?? "Unable to upload the poster.");
      setPosterUrl(json.url);
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setUploading(false);
    }
  }

  async function save() {
    setBusy(true);
    try {
      const body = {
        movieName, posterUrl, audience, startsAt, endsAt,
        rows: Number(rows), seatsPerRow: Number(seatsPerRow), maxSeatsPerStudent: Number(max),
        blockedSeats: blocked.split(/[\s,]+/).map((s) => s.trim().toUpperCase()).filter(Boolean),
      };
      if (show) {
        await api(`/api/college/theatre/shows/${show.id}`, "PATCH", body);
        toast({ title: "Show saved." });
        onSaved?.();
      } else {
        const r = await api<{ id: string }>("/api/college/theatre/shows", "POST", body);
        toast({ title: "Show created. Open it for booking when you are ready." });
        router.push(`/theatre-admin/shows/${r.id}`);
      }
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-1.5 md:col-span-2">
        <Label htmlFor="movie">Movie Name</Label>
        <Input id="movie" value={movieName} onChange={(e) => setMovieName(e.target.value)} maxLength={120} />
      </div>
      <div className="space-y-1.5 md:col-span-2">
        <Label htmlFor="poster">Movie Poster</Label>
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {posterUrl && <img src={posterUrl} alt="Poster" className="h-24 w-16 rounded object-cover" />}
          <Input id="poster" type="file" accept="image/png,image/jpeg" disabled={uploading} onChange={(e) => e.target.files?.[0] && upload(e.target.files[0])} />
        </div>
        <p className="text-xs text-muted-foreground">PNG or JPEG, 2 MB or smaller. Students see it on the show card.</p>
      </div>
      <div className="space-y-1.5">
        <Label>Show Is For</Label>
        <div className="flex gap-2">
          {(["BOYS", "GIRLS"] as const).map((a) => (
            <Button key={a} type="button" variant={audience === a ? "default" : "outline"} disabled={locked} onClick={() => setAudience(a)}>
              {a === "BOYS" ? "Boys Only" : "Girls Only"}
            </Button>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="max">Seats Per Student</Label>
        <Input id="max" type="number" min={1} max={6} value={max} onChange={(e) => setMax(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="start">Starts (IST)</Label>
        <Input id="start" type="datetime-local" value={startsAt} disabled={locked} onChange={(e) => setStartsAt(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="end">Ends (IST)</Label>
        <Input id="end" type="datetime-local" value={endsAt} disabled={locked} onChange={(e) => setEndsAt(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="rows">Rows (A, B, C ...)</Label>
        <Input id="rows" type="number" min={1} max={26} value={rows} disabled={locked} onChange={(e) => setRows(e.target.value)} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="spr">Seats Per Row</Label>
        <Input id="spr" type="number" min={1} max={40} value={seatsPerRow} disabled={locked} onChange={(e) => setSeatsPerRow(e.target.value)} />
      </div>
      <div className="space-y-1.5 md:col-span-2">
        <Label htmlFor="blocked">Blocked Seats (optional)</Label>
        <Input id="blocked" placeholder="A1, A2, J12" value={blocked} disabled={locked} onChange={(e) => setBlocked(e.target.value)} />
      </div>
      {locked && <p className="text-xs text-muted-foreground md:col-span-2">Seats are already booked. Only the movie name, poster and seats per student can change.</p>}
      <div className="md:col-span-2">
        <Button onClick={save} disabled={busy || uploading}>{show ? "Save Changes" : "Create Show"}</Button>
      </div>
    </div>
  );
}
