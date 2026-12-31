"use client";

import { useMemo, useRef, useState } from "react";
import { FolderOpen, ImageUp, Images, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { PageHeader } from "@/components/shared/PageHeader";
import { Tag } from "@/components/dashboard/DashboardParts";
import { toast } from "@/hooks/useToast";
import { cn } from "@/lib/utils";
import type { PhotoMatch } from "@/lib/students/photoUpload";

// College Office > Students > Import > Upload photos: pick a folder (or many photos) named by Regd. No, check who
// each one is for, then upload. Each photo is shrunk in the browser first (quicker on a slow connection); the server
// resizes it again and drops all camera / GPS data (api/college/students/photos/upload).

type RowState = "WAITING" | "UPLOADING" | "DONE" | "SKIPPED" | "FAILED";
interface Row { file: File; match: PhotoMatch; state: RowState; error?: string }
type Filter = "ALL" | "READY" | "HAS_PHOTO" | "PROBLEM" | "DONE" | "FAILED";

const roman = (n: number | null) => (n ? ["", "I", "II", "III", "IV", "V", "VI"][n] ?? String(n) : "");
const isImage = (f: File) => /\.(jpe?g|png|webp)$/i.test(f.name) && !f.name.startsWith(".");
const PROBLEM_TEXT: Record<string, string> = {
  NO_STUDENT: "No student has this Regd. No",
  SEVERAL_STUDENTS: "More than one student has this Regd. No",
  REPEATED_FILE: "Another file is for the same student",
};

/** Shrinks a photo to at most 800 px wide as a JPEG (the server makes the final 400 px copy). */
async function shrink(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 800 / bmp.width);
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise<Blob | null>((res) => c.toBlob(res, "image/jpeg", 0.88));
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  }
}

