"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2, Paperclip, Upload, X } from "lucide-react";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/useToast";
import { LoadingRows, StateView, type Picture } from "./StateView";
import { meetingsApi } from "@/lib/meetings/client";
import { dmy } from "@/lib/utils";
import type { MeetingAction } from "@/types/meeting";
import { FileIcon, RoundHistory } from "./ActionsPanel";
import { ACTION_FILE_ACCEPT, ACTION_FILE_MAX_BYTES, ACTION_FILE_TYPES_LABEL, ACTION_FILES_MAX, formatBytes } from "@/lib/meetings/files";
import { StatusPill, todayIST } from "./common";

// My Action Items: what the meetings assigned to the signed-in person, by deadline. Submit (or resubmit after a return)
// the work right here - a summary, files (PDF, Word, Excel, PowerPoint, CSV, text, images), or both; the coordinator /
// HOD then accepts it or returns it with a remark.

const TABS = [
  { key: "open", label: "To Do", empty: "Nothing to do. Action items from meetings appear here." },
  { key: "submitted", label: "Waiting for Review", empty: "Nothing is waiting for review." },
  { key: "done", label: "Accepted", empty: "No accepted work yet." },
];

const PICTURE: Record<string, Picture> = { open: "todo", submitted: "waiting", done: "done" };

