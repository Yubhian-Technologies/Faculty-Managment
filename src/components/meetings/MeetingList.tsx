"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { useToast } from "@/hooks/useToast";
import { meetingsApi, type ListQuery, type Page } from "@/lib/meetings/client";
import type { Meeting } from "@/types/meeting";
import { MeetingRow } from "./common";

// One list screen for every role: tabs map to (scope, status) pairs the server already narrows to the caller.
// Pages are cursor based ("Load More"); a tab change starts again from the first page.

export interface ListTab { key: string; label: string; query: Omit<ListQuery, "cursor" | "limit">; empty: string }

interface Props {
  tabs: ListTab[];
  hrefFor: (m: Meeting) => string;
  showHod?: boolean;
  /** Replaces the default loader (Management reads one college through its own route). */
  loader?: (q: Omit<ListQuery, "limit">) => Promise<Page<Meeting>>;
  /** Changing this reloads the list (Management college picker). */
  resetKey?: string;
}

export function MeetingList({ tabs, hrefFor, showHod, loader, resetKey }: Props) {
  const { toast } = useToast();
  const [tab, setTab] = useState(tabs[0].key);
  const [items, setItems] = useState<Meeting[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const current = tabs.find((t) => t.key === tab) ?? tabs[0];

  const load = useCallback(async (cursor: string | null) => {
    setBusy(true);
    try {
      const page = await (loader ?? meetingsApi.list)({ ...current.query, cursor });
      setItems((cur) => (cursor ? [...cur, ...page.items] : page.items));
      setNext(page.nextCursor);
    } catch (e) {
      toast({ variant: "destructive", title: "Unable to load the meetings.", description: (e as Error).message });
    } finally {
      setBusy(false);
    }
    // loader / toast identity changes must not refetch
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current.key, resetKey]);

  // load() sets state only after the fetch resolves
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { void load(null); }, [load]);

  return (
    <div className="space-y-4">
      {tabs.length > 1 && <SegmentedTabs options={tabs.map((t) => ({ key: t.key, label: t.label }))} value={tab} onChange={setTab} />}
      {items.length === 0 && !busy && <p className="text-sm text-muted-foreground">{current.empty}</p>}
      <div className="space-y-2">{items.map((m) => <MeetingRow key={m.id} m={m} href={hrefFor(m)} showHod={showHod} />)}</div>
      {busy && <div className="flex justify-center py-4"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
      {next && !busy && <div className="flex justify-center"><Button variant="outline" onClick={() => load(next)}>Load More</Button></div>}
    </div>
  );
}