export function StudentPhotoUpload() {
  const [rows, setRows] = useState<Row[]>([]);
  const [checking, setChecking] = useState(false);
  const [replace, setReplace] = useState(false);
  const [running, setRunning] = useState(false);
  const [filter, setFilter] = useState<Filter>("ALL");
  const filesRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);

  const pick = async (list: FileList | null) => {
    const files = Array.from(list ?? []).filter(isImage);
    if (!files.length) { toast({ variant: "destructive", title: "No photos found. Pick JPEG or PNG files named by Regd. No." }); return; }
    if (files.length > 3000) { toast({ variant: "destructive", title: "Pick up to 3000 photos at a time." }); return; }
    setChecking(true); setRows([]); setFilter("ALL");
    try {
      const r = await fetch("/api/college/students/photos/match", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ names: files.map((f) => f.name) }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || "Unable to check the photos.");
      setRows((d.matches as PhotoMatch[]).map((m, i) => ({ file: files[i], match: m, state: "WAITING" })));
    } catch (e) { toast({ variant: "destructive", title: (e as Error).message }); }
    finally { setChecking(false); if (filesRef.current) filesRef.current.value = ""; if (folderRef.current) folderRef.current.value = ""; }
  };

  const willUpload = (r: Row) => r.match.status === "MATCHED" && (!r.match.hasPhoto || replace) && r.state !== "DONE";
  const counts = useMemo(() => ({
    all: rows.length,
    ready: rows.filter((r) => r.match.status === "MATCHED" && !r.match.hasPhoto).length,
    hasPhoto: rows.filter((r) => r.match.status === "MATCHED" && r.match.hasPhoto).length,
    problem: rows.filter((r) => r.match.status !== "MATCHED").length,
    done: rows.filter((r) => r.state === "DONE").length,
    failed: rows.filter((r) => r.state === "FAILED").length,
    corrected: rows.filter((r) => r.match.status === "MATCHED" && r.match.correctedFrom).length,
  }), [rows]);
  const todo = rows.filter(willUpload).length;

  const upload = async () => {
    setRunning(true);
    const queue = rows.map((r, i) => ({ r, i })).filter(({ r }) => willUpload(r));
    const set = (i: number, patch: Partial<Row>) => setRows((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x)));
    const worker = async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        const { r, i } = job;
        if (r.match.status !== "MATCHED") continue;
        set(i, { state: "UPLOADING", error: undefined });
        try {
          const fd = new FormData();
          fd.append("studentId", r.match.studentId);
          fd.append("replace", replace ? "1" : "0");
          fd.append("file", await shrink(r.file), `${r.match.roll}.jpg`);
          const res = await fetch("/api/college/students/photos/upload", { method: "POST", body: fd });
          const d = await res.json().catch(() => ({}));
          if (res.status === 409 && d.code === "HAS_PHOTO") set(i, { state: "SKIPPED", error: "Already has a photo" });
          else if (!res.ok) set(i, { state: "FAILED", error: d.error || "Unable to upload." });
          else set(i, { state: "DONE" });
        } catch { set(i, { state: "FAILED", error: "Unable to reach the server. Check the connection and upload again." }); }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    setRunning(false);
    toast({ title: "Upload finished. Check the list for any photo not uploaded." });
  };

  const shown = rows.filter((r) => filter === "ALL" || (filter === "READY" ? r.match.status === "MATCHED" && !r.match.hasPhoto : filter === "HAS_PHOTO" ? r.match.status === "MATCHED" && r.match.hasPhoto
    : filter === "PROBLEM" ? r.match.status !== "MATCHED" : filter === "DONE" ? r.state === "DONE" : r.state === "FAILED"));
  const progress = rows.length ? Math.round(((counts.done + counts.failed + rows.filter((r) => r.state === "SKIPPED").length) / Math.max(1, todo + counts.done + counts.failed)) * 100) : 0;

  const exportProblems = () => {
    const bad = rows.filter((r) => r.match.status !== "MATCHED" || r.state === "FAILED" || r.state === "SKIPPED");
    const text = [["File", "Regd. No", "Problem"], ...bad.map((r) => [r.file.name, r.match.roll, r.match.status !== "MATCHED" ? PROBLEM_TEXT[r.match.status] : r.error ?? ""])]
      .map((l) => l.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([text], { type: "text/csv" })); a.download = "photos-not-uploaded.csv"; a.click();
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Upload Student Photos" backHref="/college-office/students" />
      <Card><CardContent className="space-y-3 p-4">
        <p className="text-sm text-muted-foreground">Name each photo by the student&apos;s Regd. No, for example 26BV1A01001.jpg. Pick the whole folder, or select many photos. Each photo is resized to passport size, and the camera and location details inside the file are removed.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={() => folderRef.current?.click()} disabled={checking || running}><FolderOpen className="mr-2 h-4 w-4" />Pick a Folder</Button>
          <Button type="button" variant="outline" onClick={() => filesRef.current?.click()} disabled={checking || running}><Images className="mr-2 h-4 w-4" />Pick Photos</Button>
          {checking && <span className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Checking the photos...</span>}
        </div>
        <input ref={filesRef} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => pick(e.target.files)} />
        <input ref={folderRef} type="file" multiple className="hidden" onChange={(e) => pick(e.target.files)} {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} />
      </CardContent></Card>

      {rows.length > 0 && (
        <Card><CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap gap-1.5">
            {([["ALL", "All", counts.all], ["READY", "Ready", counts.ready], ["HAS_PHOTO", "Already Have a Photo", counts.hasPhoto], ["PROBLEM", "Not Matched", counts.problem], ["DONE", "Uploaded", counts.done], ["FAILED", "Failed", counts.failed]] as [Filter, string, number][]).map(([k, l, n]) => (
              <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)} className={cn("min-h-10 rounded-full border px-3 py-1 sm:min-h-8 text-xs font-medium", filter === k ? "border-foreground bg-foreground text-background" : "bg-card hover:border-primary", (k === "PROBLEM" || k === "FAILED") && n > 0 && filter !== k && "border-red-300 text-red-700 dark:text-red-400")}>{l} ({n})</button>
            ))}
          </div>
          {counts.corrected > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">{counts.corrected} file name{counts.corrected === 1 ? " has" : "s have"} a letter I or O where the Regd. No has 1 or 0; matched to that Regd. No (shown as &ldquo;read as&rdquo;).</p>}
          {counts.hasPhoto > 0 && (
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={replace} onCheckedChange={(v) => setReplace(v === true)} disabled={running} />Replace the photos of the {counts.hasPhoto} student{counts.hasPhoto === 1 ? "" : "s"} who already have one</label>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={upload} disabled={running || todo === 0}>{running ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ImageUp className="mr-2 h-4 w-4" />}{running ? "Uploading..." : `Upload ${todo} Photo${todo === 1 ? "" : "s"}`}</Button>
            {(counts.problem > 0 || counts.failed > 0) && !running && <Button variant="outline" onClick={exportProblems}>Download Not-Uploaded List</Button>}
            {(running || counts.done > 0) && <span className="text-sm text-muted-foreground">{counts.done} uploaded{counts.failed ? `, ${counts.failed} failed` : ""}</span>}
          </div>
          {(running || counts.done > 0) && <div className="h-2 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} /></div>}
          <div className="max-h-[28rem] overflow-y-auto rounded-md border">
            <ul className="divide-y text-sm">
              {shown.slice(0, 500).map((r) => (
                <li key={r.file.name + r.match.roll} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5">
                  <span className="min-w-0 break-words">
                    {r.match.status === "MATCHED"
                      ? <><span className="font-medium">{r.match.studentName}</span> <span className="text-xs text-muted-foreground">{r.match.roll} · {r.match.branch} · {roman(r.match.year)}{r.match.section ? ` / ${r.match.section}` : ""}{r.match.correctedFrom ? ` · read as ${r.match.roll} (file ${r.file.name})` : ""}</span></>
                      : <><span className="font-mono text-xs">{r.file.name}</span> <span className="text-xs text-destructive">{PROBLEM_TEXT[r.match.status]}</span></>}
                    {r.error && <span className="block text-xs text-destructive">{r.error}</span>}
                  </span>
                  <span className="shrink-0">
                    {r.state === "DONE" ? <Tag tone="good">Uploaded</Tag> : r.state === "UPLOADING" ? <Tag tone="info">Uploading</Tag> : r.state === "FAILED" ? <Tag tone="crit">Failed</Tag> : r.state === "SKIPPED" ? <Tag tone="warn">Skipped</Tag>
                      : r.match.status !== "MATCHED" ? <Tag tone="crit">Not Matched</Tag> : r.match.hasPhoto ? <Tag tone="warn">{replace ? "Will Replace" : "Has a Photo"}</Tag> : <Tag tone="info">Ready</Tag>}
                  </span>
                </li>
              ))}
            </ul>
            {shown.length > 500 && <p className="px-3 py-2 text-xs text-muted-foreground">Showing 500 of {shown.length}. Use the filters above to see the rest.</p>}
          </div>
        </CardContent></Card>
      )}
    </div>
  );
}
