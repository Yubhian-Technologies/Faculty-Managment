"use client";

import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "@/components/shared/PageHeader";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { toast } from "@/hooks/useToast";
import { api, rupees } from "@/lib/theatre/client";
import { useDialogs } from "@/components/theatre/useDialogs";
import { FoodThumb } from "@/components/theatre/FoodThumb";
import { ImageCropDialog } from "@/components/theatre/ImageCropDialog";
import type { TheatreFoodItem } from "@/types/theatre";

export default function FoodMenuPage() {
  const qc = useQueryClient();
  const { confirm, ask, dialogs } = useDialogs();
  const q = useQuery({ queryKey: ["theatre-food"], queryFn: () => api<{ items: TheatreFoodItem[] }>("/api/college/theatre/food") });
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [photo, setPhoto] = useState("");
  const [uploading, setUploading] = useState(false);
  const [uploadingForm, setUploadingForm] = useState(false);
  // One hidden file picker serves "Add Photo" on the form and "Change Photo" on each row.
  const picker = useRef<HTMLInputElement>(null);
  const pickFor = useRef<TheatreFoodItem | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: ["theatre-food"] });
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast({ title: ok }); refresh(); } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
  };
  const add = () => run(async () => { await api("/api/college/theatre/food", "POST", { name, price: Number(price), ...(photo ? { imageUrl: photo } : {}) }); setName(""); setPrice(""); setPhoto(""); }, "Item added.");
  async function upload(file: File): Promise<string> {
    const fd = new FormData();
    fd.append("file", file);
    const res = await fetch("/api/upload/theatre-poster?type=food", { method: "POST", body: fd });
    const json = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!res.ok || !json.url) throw new Error(json.error ?? "Unable to upload the photo.");
    return json.url;
  }
  // A picture is framed (square) first; the item it is for is remembered while the frame is open.
  const [toCrop, setToCrop] = useState<{ file: File; item: TheatreFoodItem | null } | null>(null);
  function onFile(file: File | undefined) {
    const item = pickFor.current;
    if (picker.current) picker.current.value = "";
    if (file) setToCrop({ file, item });
  }
  async function saveCropped(file: File, item: TheatreFoodItem | null) {
    setUploading(true);
    setUploadingForm(!item);
    try {
      const url = await upload(file);
      if (!item) { setPhoto(url); return; }
      await api(`/api/college/theatre/food/${item.id}`, "PATCH", { name: item.name, price: item.price, available: item.available, imageUrl: url });
      toast({ title: "Photo saved." });
      refresh();
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setUploading(false); }
  }

  return (
    <div className="space-y-6">
      {dialogs}
      <PageHeader title="Food Menu" description="Items students can order to their seat during a show. Payment is at the counter." />
      <Card><CardContent className="flex flex-wrap items-end gap-3 p-4">
        <div className="space-y-1.5"><Label htmlFor="fn">Item Name</Label><Input id="fn" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} /></div>
        <div className="space-y-1.5"><Label htmlFor="fp">Price</Label><Input id="fp" type="number" min={0} className="w-28" value={price} onChange={(e) => setPrice(e.target.value)} /></div>
        <div className="space-y-1.5">
          <Label>Photo (optional)</Label>
          <div className="flex items-center gap-2">
            <FoodThumb name={name || "item"} imageUrl={photo} size={40} />
            <Button type="button" variant="outline" size="sm" disabled={uploading} onClick={() => { pickFor.current = null; picker.current?.click(); }}>{uploading && uploadingForm ? "Uploading..." : photo ? "Change Photo" : "Add Photo"}</Button>
            {photo && <Button type="button" variant="ghost" size="sm" onClick={() => setPhoto("")}>Remove</Button>}
          </div>
        </div>
        <Button onClick={add}>Add Item</Button>
        <input ref={picker} type="file" accept="image/png,image/jpeg" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
        <p className="basis-full text-xs text-muted-foreground">Without a photo, an icon that fits the name is shown (a pizza for &quot;Pizza&quot;, popcorn for &quot;Popcorn&quot;).</p>
      </CardContent></Card>
      <ImageCropDialog file={toCrop?.file ?? null} aspect={1} outWidth={600} title="Adjust the Photo" onCancel={() => setToCrop(null)} onDone={(f) => { const t = toCrop; setToCrop(null); if (t) saveCropped(f, t.item); }} />
      {q.isError && <p className="text-sm text-destructive">{(q.error as Error).message}</p>}
      <Card><CardContent className="divide-y p-0">
        {(q.data?.items ?? []).length === 0 && <p className="p-6 text-center text-sm text-muted-foreground">No items yet.</p>}
        {(q.data?.items ?? []).map((i) => (
          <div key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
            {/* Name over price, so the two can never run into each other however many buttons share the row. */}
            <div className="flex min-w-[12rem] flex-1 items-center gap-3">
              <FoodThumb name={i.name} imageUrl={i.imageUrl} />
              <div className="min-w-0">
                <p className="truncate font-medium">{i.name}</p>
                <p className="text-sm text-muted-foreground">{rupees(i.price)}</p>
              </div>
            </div>
            <Badge variant={i.available ? "default" : "secondary"}>{i.available ? "Available" : "Hidden"}</Badge>
            <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => run(() => api(`/api/college/theatre/food/${i.id}`, "PATCH", { name: i.name, price: i.price, available: !i.available }), i.available ? "Item hidden from students." : "Item shown to students.")}>{i.available ? "Hide" : "Show"}</Button>
            <Button size="sm" variant="outline" disabled={uploading} onClick={() => { pickFor.current = i; picker.current?.click(); }}>{i.imageUrl ? "Change Photo" : "Add Photo"}</Button>
            {i.imageUrl && <Button size="sm" variant="ghost" onClick={() => run(() => api(`/api/college/theatre/food/${i.id}`, "PATCH", { name: i.name, price: i.price, available: i.available, imageUrl: "" }), "Photo removed.")}>Remove Photo</Button>}
            <Button size="sm" variant="outline" onClick={async () => {
              const p = await ask({ title: `Change Price - ${i.name}`, label: "New price", initial: String(i.price), type: "number", confirmLabel: "Save Price" });
              if (p != null) run(() => api(`/api/college/theatre/food/${i.id}`, "PATCH", { name: i.name, price: Number(p), available: i.available }), "Price saved.");
            }}>Change Price</Button>
            <Button size="sm" variant="ghost" onClick={async () => {
              if (await confirm({ title: `Remove ${i.name}?`, description: "Orders already placed keep their own name and price.", confirmLabel: "Remove", destructive: true })) run(() => api(`/api/college/theatre/food/${i.id}`, "DELETE"), "Item removed.");
            }}>Remove</Button>
            </div>
          </div>
        ))}
      </CardContent></Card>
    </div>
  );
}
