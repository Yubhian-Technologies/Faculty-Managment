"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/useToast";
import { LoadingRows, StateView, type Picture } from "./StateView";
import { meetingsApi } from "@/lib/meetings/client";
import { dmy } from "@/lib/utils";
import type { MeetingAction } from "@/types/meeting";
import { RoundHistory } from "./ActionsPanel";
import { StatusPill, todayIST } from "./common";

// My Action Items: what the meetings assigned to the signed-in person, by deadline. Submit (or resubmit after a return)
// the work summary right here; the coordinator / HOD then accepts it or returns it with a remark.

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
  const [saving, setSaving] = useState(false);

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
    setSaving(true);
    try {
      await meetingsApi.submitAction(a.id, summary);
      toast({ title: "Summary submitted." });
      setWriting(""); setSummary("");
      await load(null);
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to submit the summary.", description: (e as Error).message });
    } finally { setSaving(false); }
  }

  return (
    <div className="max-w-4xl space-y-4">
      <p className="text-sm text-muted-foreground"></p>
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
              <Button size="sm" className="mt-2" onClick={() => { setWriting(a.id); setSummary(""); }}>{a.status === "RETURNED" ? "Revise and Resubmit" : "Submit Work Summary"}</Button>
            )}
            {writing === a.id && (
              <div className="mt-2 space-y-2">
                <Textarea rows={4} placeholder="Summary of the work done" value={summary} onChange={(e) => setSummary(e.target.value)} />
                <div className="flex gap-2">
                  <Button size="sm" disabled={saving} onClick={() => submit(a)}>{saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Submit</Button>
                  <Button size="sm" variant="outline" onClick={() => setWriting("")}>Cancel</Button>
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
