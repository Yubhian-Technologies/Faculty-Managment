"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SegmentedTabs } from "@/components/shared/SegmentedTabs";
import { meetingsApi, type ListQuery, type Page } from "@/lib/meetings/client";
import type { Meeting } from "@/types/meeting";
import { MeetingRow } from "./common";
import { LoadingRows, StateView, type Picture } from "./StateView";

// One list screen for every role: tabs map to (scope, status) pairs the server already narrows to the caller.
// Pages are cursor based ("Load More"); a tab change starts again from the first page.

export interface ListTab { key: string; label: string; query: Omit<ListQuery, "cursor" | "limit">; empty: string; picture?: Picture }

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
  const [tab, setTab] = useState(tabs[0].key);
  const [items, setItems] = useState<Meeting[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");
  const current = tabs.find((t) => t.key === tab) ?? tabs[0];

  const load = useCallback(async (cursor: string | null) => {
    setBusy(true); setError("");
    try {
      const page = await (loader ?? meetingsApi.list)({ ...current.query, cursor });
      setItems((cur) => (cursor ? [...cur, ...page.items] : page.items));
      setNext(page.nextCursor);
    } catch (e) {
      setError((e as Error).message);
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
      {error && (
        <StateView picture="error" title="Unable to load the meetings." description={error}
          action={<Button variant="outline" onClick={() => load(null)}>Try Again</Button>} />
      )}
      {!error && items.length === 0 && !busy && <StateView picture={current.picture ?? "no-meetings"} title={current.empty} />}
      <div className="grid gap-3 lg:grid-cols-2">{items.map((m) => <MeetingRow key={m.id} m={m} href={hrefFor(m)} showHod={showHod} />)}</div>
      {busy && items.length === 0 && <LoadingRows />}
      {next && !busy && <div className="flex justify-center"><Button variant="outline" onClick={() => load(next)}>Load More</Button></div>}
    </div>
  );
}
