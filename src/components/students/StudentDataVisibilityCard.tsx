"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { toast } from "@/hooks/useToast";
import { formatDateTime } from "@/lib/utils";
import { DATA_GROUPS, VISIBILITY_COLUMNS, type HiddenByColumn, type VisibilityColumn } from "@/lib/students/visibility";

interface State { canEdit: boolean; saved: boolean; hidden: HiddenByColumn; defaults: HiddenByColumn; updatedByName: string; updatedAtMs: number | null }

/** Principal settings: which student details each role sees. A tick = that role sees it. */
export function StudentDataVisibilityCard() {
  const [state, setState] = useState<State | null>(null);
  const [draft, setDraft] = useState<HiddenByColumn | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/college/settings/student-visibility")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const d = (await r.json()) as State;
        setState(d);
        setDraft(d.hidden);
      })
      .catch(() => setError("Unable to load student data visibility. Reload the page to try again."));
  }, []);

  function toggle(column: VisibilityColumn, group: string) {
    setDraft((d) => (d ? { ...d, [column]: d[column].includes(group) ? d[column].filter((g) => g !== group) : [...d[column], group] } : d));
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    try {
      const res = await fetch("/api/college/settings/student-visibility", {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ hidden: draft }),
      });
      const d = (await res.json()) as Partial<State> & { error?: string };
      if (!res.ok || !d.hidden) throw new Error(d.error ?? "Unable to save student data visibility.");
      setState((s) => (s ? { ...s, ...d } : s));
      setDraft(d.hidden);
      toast({ variant: "success", title: "Student data visibility saved." });
    } catch (e) {
      toast({ variant: "destructive", title: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  if (error) return <Card><CardContent className="p-5 text-sm text-destructive">{error}</CardContent></Card>;
  if (!state || !draft) return null;

  const key = (h: HiddenByColumn) => VISIBILITY_COLUMNS.map((c) => [...h[c.id]].sort().join()).join("|");
  // Until the first save, saving the shown choice is itself a change.
  const changed = !state.saved || key(draft) !== key(state.hidden);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Student Data Visibility</CardTitle>
        <CardDescription>
          Tick the student details each role can see. Name, Regd. No, department, year, section, status and photo are always visible.
          Principal, Vice Principal and College Office always see everything.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {!state.saved && (
          <p className="rounded-md border p-3 text-sm text-muted-foreground">
            Not saved yet: every screen works as before. Saving applies the ticks below to every screen, export and the profile PDF,
            including pages that show more today (such as the HOD&apos;s student page).
          </p>
        )}
        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b bg-muted/50">
                <th scope="col" className="sticky left-0 bg-muted px-3 py-2 text-left font-medium">Student Details</th>
                {VISIBILITY_COLUMNS.map((c) => <th key={c.id} scope="col" className="whitespace-nowrap px-3 py-2 text-center font-medium">{c.label}</th>)}
              </tr>
            </thead>
            <tbody>
              {DATA_GROUPS.map((g) => (
                <tr key={g.id} className="border-b last:border-0">
                  <th scope="row" className="sticky left-0 whitespace-nowrap bg-card px-3 py-2 text-left font-normal">{g.label}</th>
                  {VISIBILITY_COLUMNS.map((c) => (
                    <td key={c.id} className="px-3 py-2 text-center">
                      <Checkbox
                        checked={!draft[c.id].includes(g.id)} disabled={!state.canEdit || busy}
                        onCheckedChange={() => toggle(c.id, g.id)} aria-label={`${c.label} can see ${g.label}`}
                      />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {state.canEdit ? (
            <>
              <Button onClick={() => void save()} loading={busy} disabled={!changed}>Save</Button>
              <Button variant="outline" onClick={() => setDraft(state.defaults)} disabled={busy}>Reset to Defaults</Button>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Set by the Principal.</p>
          )}
          {state.updatedAtMs && (
            <p className="text-xs text-muted-foreground">Last changed by {state.updatedByName || "Unknown"} on {formatDateTime(new Date(state.updatedAtMs))}.</p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
