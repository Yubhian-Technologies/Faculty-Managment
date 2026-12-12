"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "@/hooks/useToast";
import { ImageCropDialog } from "@/components/theatre/ImageCropDialog";
import { api, toIstLocalInput } from "@/lib/theatre/client";
import { DEFAULT_THEATRE, noSuchSeatMessage, parseIstLocal, parseSeatList, rowSeatCounts, unknownSeats } from "@/lib/theatre/rules";
import type { TheatreShow } from "@/types/theatre";

const MAX_BEFORE_MIN = 48 * 60;

/** The current IST time as "YYYY-MM-DDTHH:mm", read when it is called (at Save), not when the form was opened. */
const istNow = () => toIstLocalInput(Date.now());

/** "2026-12-31" -> "2027-01-01" */
function nextDay(d: string): string {
  const t = new Date(`${d}T00:00:00Z`);
  t.setUTCDate(t.getUTCDate() + 1);
  return t.toISOString().slice(0, 10);
}

// Create / edit a show. Audience, time and the seat grid lock once seats are booked (the server refuses a change).
export function ShowForm({ show, onSaved }: { show?: TheatreShow; onSaved?: () => void }) {
  const router = useRouter();
  const locked = (show?.bookedCount ?? 0) > 0;
  const [movieName, setMovieName] = useState(show?.movieName ?? "");
  const [posterUrl, setPosterUrl] = useState(show?.posterUrl ?? "");
  const [audience, setAudience] = useState<"BOYS" | "GIRLS">(show?.audience ?? "BOYS");
  const initialStart = show ? toIstLocalInput(show.startsAtMs) : "";
  const initialEnd = show ? toIstLocalInput(show.endsAtMs) : "";
  // One date for the show, then a start time and an end time. An end time that is not after the start time
  // means the show runs past midnight and ends the next day.
  const [date, setDate] = useState(initialStart.slice(0, 10));
  const [startTime, setStartTime] = useState(initialStart.slice(11, 16));
  const [endTime, setEndTime] = useState(initialEnd.slice(11, 16));
  // Today in IST. Past days cannot be picked; an old show being edited keeps its own date selectable.
  const [today] = useState(() => toIstLocalInput(Date.now()).slice(0, 10));
  const minStart = initialStart && initialStart.slice(0, 10) < today ? initialStart.slice(0, 10) : today;
  const overnight = !!startTime && !!endTime && endTime <= startTime;
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  const durationMin = startTime && endTime ? (toMin(endTime) - toMin(startTime) + 1440) % 1440 : 0;
  const tooLong = durationMin > 8 * 60;
  const startsAt = date && startTime ? `${date}T${startTime}` : "";
  const endsAt = date && endTime && startTime ? `${overnight ? nextDay(date) : date}T${endTime}` : "";
  // Entry and cancellation are set as hours and minutes BEFORE the show starts (e.g. 1 hr 45 min).
  const splitBefore = (ms?: number) => {
    if (!show || !ms || ms > show.startsAtMs) return { h: "", m: "" };
    const mins = Math.round((show.startsAtMs - ms) / 60000);
    return { h: String(Math.floor(mins / 60)), m: String(mins % 60) };
  };
  const entry0 = splitBefore(show?.entryOpensAtMs);
  const cancel0 = splitBefore(show?.cancelUntilMs);
  const [entryH, setEntryH] = useState(entry0.h);
  const [entryM, setEntryM] = useState(entry0.m);
  const [cancelH, setCancelH] = useState(cancel0.h);
  const [cancelM, setCancelM] = useState(cancel0.m);
  const food0 = show?.foodAvailable === false ? { h: "", m: "" } : splitBefore(show?.foodOpensAtMs);
  const [foodH, setFoodH] = useState(food0.h);
  const [foodM, setFoodM] = useState(food0.m);
  const beforeMins = (h: string, m: string) => (h === "" && m === "" ? null : Number(h || 0) * 60 + Number(m || 0));
  const [blocked, setBlocked] = useState((show?.blockedSeats ?? []).join(", "));
  const [max, setMax] = useState(String(show?.maxSeatsPerStudent ?? 1));
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  // The picture the admin just chose, waiting to be framed before it is uploaded.
  const [toCrop, setToCrop] = useState<File | null>(null);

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

  // The seat layout is the college theatre's (rows A-L, 12 / 14 alternating) and is not edited here.
  // A show that already exists is sent back with the layout it has.
  const counts = show ? rowSeatCounts(show) : null;
  const layout = counts
    ? { rows: counts.length, seatsPerRow: counts[0], altSeatsPerRow: counts[1] ?? counts[0] }
    : { rows: DEFAULT_THEATRE.rows, seatsPerRow: DEFAULT_THEATRE.seatsPerRow, altSeatsPerRow: DEFAULT_THEATRE.altSeatsPerRow };

  // A typed seat that is not in the layout is reported at once (and again by the server).
  const wrongSeats = unknownSeats(
    { rows: layout.rows, seatsPerRow: layout.seatsPerRow, rowSeats: counts ?? Array.from({ length: layout.rows }, (_, i) => (i % 2 === 0 ? layout.seatsPerRow : layout.altSeatsPerRow)) },
    parseSeatList(blocked),
  );

  async function save() {
    if (wrongSeats.length > 0) { toast({ variant: "destructive", title: noSuchSeatMessage(wrongSeats) }); return; }
    // The server checks these again; this just answers before the round trip.
    const changed = !show || startsAt !== initialStart || endsAt !== initialEnd;
    if (tooLong) { toast({ variant: "destructive", title: "A show can run for 8 hours at most. Check the AM or PM of the end time." }); return; }
    if (!startsAt || !endsAt) { toast({ variant: "destructive", title: "Enter the show start and end date and time." }); return; }
    if (changed && startsAt <= istNow()) { toast({ variant: "destructive", title: "The show must start in the future. Past dates and times cannot be used." }); return; }
    if (!movieName.trim()) { toast({ variant: "destructive", title: "Enter the movie name." }); return; }
    if (!posterUrl) { toast({ variant: "destructive", title: "Upload the movie poster." }); return; }
    const entryMins = beforeMins(entryH, entryM);
    const cancelMins = beforeMins(cancelH, cancelM);
    const bad = (n: number | null) => n == null || !Number.isInteger(n) || n < 0 || n > MAX_BEFORE_MIN;
    if (bad(entryMins) || Number(entryM || 0) > 59) { toast({ variant: "destructive", title: "Enter how long before the show starts entry opens (up to 48 hours, minutes 0 to 59)." }); return; }
    if (bad(cancelMins) || Number(cancelM || 0) > 59) { toast({ variant: "destructive", title: "Enter how long before the show starts cancellation closes (up to 48 hours, minutes 0 to 59)." }); return; }
    // Left blank = no food at this show.
    const foodMins = beforeMins(foodH, foodM);
    if (foodMins !== null && (bad(foodMins) || Number(foodM || 0) > 59)) { toast({ variant: "destructive", title: "Enter how long before the show starts food ordering opens (up to 48 hours, minutes 0 to 59), or leave it blank for no food." }); return; }
    const startMs = parseIstLocal(startsAt) as number;
    setBusy(true);
    try {
      const body = {
        movieName, posterUrl, audience, startsAt, endsAt,
        entryOpensAtMs: startMs - (entryMins as number) * 60000, cancelUntilMs: startMs - (cancelMins as number) * 60000, foodAvailable: foodMins !== null, foodOpensAtMs: foodMins !== null ? startMs - foodMins * 60000 : 0,
        ...layout, maxSeatsPerStudent: Number(max), blockedSeats: parseSeatList(blocked),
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
        <Label htmlFor="movie">Movie Name <span className="text-destructive">*</span></Label>
        <Input id="movie" value={movieName} onChange={(e) => setMovieName(e.target.value)} maxLength={120} />
      </div>
      <div className="space-y-1.5 md:col-span-2">
        <Label htmlFor="poster">Movie Poster <span className="text-destructive">*</span></Label>
        <div className="flex items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {posterUrl && <img src={posterUrl} alt="Poster" className="h-24 w-16 rounded object-cover" />}
          <Input id="poster" type="file" accept="image/png,image/jpeg" disabled={uploading} onChange={(e) => { const f = e.target.files?.[0]; if (f) setToCrop(f); e.target.value = ""; }} />
        </div>
        <p className="text-xs text-muted-foreground">PNG or JPEG, 10 MB or smaller. Students see it on the show card.</p>
      </div>
      <div className="space-y-1.5">
        <Label>Show Is For <span className="text-destructive">*</span></Label>
        <div className="flex gap-2">
          {(["BOYS", "GIRLS"] as const).map((a) => (
            <Button key={a} type="button" variant={audience === a ? "default" : "outline"} disabled={locked} onClick={() => setAudience(a)}>
              {a === "BOYS" ? "Boys Only" : "Girls Only"}
            </Button>
          ))}
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="max">Seats Per Student <span className="text-destructive">*</span></Label>
        <Input id="max" type="number" min={1} value={max} onChange={(e) => setMax(e.target.value)} />
      </div>
      <div className="space-y-1.5 md:col-span-2">
        <Label htmlFor="show-date">Show Date and Time (IST) <span className="text-destructive">*</span></Label>
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="space-y-1">
            <Input id="show-date" type="date" min={minStart} value={date} disabled={locked} onChange={(e) => setDate(e.target.value)} />
            <p className="text-xs text-muted-foreground">Date</p>
          </div>
          <div className="space-y-1">
            <Input id="start-time" aria-label="Start time" type="time" value={startTime} disabled={locked} onChange={(e) => setStartTime(e.target.value)} />
            <p className="text-xs text-muted-foreground">Starts</p>
          </div>
          <div className="space-y-1">
            <Input id="end-time" aria-label="End time" type="time" value={endTime} disabled={locked} onChange={(e) => setEndTime(e.target.value)} />
            {tooLong
              ? <p role="alert" className="text-xs text-destructive">This show would run {Math.floor(durationMin / 60)} hr {durationMin % 60} min, ending the next day. A show can run for 8 hours at most. Check the AM or PM of the end time.</p>
              : <p className="text-xs text-muted-foreground">{overnight ? "Ends the next day (past midnight)" : "Ends"}{durationMin > 0 ? ` - ${Math.floor(durationMin / 60)} hr ${durationMin % 60} min long` : ""}</p>}
          </div>
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="entry-h">Entry Opens <span className="text-destructive">*</span></Label>
        <div className="flex items-center gap-2">
          <Input id="entry-h" aria-label="Entry Opens hours" type="number" min={0} max={48} value={entryH} onChange={(e) => setEntryH(e.target.value)} className="w-24" />
          <span className="text-sm text-muted-foreground">hr</span>
          <Input aria-label="Entry Opens minutes" type="number" min={0} max={59} value={entryM} onChange={(e) => setEntryM(e.target.value)} className="w-24" />
          <span className="text-sm text-muted-foreground">min before the show starts</span>
        </div>
        <p className="text-xs text-muted-foreground">Tickets cannot be scanned before this. For example, 1 hr 45 min opens entry 1 hour 45 minutes before the show. You can also use Allow Entry on the show.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="cancel-h">Cancel Tickets Until <span className="text-destructive">*</span></Label>
        <div className="flex items-center gap-2">
          <Input id="cancel-h" aria-label="Cancel Tickets Until hours" type="number" min={0} max={48} value={cancelH} onChange={(e) => setCancelH(e.target.value)} className="w-24" />
          <span className="text-sm text-muted-foreground">hr</span>
          <Input aria-label="Cancel Tickets Until minutes" type="number" min={0} max={59} value={cancelM} onChange={(e) => setCancelM(e.target.value)} className="w-24" />
          <span className="text-sm text-muted-foreground">min before the show starts</span>
        </div>
        <p className="text-xs text-muted-foreground">Students can cancel their tickets until this long before the show starts. Use 0 and 0 to allow it until the show starts.</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="food-h">Food Ordering Opens (optional)</Label>
        <div className="flex items-center gap-2">
          <Input id="food-h" aria-label="Food ordering opens hours" type="number" min={0} max={48} value={foodH} onChange={(e) => setFoodH(e.target.value)} className="w-24" />
          <span className="text-sm text-muted-foreground">hr</span>
          <Input aria-label="Food ordering opens minutes" type="number" min={0} max={59} value={foodM} onChange={(e) => setFoodM(e.target.value)} className="w-24" />
          <span className="text-sm text-muted-foreground">min before the show starts</span>
        </div>
        <p className="text-xs text-muted-foreground">Students with a ticket can order food from this time until the show ends. Leave both boxes blank if no food is served at this show.</p>
      </div>
      <div className="space-y-1.5 md:col-span-2">
        <Label htmlFor="blocked">Blocked Seats (optional)</Label>
        <Input id="blocked" value={blocked} aria-invalid={wrongSeats.length > 0} onChange={(e) => setBlocked(e.target.value)} />
        {wrongSeats.length > 0
          ? <p role="alert" className="text-xs text-destructive">{noSuchSeatMessage(wrongSeats)}</p>
          : <p className="text-xs text-muted-foreground">Seats listed here are held back and show in red to students. Rows A to L; rows A, C, E ... have seats 1 to 12 and rows B, D, F ... have 1 to 14.</p>}
      </div>
      {locked && <p className="text-xs text-muted-foreground md:col-span-2">Seats are already booked. Only the movie name, poster, seats per student and blocked seats can change.</p>}
      <div className="md:col-span-2">
        <Button onClick={save} disabled={busy || uploading}>{show ? "Save Changes" : "Create Show"}</Button>
        <ImageCropDialog file={toCrop} aspect={7 / 8} outWidth={800} title="Crop the Poster" onCancel={() => setToCrop(null)} onDone={(f) => { setToCrop(null); upload(f); }} />
      </div>
    </div>
  );
}
