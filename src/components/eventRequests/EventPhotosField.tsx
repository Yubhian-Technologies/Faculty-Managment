"use client";

import { useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/useToast";
import { MAX_PHOTOS } from "@/lib/eventRequests/types";

// Several photographs for the participation report. Each file goes to the photo upload endpoint one at a time; the
// field only keeps the returned links.

export function EventPhotosField({ value, onChange }: { value: string[]; onChange: (urls: string[]) => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);

  async function addFiles(files: File[]) {
    const room = MAX_PHOTOS - value.length;
    if (room <= 0) { toast({ variant: "destructive", title: `Add at most ${MAX_PHOTOS} photographs` }); return; }
    setUploading(true);
    const added: string[] = [];
    try {
      for (const file of files.slice(0, room)) {
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/upload/event-photo", { method: "POST", body: fd });
        const data = (await res.json()) as { url?: string; error?: string };
        if (!res.ok || !data.url) throw new Error(data.error ?? "Unable to upload the photograph");
        added.push(data.url);
      }
      if (files.length > room) toast({ title: `Only ${MAX_PHOTOS} photographs can be added` });
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to upload the photograph" });
    } finally {
      if (added.length) onChange([...value, ...added]);
      setUploading(false);
    }
  }

  return (
    <div className="space-y-2">
      <p className="text-xs font-medium text-muted-foreground">Event Photographs<span className="text-destructive"> *</span></p>
      {value.length > 0 && (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {value.map((url, i) => (
            <div key={url} className="relative aspect-square overflow-hidden rounded-md border bg-muted/30">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={`Event photograph ${i + 1}`} className="h-full w-full object-cover" />
              <button type="button" aria-label={`Remove photograph ${i + 1}`} onClick={() => onChange(value.filter((u) => u !== url))}
                className="absolute right-1 top-1 rounded-full bg-background/90 p-1 text-foreground shadow hover:bg-background">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
      <input ref={inputRef} type="file" accept="image/png,image/jpeg" multiple hidden
        onChange={(e) => { const files = Array.from(e.target.files ?? []); e.target.value = ""; if (files.length) void addFiles(files); }} />
      <Button type="button" variant="outline" size="sm" disabled={uploading || value.length >= MAX_PHOTOS} onClick={() => inputRef.current?.click()}>
        {uploading ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <ImagePlus className="mr-1.5 h-4 w-4" />}
        {uploading ? "Uploading…" : "Add Photographs"}
      </Button>
      <p className="text-xs text-muted-foreground">PNG or JPEG, up to 4 MB each. {value.length} of {MAX_PHOTOS} added.</p>
    </div>
  );
}
