"use client";

/* eslint-disable @next/next/no-img-element */
import { useCallback, useEffect, useRef, useState } from "react";
import { PageHeader } from "@/components/shared/PageHeader";
import { ConfirmDialog } from "@/components/shared/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/useToast";
import { dmy } from "@/lib/utils";
import { AUDIENCE_LABELS, POPUP_BANNER_MAX_BYTES, is16by9, runsOn } from "@/lib/popupBanners/rules";
import type { PopupBanner, PopupBannerAudience } from "@/types";

type Row = PopupBanner & { holidayDate: string | null };
interface Holiday { id: string; name: string; date: string }
const NO_HOLIDAY = "none";

function imageSize(url: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.naturalWidth, height: img.naturalHeight });
    img.onerror = () => reject(new Error("unreadable"));
    img.src = url;
  });
}

function statusOf(b: Row, today: string): string {
  if (!b.active) return "Off";
  if (b.holidayId && !b.holidayDate) return "Holiday Removed";
  if (runsOn(b, today, b.holidayDate ?? undefined)) return "Showing Today";
  return (b.holidayDate ?? b.fromDate) > today ? "Scheduled" : "Ended";
}

export default function PopupBannersPage() {
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [today, setToday] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [title, setTitle] = useState("");
  const [audience, setAudience] = useState<PopupBannerAudience>("ALL");
  const [holidayId, setHolidayId] = useState(NO_HOLIDAY);
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<Row | null>(null);
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/college/popup-banners");
      const d = (await res.json()) as { banners?: Row[]; holidays?: Holiday[]; today?: string; error?: string };
      if (!res.ok) throw new Error(d.error);
      setRows(d.banners ?? []);
      setHolidays(d.holidays ?? []);
      setToday(d.today ?? "");
      setLoadError("");
    } catch {
      setLoadError("Unable to load banners. Check your connection and try again.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]); // eslint-disable-line react-hooks/set-state-in-effect
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  async function choose(next: File | undefined) {
    setError("");
    setFile(null);
    setPreview("");
    if (!next) return;
    if (next.size > POPUP_BANNER_MAX_BYTES) { setError("Choose an image of 3 MB or less."); return; }
    const url = URL.createObjectURL(next);
    try {
      const { width, height } = await imageSize(url);
      if (!is16by9(width, height)) {
        setError(`Choose a 16:9 image, for example 1920 x 1080. This one is ${width} x ${height}.`);
        URL.revokeObjectURL(url);
        return;
      }
    } catch {
      setError("Unable to read the image. Choose a PNG, JPG or WEBP file.");
      URL.revokeObjectURL(url);
      return;
    }
    setFile(next);
    setPreview(url);
  }

  async function publish() {
    if (!file) { setError("Choose a banner image."); return; }
    setSaving(true);
    setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("title", title);
      form.set("audience", audience);
      if (holidayId !== NO_HOLIDAY) form.set("holidayId", holidayId);
      else { form.set("fromDate", fromDate); form.set("toDate", toDate); }
      const res = await fetch("/api/college/popup-banners", { method: "POST", body: form });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        setError(d.error ?? "Unable to publish the banner.");
        return;
      }
      toast({ variant: "success", title: "Banner published." });
      setFile(null); setPreview(""); setTitle(""); setHolidayId(NO_HOLIDAY); setFromDate(""); setToDate("");
      if (fileInput.current) fileInput.current.value = "";
      await load();
    } catch {
      setError("Unable to publish the banner. Check your connection and try again.");
    } finally {
      setSaving(false);
    }
  }

  async function change(row: Row, init: RequestInit, done: string) {
    setBusy(true);
    try {
      const res = await fetch(`/api/college/popup-banners/${row.id}`, init);
      if (!res.ok) throw new Error();
      toast({ variant: "success", title: done });
      await load();
    } catch {
      toast({ variant: "destructive", title: init.method === "DELETE" ? "Unable to delete the banner." : "Unable to update the banner." });
    } finally {
      setBusy(false);
      setRemoving(null);
    }
  }

  return (
    <div>
      <PageHeader title="Popup Banners" description="A banner that pops up when people open the app, once a day on each device." />

      <Card className="mb-6">
        <CardContent className="grid gap-4 p-4 md:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="banner-file">Banner Image (16:9, up to 3 MB)</Label>
            <Input id="banner-file" ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => void choose(e.target.files?.[0])} />
            {preview
              ? <img src={preview} alt="Preview of the chosen banner" className="aspect-video w-full rounded-lg border object-contain" />
              : <div className="flex aspect-video w-full items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">1920 x 1080 works well.</div>}
          </div>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="banner-title">Title</Label>
              <Input id="banner-title" value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="banner-audience">Who Sees It</Label>
              <Select value={audience} onValueChange={(v) => setAudience(v as PopupBannerAudience)}>
                <SelectTrigger id="banner-audience"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(AUDIENCE_LABELS).map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="banner-holiday">Holiday (Optional)</Label>
              <Select value={holidayId} onValueChange={setHolidayId}>
                <SelectTrigger id="banner-holiday"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_HOLIDAY}>No holiday</SelectItem>
                  {holidays.map((h) => <SelectItem key={h.id} value={h.id}>{h.name} ({dmy(h.date)})</SelectItem>)}
                </SelectContent>
              </Select>
              {holidayId !== NO_HOLIDAY && <p className="text-xs text-muted-foreground">The banner shows on the day of this holiday only.</p>}
            </div>
            {holidayId === NO_HOLIDAY && (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="space-y-2"><Label htmlFor="banner-from">From Date</Label><Input id="banner-from" type="date" value={fromDate} max={toDate || undefined} onChange={(e) => setFromDate(e.target.value)} /></div>
                <div className="space-y-2"><Label htmlFor="banner-to">To Date</Label><Input id="banner-to" type="date" value={toDate} min={fromDate || undefined} onChange={(e) => setToDate(e.target.value)} /></div>
              </div>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <Button onClick={() => void publish()} loading={saving}>Publish Banner</Button>
          </div>
        </CardContent>
      </Card>

      {loadError ? (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-destructive">{loadError}</p>
          <Button size="sm" variant="outline" onClick={() => { setLoading(true); setLoadError(""); void load(); }}>Retry</Button>
        </div>
      )
        : loading ? (
          <div aria-busy="true" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => <div key={i} className="h-64 rounded-xl bg-muted animate-shimmer" />)}
          </div>
        )
        : rows.length === 0 ? <p className="rounded-xl border border-dashed p-8 text-center text-sm text-muted-foreground">No banners yet. Publish one with the form above.</p>
        : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((b) => (
              <li key={b.id} className="min-w-0 space-y-2 rounded-xl border bg-card p-4">
                <img src={b.imageUrl} alt={b.title} className="aspect-video w-full rounded-md border object-contain" />
                <div className="flex items-start justify-between gap-2">
                  <p className="min-w-0 break-words text-sm font-medium">{b.title}</p>
                  <Badge variant="outline">{statusOf(b, today)}</Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {AUDIENCE_LABELS[b.audience]} · {b.holidayId ? `${b.holidayName}${b.holidayDate ? ` (${dmy(b.holidayDate)})` : ""}` : `${dmy(b.fromDate)} to ${dmy(b.toDate)}`}
                </p>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => void change(b, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ active: !b.active }) }, b.active ? "Banner turned off." : "Banner turned on.")}>
                    {b.active ? "Turn Off" : "Turn On"}
                  </Button>
                  <Button size="sm" variant="outline" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setRemoving(b)}>Delete</Button>
                </div>
              </li>
            ))}
          </ul>
        )}

      <ConfirmDialog
        open={!!removing}
        onOpenChange={(open) => { if (!open) setRemoving(null); }}
        title="Delete Banner"
        description={removing ? `"${removing.title}" and its image are removed.` : ""}
        confirmLabel="Delete"
        variant="destructive"
        loading={busy}
        onConfirm={() => { if (removing) void change(removing, { method: "DELETE" }, "Banner deleted."); }}
      />
    </div>
  );
}