export function MyActions({ meetingHref }: { meetingHref: (meetingId: string) => string }) {
  const { toast } = useToast();
  const [tab, setTab] = useState("open");
  const [items, setItems] = useState<MeetingAction[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const [writing, setWriting] = useState("");
  const [summary, setSummary] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [dragging, setDragging] = useState(false);

  function addFiles(list: FileList | null) {
    if (!list) return;
    const next = [...files];
    for (const f of Array.from(list)) {
      if (f.size > ACTION_FILE_MAX_BYTES) { toast({ variant: "destructive", title: `"${f.name}" is ${formatBytes(f.size)}.`, description: `A file can be at most ${formatBytes(ACTION_FILE_MAX_BYTES)}.` }); continue; }
      if (next.some((x) => x.name === f.name && x.size === f.size)) continue;
      next.push(f);
    }
    if (next.length > ACTION_FILES_MAX) toast({ variant: "destructive", title: `Attach at most ${ACTION_FILES_MAX} files.` });
    setFiles(next.slice(0, ACTION_FILES_MAX));
  }

  const load = useCallback(async (cursor: string | null) => {
    setBusy(true); setError("");
    try {
      const p = await meetingsApi.myActions(tab, cursor);
      setItems((cur) => (cursor ? [...cur, ...p.items] : p.items));
      setNext(p.nextCursor);
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  }, [tab]);
  // load() sets state only after the fetch resolves
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(null); }, [load]);

  async function submit(a: MeetingAction) {
    if (!summary.trim() && files.length === 0) { toast({ variant: "destructive", title: "Enter the summary of the work done, or attach a file." }); return; }
    setSaving(true);
    try {
      // Upload first (one request per file, each under the size limit), then submit naming them.
      const uploaded = [];
      for (const f of files) uploaded.push(await meetingsApi.uploadActionFile(a.id, f));
      await meetingsApi.submitAction(a.id, summary, uploaded.map((u) => ({ path: u.path, name: u.name })));
      toast({ title: "Work submitted." });
      setWriting(""); setSummary(""); setFiles([]);
      await load(null);
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to submit the work.", description: (e as Error).message });
    } finally { setSaving(false); }
  }

  return (
    <div className="max-w-4xl space-y-4">
      <SegmentedTabs options={TABS.map(({ key, label }) => ({ key, label }))} value={tab} onChange={setTab} />
      {error && <StateView picture="error" title="Unable to load the action items." description={error} action={<Button variant="outline" onClick={() => load(null)}>Try Again</Button>} />}
      {!error && !busy && items.length === 0 && <StateView picture={PICTURE[tab] ?? "todo"} title={TABS.find((t) => t.key === tab)?.empty ?? ""} />}
      {busy && items.length === 0 && <LoadingRows />}
      <div className="grid gap-3 lg:grid-cols-2">
        {items.map((a) => (
          <div key={a.id} className="rounded-lg border bg-card p-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-medium">{a.title}</p>
                <p className="text-xs text-muted-foreground">
                  <Link className="underline" href={meetingHref(a.meetingId)}>{a.meetingTitle}</Link> · due {dmy(a.deadline)}{a.status !== "ACCEPTED" && a.deadline < todayIST() ? " · overdue" : ""}
                </p>
              </div>
              <StatusPill status={a.status} />
            </div>
            <p className="mt-1 whitespace-pre-wrap">{a.responsibility}</p>
            {a.mappings.length > 0 && <p className="mt-1 flex flex-wrap gap-1.5">{a.mappings.map((m, i) => <span key={i} className="rounded bg-muted px-1.5 py-0.5 text-xs">{m.label}: {m.value}</span>)}</p>}
            <RoundHistory a={a} />
            {(a.status === "ASSIGNED" || a.status === "RETURNED") && writing !== a.id && (
              <Button size="sm" className="mt-2" onClick={() => { setWriting(a.id); setSummary(""); setFiles([]); }}>{a.status === "RETURNED" ? "Revise and Resubmit" : "Submit Work"}</Button>
            )}
            {writing === a.id && (
              <div className="mt-3 space-y-3 rounded-lg border bg-muted p-3">
                <div className="space-y-1">
                  <p className="text-xs font-medium">Summary of the Work</p>
                  <Textarea rows={3} className="bg-background" placeholder="What was done, and anything the reviewer should know" value={summary} onChange={(e) => setSummary(e.target.value)} />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium">Files</p>
                  <label
                    onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={(e) => { e.preventDefault(); setDragging(false); addFiles(e.dataTransfer.files); }}
                    className={`flex cursor-pointer flex-col items-center justify-center gap-1 rounded-md border border-dashed bg-background px-3 py-4 text-center transition-colors ${dragging ? "border-primary bg-primary/5" : "hover:bg-muted/50"}`}
                  >
                    <Upload className="h-5 w-5 text-muted-foreground" />
                    <span className="text-sm"><span className="font-medium text-primary">Choose files</span> or drop them here</span>
                    <span className="text-xs text-muted-foreground">{ACTION_FILE_TYPES_LABEL} · up to {ACTION_FILES_MAX} files, {formatBytes(ACTION_FILE_MAX_BYTES)} each</span>
                    <input type="file" multiple accept={ACTION_FILE_ACCEPT} className="sr-only" disabled={saving} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
                  </label>
                  {files.length > 0 && (
                    <ul className="space-y-1">
                      {files.map((f, i) => (
                        <li key={`${f.name}-${i}`} className="flex items-center gap-2 rounded-md border bg-background px-2 py-1.5 text-xs">
                          <FileIcon type={f.type} />
                          <span className="min-w-0 flex-1 truncate">{f.name}</span>
                          <span className="shrink-0 text-muted-foreground">{formatBytes(f.size)}</span>
                          <button type="button" aria-label={`Remove ${f.name}`} disabled={saving} onClick={() => setFiles(files.filter((_, j) => j !== i))} className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="h-3.5 w-3.5" /></button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" disabled={saving} onClick={() => submit(a)}>{saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Paperclip className="mr-1 h-4 w-4" />}{saving && files.length ? "Uploading..." : "Submit Work"}</Button>
                  <Button size="sm" variant="outline" disabled={saving} onClick={() => { setWriting(""); setFiles([]); }}>Cancel</Button>
                  <span className="text-xs text-muted-foreground">A summary, files, or both.</span>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
      {busy && <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
      {next && !busy && <div className="flex justify-center"><Button variant="outline" onClick={() => load(next)}>Load More</Button></div>}
    </div>
  );
}
