"use client";

import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/hooks/useToast";
import { reportInputSchema } from "@/lib/bugReports/rules";
import { createReport, uploadScreenshot } from "./api";

// Raise a report: screenshot (pick a file or paste one with Ctrl+V), title, page address (filled in, editable), description.
// Who is reporting is never asked - the server takes it from the signed-in login.

export function ReportForm({ open, onOpenChange, initialUrl, onCreated }: { open: boolean; onOpenChange: (open: boolean) => void; initialUrl: string; onCreated: () => void }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState("");
  const [url, setUrl] = useState(initialUrl);
  const [description, setDescription] = useState("");
  const [shot, setShot] = useState<{ url: string; preview: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  async function addFile(file: File) {
    if (!/^image\/(png|jpeg)$/.test(file.type)) { toast({ variant: "destructive", title: "Only PNG or JPEG images are accepted" }); return; }
    if (file.size > 4 * 1024 * 1024) { toast({ variant: "destructive", title: "The screenshot exceeds the 4 MB limit." }); return; }
    setUploading(true);
    try {
      const link = await uploadScreenshot(file);
      setShot({ url: link, preview: URL.createObjectURL(file) });
      setError("");
    } catch (err) {
      toast({ variant: "destructive", title: err instanceof Error ? err.message : "Unable to upload the screenshot" });
    } finally {
      setUploading(false);
    }
  }

  // Paste a screenshot straight from the clipboard while the form is open.
  useEffect(() => {
    if (!open) return;
    const onPaste = (e: ClipboardEvent) => {
      const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
      if (file) { e.preventDefault(); void addFile(file); }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [open]);

  async function submit() {
    const parsed = reportInputSchema.safeParse({ title, url, description, screenshotUrl: shot?.url ?? "" });
    if (!parsed.success) { setError(parsed.error.issues[0]?.message ?? "Check the report details."); return; }
    setSaving(true);
    try {
      await createReport(parsed.data);
      toast({ variant: "success", title: "Report submitted." });
      onOpenChange(false);
      onCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to submit the report");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!saving) onOpenChange(o); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Raise a Report</DialogTitle>
          <DialogDescription>Describe the problem and attach a screenshot. Your name and login are added automatically.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label>Screenshot<span className="text-destructive"> *</span></Label>
            {shot ? (
              <div className="relative overflow-hidden rounded-md border bg-muted/30">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={shot.preview} alt="Screenshot of the problem" className="max-h-56 w-full object-contain" />
                <button type="button" aria-label="Remove screenshot" onClick={() => setShot(null)} className="absolute right-1.5 top-1.5 rounded-full bg-background/90 p-1 shadow hover:bg-background">
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button type="button" disabled={uploading} onClick={() => inputRef.current?.click()}
                className="flex w-full flex-col items-center gap-1 rounded-md border border-dashed px-4 py-6 text-sm text-muted-foreground hover:bg-muted/40 disabled:opacity-60">
                {uploading ? <Loader2 className="h-6 w-6 animate-spin" /> : <ImagePlus className="h-6 w-6" />}
                <span>{uploading ? "Uploading…" : "Choose a screenshot, or paste one with Ctrl+V"}</span>
                <span className="text-xs">PNG or JPEG, up to 4 MB</span>
              </button>
            )}
            <input ref={inputRef} type="file" accept="image/png,image/jpeg" hidden
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void addFile(f); }} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="report-title">Title<span className="text-destructive"> *</span></Label>
            <Input id="report-title" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="Short summary of the problem" />
          </div>
          <div className="space-y-2">
            <Label htmlFor="report-url">Page Address<span className="text-destructive"> *</span></Label>
            <Input id="report-url" value={url} maxLength={500} onChange={(e) => setUrl(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="report-description">Description<span className="text-destructive"> *</span></Label>
            <Textarea id="report-description" rows={4} maxLength={3000} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What did you do, what happened, and what did you expect?" />
          </div>
          {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>Cancel</Button>
          <Button onClick={() => void submit()} loading={saving} disabled={uploading}>Submit</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
